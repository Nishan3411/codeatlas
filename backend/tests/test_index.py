"""Index lifecycle: incremental runs, atomicity, readers during a rebuild."""

import pytest

from codeatlas.indexer import Indexer
from codeatlas.search.embed import HashingEmbedder
from codeatlas.store.graph import CONFIDENCE

from .conftest import SHOP


def edges(repo):
    rows = repo.conn.execute("SELECT id FROM symbols").fetchall()
    ids = [r[0] for r in rows]
    names = {i: f"{s['path']}::{s['qualname']}" for i, s in repo.symbols(ids).items()}
    return {(e.kind, names[e.src], names[e.dst], e.confidence) for e in repo.graph.outgoing(ids)}


def test_incremental_equals_full_rebuild(workspace, tmp_path):
    workspace.index(SHOP)
    # The definition moves to another module; its importer is untouched.
    changed = {"app/store.py": "from .rows import UserStore\n", "app/rows.py": SHOP["app/store.py"]}
    report = workspace.index(changed)
    assert (report.changed, report.unchanged) == (2, 5)
    incremental = edges(workspace.open())
    workspace.db = tmp_path / "fresh.db"
    workspace.index()
    assert incremental == edges(workspace.open())
    assert ("calls", "app/auth.py::Authenticator.login", "app/rows.py::UserStore.find_user", 1) in incremental


def test_unchanged_run_reads_nothing_and_embeds_nothing(workspace):
    class Counting(HashingEmbedder):
        texts = 0

        def documents(self, texts):
            Counting.texts += len(texts)
            return super().documents(texts)

    workspace.index(SHOP, Counting())
    first = Counting.texts
    report = workspace.index({}, Counting())
    assert first > 0 and Counting.texts == first
    assert (report.changed, report.removed) == (0, 0)


def test_removed_file_leaves_nothing_behind(workspace):
    workspace.index(SHOP)
    (workspace.root / "app/billing.py").unlink()
    assert workspace.index().removed == 1
    repo = workspace.open()
    assert repo.file("app/billing.py") is None and not repo.find_symbols("invoice_total")
    orphans = "SELECT COUNT(*) FROM vectors WHERE chunk NOT IN (SELECT chunk FROM symbols WHERE chunk IS NOT NULL)"
    assert repo.conn.execute(orphans).fetchone()[0] == 0


def test_failure_keeps_the_previous_index(workspace, monkeypatch):
    workspace.index(SHOP)
    before = edges(workspace.open())

    def boom(self, *a):
        raise RuntimeError("disk full")

    monkeypatch.setattr(Indexer, "_embed", boom)
    with pytest.raises(RuntimeError):
        workspace.index({"app/store.py": "x = 1\n"})
    after = workspace.open()
    assert edges(after) == before and after.find_symbols("UserStore")


def test_open_reader_keeps_its_snapshot(workspace):
    workspace.index(SHOP)
    old = workspace.open()
    assert old.find_symbols("UserStore")
    workspace.index({"app/store.py": "x = 1\n"})
    assert old.find_symbols("UserStore") and not workspace.open().find_symbols("UserStore")


def test_every_stored_line_exists(shop):
    for e in shop.graph.outgoing([r[0] for r in shop.conn.execute("SELECT id FROM symbols")]):
        src = shop.symbol(e.src)
        assert all(shop.line(src["path"], n) for n in e.lines)
    assert set(CONFIDENCE) == {"exact", "import", "name"}
