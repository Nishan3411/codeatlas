"""Hybrid code search: BM25 over identifier-aware tokens, fused with vectors."""

from __future__ import annotations

import math
import re
import sqlite3
import threading
from collections import OrderedDict
from dataclasses import dataclass
from pathlib import Path

from ..repository import Repository
from ..store.vectors import NumpyVectorStore, VectorStore
from .embed import Embedder, load_embedder
from .tokens import query_terms, split_identifier

MODES = ("hybrid", "lexical", "semantic")
# Column weights for bm25(): name, qualname, path, doc, body.
BM25_WEIGHTS = (6.0, 2.0, 3.0, 2.0, 1.0)
RRF_K = 20
SEMANTIC_WEIGHT = 1.5  # with RRF_K, chosen on the Flask dev queries only
POOL = 120
_ASKS_FOR_TESTS = re.compile(r"\btests?\b|\bspecs?\b|\bfixtures?\b", re.I)


@dataclass(frozen=True)
class Hit:
    symbol_id: int
    score: float
    lexical_rank: int | None
    semantic_rank: int | None


class SearchEngine:
    """Holds the embedding model and per-repository vector matrices in memory."""

    def __init__(self, embedder_kind: str, models_dir: Path, cache_size: int = 4):
        self.kind, self.models_dir = embedder_kind, models_dir
        self._embedder: Embedder | None = None
        self._loaded = False
        self._stores: OrderedDict[tuple[str, str], VectorStore] = OrderedDict()
        self._cache_size = cache_size
        self._lock = threading.Lock()

    @property
    def embedder(self) -> Embedder | None:
        with self._lock:
            if not self._loaded:
                self._embedder, self._loaded = load_embedder(self.kind, self.models_dir), True
            return self._embedder

    def _store(self, repo: Repository, key: str) -> VectorStore | None:
        embedder = self.embedder
        if embedder is None or repo.meta("embedder") != embedder.name:
            return None
        cache_key = (key, str(repo.meta("revision")))
        with self._lock:
            store = self._stores.get(cache_key)
            if store is None:
                store = NumpyVectorStore.load(repo.conn, embedder.name)
                for stale in [k for k in self._stores if k[0] == key]:
                    del self._stores[stale]
                self._stores[cache_key] = store
                while len(self._stores) > self._cache_size:
                    self._stores.popitem(last=False)
            self._stores.move_to_end(cache_key)
            return store

    def forget(self, key: str) -> None:
        with self._lock:
            for k in [k for k in self._stores if k[0] == key]:
                del self._stores[k]

    # -- retrieval -------------------------------------------------------

    @staticmethod
    def lexical(repo: Repository, query: str, k: int = POOL) -> list[int]:
        terms = query_terms(query)
        if not terms:
            return []
        # Terms contain only word characters, and quoting makes FTS5 treat each
        # one as a literal, so user input cannot form query syntax.
        match = " OR ".join('"' + t.replace('"', "") + '"' for t in terms)
        try:
            rows = repo.conn.execute(
                f"SELECT rowid FROM symbol_fts WHERE symbol_fts MATCH ? ORDER BY bm25(symbol_fts, {','.join(map(str, BM25_WEIGHTS))}) LIMIT ?",
                (match, k),
            )
            return [r[0] for r in rows]
        except sqlite3.OperationalError:
            return []

    def semantic(self, repo: Repository, key: str, query: str, k: int = POOL) -> list[int]:
        store = self._store(repo, key)
        embedder = self.embedder
        if store is None or embedder is None:
            return []
        return [i for i, _ in store.search(embedder.query(query), k)]

    def search(
        self,
        repo: Repository,
        key: str,
        query: str,
        *,
        mode: str = "hybrid",
        limit: int = 20,
        tests: bool | None = None,
    ) -> list[Hit]:
        """Rank symbols.

        ``tests``: True keeps test code on equal terms, False removes it, and
        None ranks it lower unless the query mentions tests.
        """
        lex = self.lexical(repo, query) if mode != "semantic" else []
        sem = self.semantic(repo, key, query) if mode != "lexical" else []
        lex_rank = {s: i for i, s in enumerate(lex)}
        sem_rank = {s: i for i, s in enumerate(sem)}
        scores: dict[int, float] = {}
        for ranks, weight in ((lex_rank, 1.0), (sem_rank, SEMANTIC_WEIGHT)):
            for sid, rank in ranks.items():
                scores[sid] = scores.get(sid, 0.0) + weight / (RRF_K + rank)
        symbols = repo.symbols(list(scores))
        damp_tests = tests is None and not _ASKS_FOR_TESTS.search(query)
        wanted = {t for t in query_terms(query)}
        for sid in list(scores):
            sym = symbols.get(sid)
            if sym is None or (tests is False and sym["is_test"]):
                del scores[sid]
                continue
            if sym["is_test"] and damp_tests:
                scores[sid] *= 0.5
            if mode == "hybrid":
                scores[sid] *= self._prior(sym, wanted)
        ranked = sorted(scores, key=lambda s: (-scores[s], s))[:limit]
        return [Hit(s, scores[s], lex_rank.get(s), sem_rank.get(s)) for s in ranked]

    @staticmethod
    def _prior(sym: dict, wanted: set[str]) -> float:
        """Small multiplicative preferences that neither ranker can express."""
        prior = 1.0
        name = split_identifier(sym["name"].rsplit(".", 1)[0] if sym["kind"] == "module" else sym["name"])
        if name and wanted:
            # Share of the symbol's own name that the query spells out.
            prior += 0.5 * sum(p in wanted for p in name) / len(name)
        if sym["kind"] in ("variable", "type"):
            prior *= 0.7
        elif sym["kind"] == "module":
            prior *= 0.9
        size = sym["end_line"] - sym["start_line"] + 1
        if size <= 2 and sym["kind"] in ("function", "method"):
            prior *= 0.85
        return prior * (1.0 + 0.02 * math.log1p(min(size, 60)))
