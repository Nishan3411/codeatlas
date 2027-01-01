"""SQLite storage. One database file per repository, plus a catalogue.

One file per repository keeps BM25 statistics per corpus, makes deletion an
unlink, and lets one repository be rebuilt while the others are being read.
"""

from __future__ import annotations

import json
import sqlite3
import time
import zlib
from pathlib import Path

SCHEMA_VERSION = 1

INDEX_SCHEMA = """
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS files (
    id INTEGER PRIMARY KEY, path TEXT NOT NULL UNIQUE, lang TEXT NOT NULL, sha TEXT NOT NULL, extractor INTEGER NOT NULL,
    size INTEGER NOT NULL, lines INTEGER NOT NULL, is_test INTEGER NOT NULL, parse_errors INTEGER NOT NULL,
    content BLOB NOT NULL, facts BLOB NOT NULL
);
CREATE TABLE IF NOT EXISTS flags (file_id INTEGER NOT NULL REFERENCES files(id) ON DELETE CASCADE, line INTEGER, kind TEXT, excerpt TEXT);
CREATE INDEX IF NOT EXISTS flags_file ON flags(file_id);
CREATE TABLE IF NOT EXISTS symbols (
    id INTEGER PRIMARY KEY, file_id INTEGER NOT NULL REFERENCES files(id) ON DELETE CASCADE, local INTEGER NOT NULL,
    parent_id INTEGER, kind TEXT NOT NULL, name TEXT NOT NULL, qualname TEXT NOT NULL,
    start_line INTEGER NOT NULL, end_line INTEGER NOT NULL, name_line INTEGER NOT NULL,
    signature TEXT NOT NULL, doc TEXT NOT NULL, exported INTEGER NOT NULL, decorators TEXT NOT NULL, chunk TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS symbols_file ON symbols(file_id, local);
CREATE INDEX IF NOT EXISTS symbols_name ON symbols(name COLLATE NOCASE);
CREATE INDEX IF NOT EXISTS symbols_parent ON symbols(parent_id);
CREATE INDEX IF NOT EXISTS symbols_chunk ON symbols(chunk);
CREATE TABLE IF NOT EXISTS edges (
    src INTEGER NOT NULL, dst INTEGER NOT NULL, kind TEXT NOT NULL, confidence INTEGER NOT NULL,
    rule TEXT NOT NULL, lines TEXT NOT NULL, candidates INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS edges_src ON edges(src);
CREATE INDEX IF NOT EXISTS edges_dst ON edges(dst);
CREATE TABLE IF NOT EXISTS externals (file_id INTEGER NOT NULL, module TEXT NOT NULL, count INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS commits (
    id INTEGER PRIMARY KEY, sha TEXT NOT NULL, at INTEGER NOT NULL, author TEXT NOT NULL, subject TEXT NOT NULL, more INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS commit_files (commit_id INTEGER NOT NULL, change TEXT NOT NULL, path TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS commit_files_path ON commit_files(path, commit_id);
CREATE TABLE IF NOT EXISTS vectors (chunk TEXT NOT NULL, model TEXT NOT NULL, vec BLOB NOT NULL, PRIMARY KEY (chunk, model)) WITHOUT ROWID;
CREATE VIRTUAL TABLE IF NOT EXISTS symbol_fts USING fts5(
    name, qualname, path, doc, body, content='', contentless_delete=1, tokenize="porter unicode61"
);
"""

CATALOG_SCHEMA = """
CREATE TABLE IF NOT EXISTS repos (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL, source TEXT NOT NULL, ref TEXT,
    created_at REAL NOT NULL, indexed_at REAL, commit_sha TEXT, stats TEXT, UNIQUE (kind, source, ref)
);
CREATE TABLE IF NOT EXISTS jobs (
    id TEXT PRIMARY KEY, repo_id TEXT NOT NULL REFERENCES repos(id) ON DELETE CASCADE, status TEXT NOT NULL,
    phase TEXT NOT NULL DEFAULT '', done INTEGER NOT NULL DEFAULT 0, total INTEGER NOT NULL DEFAULT 0,
    error TEXT, created_at REAL NOT NULL, finished_at REAL
);
CREATE INDEX IF NOT EXISTS jobs_repo ON jobs(repo_id, created_at);
"""


def connect(path: Path, *, readonly: bool = False) -> sqlite3.Connection:
    uri = f"{path.resolve().as_uri()}{'?mode=ro' if readonly else ''}"
    conn = sqlite3.connect(uri, uri=True, timeout=30, check_same_thread=False, isolation_level=None)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys=ON")
    if not readonly:
        conn.execute("PRAGMA journal_mode=WAL")
        conn.execute("PRAGMA synchronous=NORMAL")
    return conn


