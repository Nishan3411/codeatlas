from __future__ import annotations

import textwrap
from pathlib import Path

import pytest

from codeatlas.indexer import Indexer
from codeatlas.ingest.scan import scan
from codeatlas.lang import extract
from codeatlas.paths import is_test_path
from codeatlas.repository import Repository
from codeatlas.resolver import Resolver
from codeatlas.search.embed import HashingEmbedder


def write_tree(root: Path, files: dict[str, str | bytes]) -> Path:
    for name, text in files.items():
        path = root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(text if isinstance(text, bytes) else textwrap.dedent(text).lstrip("\n").encode())
    return root


def scan_tree(root: Path):
    return scan(root, max_files=1000, max_file_kb=1024, max_total_mb=20)


class Workspace:
    """A folder with source files and the index built from it."""

    def __init__(self, tmp: Path):
        self.root, self.db = tmp / "src", tmp / "index.db"
        self.root.mkdir()
        self._open: list[Repository] = []

    def index(self, files: dict[str, str | bytes] | None = None, embedder=None):
        write_tree(self.root, files or {})
        indexer = Indexer(self.db, embedder or HashingEmbedder())
        try:
            return indexer.run(scan_tree(self.root))
        finally:
            indexer.close()

    def open(self) -> Repository:
        repo = Repository(self.db)
        self._open.append(repo)
        return repo

    def close(self) -> None:
        for repo in self._open:
            repo.close()


@pytest.fixture
def workspace(tmp_path):
    ws = Workspace(tmp_path)
    yield ws
    ws.close()


@pytest.fixture
def resolve():
    """Resolve in-memory files; returns {(kind, 'file::source', 'file::target'): Edge}."""

    def run(files: dict[str, str], configs: dict[str, str] | None = None):
        facts = {p: extract(textwrap.dedent(t).encode(), p) for p, t in files.items()}
        result = Resolver(facts, configs, is_test_path).run()
        name = lambda ref: f"{ref[0]}::{facts[ref[0]].symbols[ref[1]].qualname}"  # noqa: E731
        return {(e.kind, name(e.src), name(e.dst)): e for e in result.edges}

    return run


# A small login service, used by the tests of search, impact, answers and the API.
SHOP = {
    "app/auth.py": '''
        """User authentication: passwords and sessions."""
        from .store import UserStore


        class Authenticator:
            """Checks passwords and issues sessions."""

            def __init__(self, store: UserStore):
                self.store = store

            def login(self, name, password):
                """Authenticate a user by password and return a session token."""
                user = self.store.find_user(name)
                return hash_password(password) == user


        def hash_password(password):
            return password[::-1]
        ''',
    "app/store.py": '''
        class UserStore:
            def find_user(self, name):
                """Load one user row."""
                return name
        ''',
    "app/web.py": """
        from .auth import Authenticator
        from .store import UserStore

        app = object()


        @app.route("/login", methods=["POST"])
        def login_view(name, password):
            return Authenticator(UserStore()).login(name, password)
        """,
    "app/cli.py": """
        from . import web


        def main():
            return web.login_view("a", "b")
        """,
    "app/billing.py": '''
        def invoice_total(rows):
            """Sum the invoice rows."""
            return sum(rows)
        ''',
    "tests/test_auth.py": """
        from app.auth import Authenticator, hash_password


        def test_login():
            assert Authenticator(None).login("a", "b")
        """,
}


@pytest.fixture
def shop(workspace):
    workspace.index(SHOP)
    return workspace.open()
