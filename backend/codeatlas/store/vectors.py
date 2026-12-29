"""Vector search behind an interface.

The shipped store is an exact scan over a normalised float32 matrix. At the
size of one repository (tens of thousands of vectors) that takes a few
milliseconds and has perfect recall, so an approximate index would only add
error. A Qdrant adapter would implement ``VectorStore``; none is shipped.
"""

from __future__ import annotations

import sqlite3
from typing import Protocol

import numpy as np


class VectorStore(Protocol):
    def search(self, query: np.ndarray, k: int) -> list[tuple[int, float]]: ...

    def __len__(self) -> int: ...


class NumpyVectorStore:
    def __init__(self, ids: np.ndarray, matrix: np.ndarray):
        self.ids, self.matrix = ids, matrix

    @classmethod
    def load(cls, conn: sqlite3.Connection, model: str) -> NumpyVectorStore:
        rows = conn.execute(
            "SELECT s.id, v.vec FROM symbols s JOIN vectors v ON v.chunk = s.chunk AND v.model = ? ORDER BY s.id",
            (model,),
        ).fetchall()
        if not rows:
            return cls(np.empty(0, np.int64), np.empty((0, 1), np.float32))
        ids = np.fromiter((r[0] for r in rows), np.int64, len(rows))
        matrix = np.frombuffer(b"".join(r[1] for r in rows), np.float16).reshape(len(rows), -1).astype(np.float32)
        return cls(ids, matrix)

    def search(self, query, k):
        if not len(self.ids) or query.shape[0] != self.matrix.shape[1]:
            return []
        scores = self.matrix @ query
        k = min(k, len(scores))
        top = np.argpartition(-scores, k - 1)[:k]
        top = top[np.argsort(-scores[top], kind="stable")]
        return [(int(self.ids[i]), float(scores[i])) for i in top]

    def __len__(self):
        return len(self.ids)