def open_index(path: Path) -> sqlite3.Connection:
    """Open for writing. The index is derived data, so an old layout is rebuilt."""
    path.parent.mkdir(parents=True, exist_ok=True)
    conn = connect(path)
    version = conn.execute("PRAGMA user_version").fetchone()[0]
    if version not in (0, SCHEMA_VERSION):
        conn.close()
        remove_database(path)
        conn = connect(path)
    conn.executescript(INDEX_SCHEMA)
    conn.execute(f"PRAGMA user_version={SCHEMA_VERSION}")
    return conn


def remove_database(path: Path) -> None:
    for suffix in ("", "-wal", "-shm"):
        Path(f"{path}{suffix}").unlink(missing_ok=True)


def pack(value: object) -> bytes:
    return zlib.compress(json.dumps(value, separators=(",", ":")).encode(), 3)


def unpack(blob: bytes) -> dict:
    return json.loads(zlib.decompress(blob))


class Catalog:
    """Which repositories exist and what is happening to them."""

    def __init__(self, path: Path):
        path.parent.mkdir(parents=True, exist_ok=True)
        self.path = path
        with self._conn() as c:
            c.executescript(CATALOG_SCHEMA)

    def _conn(self) -> _Closing:
        return _Closing(connect(self.path))

    def add_repo(self, repo_id: str, name: str, kind: str, source: str, ref: str | None) -> str:
        """Insert, or return the id of the repo already registered for this source."""
        with self._conn() as c:
            row = c.execute(
                "SELECT id FROM repos WHERE kind=? AND source=? AND ref IS ?", (kind, source, ref)
            ).fetchone()
            if row:
                return row["id"]
            c.execute(
                "INSERT INTO repos (id, name, kind, source, ref, created_at) VALUES (?,?,?,?,?,?)",
                (repo_id, name, kind, source, ref, time.time()),
            )
            return repo_id

    def repos(self) -> list[dict]:
        with self._conn() as c:
            return [self._repo(r) for r in c.execute("SELECT * FROM repos ORDER BY created_at DESC")]

    def repo(self, repo_id: str) -> dict | None:
        with self._conn() as c:
            row = c.execute("SELECT * FROM repos WHERE id=?", (repo_id,)).fetchone()
            return self._repo(row) if row else None

    @staticmethod
    def _repo(row: sqlite3.Row) -> dict:
        d = dict(row)
        d["stats"] = json.loads(d["stats"]) if d["stats"] else None
        return d

    def delete_repo(self, repo_id: str) -> None:
        with self._conn() as c:
            c.execute("DELETE FROM repos WHERE id=?", (repo_id,))

    def mark_indexed(self, repo_id: str, commit: str | None, stats: dict) -> None:
        with self._conn() as c:
            c.execute(
                "UPDATE repos SET indexed_at=?, commit_sha=?, stats=? WHERE id=?",
                (time.time(), commit, json.dumps(stats), repo_id),
            )

    def create_job(self, job_id: str, repo_id: str) -> None:
        with self._conn() as c:
            c.execute(
                "INSERT INTO jobs (id, repo_id, status, created_at) VALUES (?,?,'queued',?)",
                (job_id, repo_id, time.time()),
            )

    def update_job(
        self, job_id: str, status: str, phase: str = "", done: int = 0, total: int = 0, error: str | None = None
    ) -> None:
        finished = time.time() if status in ("done", "failed") else None
        with self._conn() as c:
            c.execute(
                "UPDATE jobs SET status=?, phase=?, done=?, total=?, error=?, finished_at=? WHERE id=?",
                (status, phase, done, total, error, finished, job_id),
            )

    def job(self, job_id: str) -> dict | None:
        with self._conn() as c:
            row = c.execute("SELECT * FROM jobs WHERE id=?", (job_id,)).fetchone()
            return dict(row) if row else None

    def latest_job(self, repo_id: str) -> dict | None:
        with self._conn() as c:
            row = c.execute(
                "SELECT * FROM jobs WHERE repo_id=? ORDER BY created_at DESC LIMIT 1", (repo_id,)
            ).fetchone()
            return dict(row) if row else None

    def fail_interrupted_jobs(self) -> int:
        """Jobs that were running when the previous process died."""
        with self._conn() as c:
            cur = c.execute(
                "UPDATE jobs SET status='failed', error='Interrupted by a server restart. Index again.', finished_at=? WHERE status IN ('queued','running')",
                (time.time(),),
            )
            return cur.rowcount


class _Closing:
    def __init__(self, conn: sqlite3.Connection):
        self.conn = conn

    def __enter__(self) -> sqlite3.Connection:
        return self.conn

    def __exit__(self, *exc: object) -> None:
        self.conn.close()
