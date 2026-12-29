"""The dependency graph behind an interface.

``GraphStore`` is the only thing impact analysis, diagrams and the answerer
know about. A Neo4j version would implement the same four methods; none is
shipped, because SQLite with two indexes answers these queries in well under a
millisecond per node.
"""

from __future__ import annotations

import json
import sqlite3
from collections.abc import Iterable
from dataclasses import dataclass
from typing import Protocol

CONFIDENCE = {"name": 0, "import": 1, "exact": 2}
CONFIDENCE_NAMES = {v: k for k, v in CONFIDENCE.items()}


@dataclass(frozen=True, slots=True)
class GraphEdge:
    src: int
    dst: int
    kind: str
    confidence: int
    rule: str
    lines: tuple[int, ...]
    candidates: int


class GraphStore(Protocol):
    def incoming(
        self, nodes: Iterable[int], kinds: Iterable[str] | None = None, min_confidence: int = 0
    ) -> list[GraphEdge]: ...

    def outgoing(
        self, nodes: Iterable[int], kinds: Iterable[str] | None = None, min_confidence: int = 0
    ) -> list[GraphEdge]: ...

    def replace_all(self, edges: Iterable[GraphEdge]) -> int: ...

    def file_edges(self, min_confidence: int = 1) -> list[tuple[int, int, int]]: ...


class SqliteGraphStore:
    def __init__(self, conn: sqlite3.Connection):
        self.conn = conn

    def _query(
        self, column: str, nodes: Iterable[int], kinds: Iterable[str] | None, min_confidence: int
    ) -> list[GraphEdge]:
        nodes, kinds = list(nodes), list(kinds or ())
        out: list[GraphEdge] = []
        kind_sql = f" AND kind IN ({','.join('?' * len(kinds))})" if kinds else ""
        for i in range(0, len(nodes), 500):
            part = nodes[i : i + 500]
            rows = self.conn.execute(
                f"SELECT src, dst, kind, confidence, rule, lines, candidates FROM edges "
                f"WHERE {column} IN ({','.join('?' * len(part))}) AND confidence >= ?{kind_sql}",
                (*part, min_confidence, *kinds),
            )
            out += [GraphEdge(r[0], r[1], r[2], r[3], r[4], tuple(json.loads(r[5])), r[6]) for r in rows]
        return out

    def incoming(self, nodes, kinds=None, min_confidence=0):
        return self._query("dst", nodes, kinds, min_confidence)

    def outgoing(self, nodes, kinds=None, min_confidence=0):
        return self._query("src", nodes, kinds, min_confidence)

    def replace_all(self, edges):
        self.conn.execute("DELETE FROM edges")
        cur = self.conn.executemany(
            "INSERT INTO edges VALUES (?,?,?,?,?,?,?)",
            ((e.src, e.dst, e.kind, e.confidence, e.rule, json.dumps(e.lines), e.candidates) for e in edges),
        )
        return cur.rowcount

    def file_edges(self, min_confidence=1):
        """(source file, target file, number of references) between different files."""
        rows = self.conn.execute(
            "SELECT s.file_id, d.file_id, COUNT(*) FROM edges e JOIN symbols s ON s.id = e.src JOIN symbols d ON d.id = e.dst "
            "WHERE e.confidence >= ? AND s.file_id != d.file_id GROUP BY s.file_id, d.file_id",
            (min_confidence,),
        )
        return [tuple(r) for r in rows]
