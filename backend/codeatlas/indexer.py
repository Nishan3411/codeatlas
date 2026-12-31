"""The indexing pipeline: scan, parse, store, resolve, embed, commit.

Parsing and embedding are per file and cached by content hash. Resolution is
repository-wide and always re-run in full when anything changed, because one
edited export can change what references in untouched files point at. It takes
one or two seconds for 120k lines, too little to pay for the complexity of an
incremental resolver.

Everything happens in one SQLite transaction. Readers keep seeing the previous
index until the commit, and a crash leaves that previous index intact.
"""

from __future__ import annotations

import hashlib
import json
import sys
import time
import zlib
from collections import Counter
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from pathlib import Path

import numpy as np

from .ingest.history import Commit
from .ingest.scan import ScannedFile, ScanResult
from .ingest.suspicious import find_flags
from .lang import extract
from .lang.ir import EXTRACTOR_VERSION, FileFacts
from .paths import is_test_path
from .resolver import RANK, Resolver
from .search.embed import Embedder
from .search.tokens import index_text, split_identifier
from .store.db import open_index, pack, unpack
from .store.graph import GraphEdge, SqliteGraphStore

Progress = Callable[[str, int, int], None]
# Deeply nested source recurses deeply here; Python frames live on the heap, and
# a file that still exceeds this is skipped and reported.
RECURSION_LIMIT = 12_000
EMBEDDED_KINDS = {"module", "class", "interface", "enum", "type", "object", "function", "method"}


@dataclass
class IndexReport:
    stats: dict
    changed: int
    removed: int
    unchanged: int


def chunk_text(path: str, facts: FileFacts, idx: int, lines: list[str]) -> str:
    """What the embedding model sees for a symbol: names first, then code."""
    sym = facts.symbols[idx]
    words = " ".join(split_identifier(sym.qualname))
    where = " ".join(split_identifier(path.rsplit(".", 1)[0]))
    if sym.kind == "module":
        members = ", ".join(s.name for s in facts.symbols if s.parent == 0)
        return f"file {where}\n{sym.doc[:600]}\n{members[:600]}"
    if sym.kind in ("class", "interface", "object"):
        members = ", ".join(s.name for s in facts.symbols if s.parent == idx)
        return f"{sym.kind} {words} in {where}\n{sym.signature}\n{sym.doc[:600]}\n{members[:500]}"
    body = "\n".join(lines[sym.start_line - 1 : sym.end_line])
    return f"{sym.kind} {words} in {where}\n{sym.doc[:500]}\n{body[:1500]}"


def body_text(facts: FileFacts, idx: int, lines: list[str]) -> str:
    """Full-text body. A container lists members instead of repeating their code."""
    sym = facts.symbols[idx]
    if sym.kind in ("module", "class", "interface", "object"):
        names = [s.name for s in facts.symbols if s.parent == idx]
        if sym.kind == "module":
            names += [i.name or i.module for i in facts.imports if i.name != "*"]
        return " ".join(names + list(sym.vars))
    return "\n".join(lines[sym.start_line - 1 : sym.end_line])


