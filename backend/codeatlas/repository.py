"""Read access to one indexed repository.

Source text comes from the snapshot stored in the index, never from the file
system. A request can therefore not reach outside the index whatever path it
names, and a citation always refers to exactly the text that was analysed.
"""

from __future__ import annotations

import json
import sqlite3
import zlib
from functools import lru_cache
from pathlib import Path

from .store.db import connect, unpack
from .store.graph import CONFIDENCE_NAMES, GraphEdge, SqliteGraphStore

SYMBOL_SQL = (
    "SELECT s.id, s.file_id, s.parent_id, s.kind, s.name, s.qualname, s.start_line, s.end_line, s.name_line, s.signature, s.doc, "
    "s.exported, s.decorators, f.path, f.lang, f.is_test FROM symbols s JOIN files f ON f.id = s.file_id"
)


class Repository:
    def __init__(self, db_path: Path):
        self.conn: sqlite3.Connection = connect(db_path, readonly=True)
        self.graph = SqliteGraphStore(self.conn)
        # One consistent view for the lifetime of this object, even if a
        # re-index commits in the middle of a request.
        self.conn.execute("BEGIN")
        self.source_lines = lru_cache(maxsize=256)(self._source_lines)

    def close(self) -> None:
        self.conn.close()

    def __enter__(self) -> Repository:
        return self

    def __exit__(self, *exc: object) -> None:
        self.close()

    def meta(self, key: str) -> object:
        row = self.conn.execute("SELECT value FROM meta WHERE key=?", (key,)).fetchone()
        return json.loads(row[0]) if row else None

    # -- files -----------------------------------------------------------

    def files(self) -> list[dict]:
        rows = self.conn.execute(
            "SELECT f.id, f.path, f.lang, f.lines, f.is_test, f.parse_errors, "
            "(SELECT COUNT(*) FROM flags g WHERE g.file_id = f.id) AS flags, "
            "(SELECT COUNT(*) FROM symbols s WHERE s.file_id = f.id AND s.kind != 'module') AS symbols FROM files f ORDER BY f.path"
        )
        return [dict(r) for r in rows]

    def file(self, path: str) -> dict | None:
        row = self.conn.execute(
            "SELECT id, path, lang, lines, size, is_test, parse_errors, sha FROM files WHERE path=?", (path,)
        ).fetchone()
        return dict(row) if row else None

    def content(self, path: str) -> bytes | None:
        row = self.conn.execute("SELECT content FROM files WHERE path=?", (path,)).fetchone()
        return zlib.decompress(row[0]) if row else None

    def _source_lines(self, path: str) -> list[str]:
        data = self.content(path)
        return data.decode("utf-8", "replace").split("\n") if data is not None else []

    def facts(self, path: str) -> dict | None:
        row = self.conn.execute("SELECT facts FROM files WHERE path=?", (path,)).fetchone()
        return unpack(row[0]) if row else None

    def line(self, path: str, number: int) -> str | None:
        lines = self.source_lines(path)
        return lines[number - 1] if 1 <= number <= len(lines) else None

    def flags(self, path: str | None = None) -> list[dict]:
        where, args = ("WHERE f.path=?", (path,)) if path else ("", ())
        return [
            dict(r)
            for r in self.conn.execute(
                f"SELECT f.path, g.line, g.kind, g.excerpt FROM flags g JOIN files f ON f.id = g.file_id {where} ORDER BY f.path, g.line LIMIT 500",
                args,
            )
        ]

    # -- symbols ---------------------------------------------------------

    @staticmethod
    def _symbol(row: sqlite3.Row) -> dict:
        d = dict(row)
        d["decorators"] = json.loads(d["decorators"])
        d["exported"], d["is_test"] = bool(d["exported"]), bool(d["is_test"])
        return d

    def symbols(self, ids: list[int]) -> dict[int, dict]:
        out: dict[int, dict] = {}
        for i in range(0, len(ids), 500):
            part = ids[i : i + 500]
            for r in self.conn.execute(f"{SYMBOL_SQL} WHERE s.id IN ({','.join('?' * len(part))})", part):
                out[r["id"]] = self._symbol(r)
        return out

    def symbol(self, symbol_id: int) -> dict | None:
        return self.symbols([symbol_id]).get(symbol_id)

    def file_symbols(self, path: str) -> list[dict]:
        return [self._symbol(r) for r in self.conn.execute(f"{SYMBOL_SQL} WHERE f.path=? ORDER BY s.local", (path,))]

    def find_symbols(self, name: str, limit: int = 20) -> list[dict]:
        """Exact (case-insensitive) name, or a qualified suffix such as User.verify."""
        last = name.rsplit(".", 1)[-1]
        rows = self.conn.execute(
            f"{SYMBOL_SQL} WHERE s.name = ? COLLATE NOCASE AND s.kind != 'module' ORDER BY f.is_test, s.exported DESC, f.path LIMIT 200",
            (last,),
        )
        found = [self._symbol(r) for r in rows]
        if "." in name:
            found = [s for s in found if ("." + s["qualname"].lower()).endswith("." + name.lower())]
        found.sort(key=lambda s: s["name"] != last)
        return found[:limit]

    def symbol_at(self, path: str, line: int) -> dict | None:
        """The innermost symbol that covers a line."""
        row = self.conn.execute(
            f"{SYMBOL_SQL} WHERE f.path=? AND s.start_line <= ? AND s.end_line >= ? ORDER BY s.end_line - s.start_line, s.local DESC LIMIT 1",
            (path, line, line),
        ).fetchone()
        return self._symbol(row) if row else None

    def descendants(self, symbol_id: int) -> list[int]:
        rows = self.conn.execute(
            "WITH RECURSIVE t(id) AS (SELECT id FROM symbols WHERE parent_id=? UNION SELECT s.id FROM symbols s JOIN t ON s.parent_id = t.id) SELECT id FROM t",
            (symbol_id,),
        )
        ids = [r[0] for r in rows]
        # Go methods hang off the package, not the type: find them by name.
        sym = self.symbol(symbol_id)
        if sym and sym["lang"] == "go" and sym["kind"] in ("class", "type"):
            folder = sym["path"].rsplit("/", 1)[0] + "/" if "/" in sym["path"] else ""
            for r in self.conn.execute(
                "SELECT s.id, f.path FROM symbols s JOIN files f ON f.id = s.file_id WHERE s.kind='method' AND s.qualname = ? || '.' || s.name AND f.lang='go'",
                (sym["name"],),
            ):
                if r[1].startswith(folder) and "/" not in r[1][len(folder) :]:
                    ids.append(r[0])
        return ids

    def edge_dict(self, e: GraphEdge, symbols: dict[int, dict]) -> dict | None:
        src, dst = symbols.get(e.src), symbols.get(e.dst)
        if src is None or dst is None:
            return None
        return {
            "src": brief(src),
            "dst": brief(dst),
            "kind": e.kind,
            "confidence": CONFIDENCE_NAMES[e.confidence],
            "rule": e.rule,
            "path": src["path"],
            "lines": list(e.lines),
            "candidates": e.candidates,
        }

    def neighbours(self, symbol_id: int) -> dict:
        incoming, outgoing = self.graph.incoming([symbol_id]), self.graph.outgoing([symbol_id])
        syms = self.symbols(list({x for e in incoming + outgoing for x in (e.src, e.dst)}))
        order = lambda e: (-e.confidence, e.kind, e.lines)  # noqa: E731
        return {
            "incoming": [d for e in sorted(incoming, key=order) if (d := self.edge_dict(e, syms))],
            "outgoing": [d for e in sorted(outgoing, key=order) if (d := self.edge_dict(e, syms))],
        }


def brief(sym: dict) -> dict:
    keys = ("id", "kind", "name", "qualname", "path", "start_line", "end_line", "name_line", "is_test")
    return {k: sym[k] for k in keys}