class Indexer:
    def __init__(self, db_path: Path, embedder: Embedder | None, progress: Progress = lambda phase, done, total: None):
        self.conn = open_index(db_path)
        self.embedder = embedder
        self.progress = progress

    def close(self) -> None:
        self.conn.close()

    def run(self, scan: ScanResult, history: Sequence[Commit] = ()) -> IndexReport:
        started = time.perf_counter()
        old_limit = sys.getrecursionlimit()
        sys.setrecursionlimit(RECURSION_LIMIT)
        self.conn.execute("BEGIN IMMEDIATE")
        try:
            timings: dict[str, float] = {}
            changed, removed, unchanged, skipped = self._parse(scan, timings)
            graph = self._resolve(scan, bool(changed or removed), timings)
            self._embed(timings)
            self._history(history)
            timings["total"] = round(time.perf_counter() - started, 3)
            stats = self._stats(scan, skipped, graph, timings)
            self._set_meta("stats", stats)
            self._set_meta("revision", hashlib.sha256(json.dumps([time.time_ns(), stats]).encode()).hexdigest()[:16])
            self.progress("saving", 0, 0)
            self.conn.execute("COMMIT")
        except BaseException:
            self.conn.execute("ROLLBACK")
            raise
        finally:
            sys.setrecursionlimit(old_limit)
        self.conn.execute("PRAGMA wal_checkpoint(TRUNCATE)")
        return IndexReport(stats, changed, removed, unchanged)

    # -- meta ------------------------------------------------------------

    def _set_meta(self, key: str, value: object) -> None:
        self.conn.execute("INSERT OR REPLACE INTO meta VALUES (?,?)", (key, json.dumps(value)))

    def _get_meta(self, key: str) -> object:
        row = self.conn.execute("SELECT value FROM meta WHERE key=?", (key,)).fetchone()
        return json.loads(row[0]) if row else None

    # -- phases ----------------------------------------------------------

    def _parse(self, scan: ScanResult, timings: dict) -> tuple[int, int, int, Counter]:
        t = time.perf_counter()
        skipped = Counter(scan.skipped)
        known = {r["path"]: r for r in self.conn.execute("SELECT id, path, sha, extractor FROM files")}
        current = {f.path for f in scan.files}
        removed = [r["id"] for p, r in known.items() if p not in current]
        for file_id in removed:
            self._delete_file(file_id)
        changed = 0
        for i, f in enumerate(scan.files):
            if i % 25 == 0:
                self.progress("parsing", i, len(scan.files))
            old = known.get(f.path)
            if old and old["sha"] == f.sha and old["extractor"] == EXTRACTOR_VERSION:
                continue
            changed += 1
            if old:
                self._delete_file(old["id"])
            try:
                facts = extract(f.data, f.path)
            except RecursionError:
                skipped["nested too deeply"] += 1
                continue
            self._insert_file(f, facts)
        timings["parse"] = round(time.perf_counter() - t, 3)
        return changed, len(removed), len(scan.files) - changed, skipped

    def _delete_file(self, file_id: int) -> None:
        self.conn.execute("DELETE FROM symbol_fts WHERE rowid IN (SELECT id FROM symbols WHERE file_id=?)", (file_id,))
        self.conn.execute("DELETE FROM files WHERE id=?", (file_id,))

    def _insert_file(self, f: ScannedFile, facts: FileFacts) -> None:
        text = f.data.decode("utf-8", "replace")
        # Only "\n" ends a line, as in tree-sitter. str.splitlines() would also
        # break on form feeds and shift every citation below one.
        lines = text.split("\n")
        file_id = self.conn.execute(
            "INSERT INTO files (path, lang, sha, extractor, size, lines, is_test, parse_errors, content, facts) VALUES (?,?,?,?,?,?,?,?,?,?)",
            (
                f.path,
                facts.lang,
                f.sha,
                EXTRACTOR_VERSION,
                len(f.data),
                len(lines) - (1 if lines[-1] == "" else 0),
                is_test_path(f.path),
                facts.parse_errors,
                zlib.compress(f.data, 3),
                pack(facts.to_dict()),
            ),
        ).lastrowid
        self.conn.executemany(
            "INSERT INTO flags VALUES (?,?,?,?)", ((file_id, g.line, g.kind, g.excerpt) for g in find_flags(text))
        )
        ids: list[int] = []
        path_words = index_text(f.path)
        for idx, s in enumerate(facts.symbols):
            chunk = None
            if s.kind in EMBEDDED_KINDS:
                chunk = hashlib.sha256(chunk_text(f.path, facts, idx, lines).encode()).hexdigest()[:32]
            sid = self.conn.execute(
                "INSERT INTO symbols (file_id, local, parent_id, kind, name, qualname, start_line, end_line, name_line, signature, doc, "
                "exported, decorators, chunk) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                (
                    file_id,
                    idx,
                    ids[s.parent] if s.parent >= 0 else None,
                    s.kind,
                    s.name,
                    s.qualname,
                    s.start_line,
                    s.end_line,
                    s.name_line,
                    s.signature,
                    s.doc,
                    s.exported,
                    json.dumps(s.decorators),
                    chunk,
                ),
            ).lastrowid
            ids.append(sid)
            name = s.name.rsplit(".", 1)[0] if s.kind == "module" else s.name
            self.conn.execute(
                "INSERT INTO symbol_fts (rowid, name, qualname, path, doc, body) VALUES (?,?,?,?,?,?)",
                (
                    sid,
                    index_text(name),
                    index_text(s.qualname),
                    path_words,
                    index_text(s.doc),
                    index_text(body_text(facts, idx, lines)),
                ),
            )

    def _resolve(self, scan: ScanResult, dirty: bool, timings: dict) -> dict:
        t = time.perf_counter()
        config_sha = hashlib.sha256(json.dumps(scan.configs, sort_keys=True).encode()).hexdigest()
        previous = self._get_meta("graph")
        if not dirty and previous and self._get_meta("config_sha") == config_sha:
            timings["resolve"] = 0.0
            return previous
        self.progress("resolving", 0, 0)
        files: dict[str, FileFacts] = {}
        file_ids: dict[str, int] = {}
        for r in self.conn.execute("SELECT id, path, facts FROM files ORDER BY path"):
            files[r["path"]] = FileFacts.from_dict(unpack(r["facts"]))
            file_ids[r["path"]] = r["id"]
        ids = {
            (r[0], r[1]): r[2]
            for r in self.conn.execute("SELECT f.path, s.local, s.id FROM symbols s JOIN files f ON f.id = s.file_id")
        }
        result = Resolver(files, scan.configs, is_test_path).run()
        SqliteGraphStore(self.conn).replace_all(
            GraphEdge(ids[e.src], ids[e.dst], e.kind, RANK[e.confidence], e.rule, tuple(e.lines), e.candidates)
            for e in result.edges
        )
        self.conn.execute("DELETE FROM externals")
        self.conn.executemany(
            "INSERT INTO externals VALUES (?,?,?)",
            ((file_ids[p], m, n) for p, c in result.externals.items() for m, n in c.items()),
        )
        kinds = Counter(e.kind for e in result.edges)
        levels = Counter(e.confidence for e in result.edges)
        graph = {
            "edges": len(result.edges),
            "kinds": dict(kinds),
            "confidence": dict(levels),
            "references": result.stats,
        }
        self._set_meta("graph", graph)
        self._set_meta("config_sha", config_sha)
        timings["resolve"] = round(time.perf_counter() - t, 3)
        return graph

    def _embed(self, timings: dict) -> None:
        t = time.perf_counter()
        self._set_meta("embedder", self.embedder.name if self.embedder else None)
        if self.embedder is not None:
            model = self.embedder.name
            missing: dict[str, tuple[str, int]] = {}
            for r in self.conn.execute(
                "SELECT s.chunk, f.path, s.local FROM symbols s JOIN files f ON f.id = s.file_id WHERE s.chunk IS NOT NULL "
                "AND NOT EXISTS (SELECT 1 FROM vectors v WHERE v.chunk = s.chunk AND v.model = ?) ORDER BY f.path",
                (model,),
            ):
                missing.setdefault(r[0], (r[1], r[2]))
            items = list(missing.items())
            for start in range(0, len(items), 512):
                self.progress("embedding", start, len(items))
                batch = items[start : start + 512]
                vectors = self.embedder.documents(self._chunk_texts([where for _, where in batch]))
                self.conn.executemany(
                    "INSERT OR REPLACE INTO vectors VALUES (?,?,?)",
                    (
                        (chunk, model, v.astype(np.float16).tobytes())
                        for (chunk, _), v in zip(batch, vectors, strict=True)
                    ),
                )
        self.conn.execute(
            "DELETE FROM vectors WHERE NOT EXISTS (SELECT 1 FROM symbols s WHERE s.chunk = vectors.chunk)"
        )
        timings["embed"] = round(time.perf_counter() - t, 3)

    def _history(self, commits: Sequence[Commit]) -> None:
        self.conn.execute("DELETE FROM commit_files")
        self.conn.execute("DELETE FROM commits")
        for i, c in enumerate(commits):  # newest first, so the id is also the order
            self.conn.execute("INSERT INTO commits VALUES (?,?,?,?,?,?)", (i, c.sha, c.at, c.author, c.subject, c.more))
            self.conn.executemany(
                "INSERT INTO commit_files VALUES (?,?,?)", ((i, change, path) for change, path in c.files)
            )

    def _chunk_texts(self, wanted: list[tuple[str, int]]) -> list[str]:
        cache: dict[str, tuple[FileFacts, list[str]]] = {}
        out = []
        for path, idx in wanted:
            if path not in cache:
                row = self.conn.execute("SELECT content, facts FROM files WHERE path=?", (path,)).fetchone()
                cache[path] = (
                    FileFacts.from_dict(unpack(row["facts"])),
                    zlib.decompress(row["content"]).decode("utf-8", "replace").split("\n"),
                )
            facts, lines = cache[path]
            out.append(chunk_text(path, facts, idx, lines))
        return out

    def _stats(self, scan: ScanResult, skipped: Counter, graph: dict, timings: dict) -> dict:
        one = lambda sql: self.conn.execute(sql).fetchone()  # noqa: E731
        files, lines, size, tests, errors = one(
            "SELECT COUNT(*), COALESCE(SUM(lines),0), COALESCE(SUM(size),0), COALESCE(SUM(is_test),0), COALESCE(SUM(parse_errors>0),0) FROM files"
        )
        languages = [
            {"lang": r[0], "files": r[1], "lines": r[2]}
            for r in self.conn.execute("SELECT lang, COUNT(*), SUM(lines) FROM files GROUP BY lang ORDER BY 3 DESC")
        ]
        return {
            "files": files,
            "lines": lines,
            "bytes": size,
            "test_files": tests,
            "files_with_parse_errors": errors,
            "symbols": one("SELECT COUNT(*) FROM symbols WHERE kind != 'module'")[0],
            "vectors": one("SELECT COUNT(*) FROM vectors")[0],
            "flags": one("SELECT COUNT(*) FROM flags")[0],
            "languages": languages,
            "graph": graph,
            "embedder": self.embedder.name if self.embedder else None,
            "skipped": dict(skipped),
            "timings": timings,
        }
