"""The real server as its own process: index, ask, stop, start again."""

import json
import os
import signal
import socket
import subprocess
import sys
import time
import urllib.error
import urllib.request

import pytest

from .conftest import SHOP, write_tree


def free_port() -> int:
    for port in range(7340, 7350):
        with socket.socket() as s:
            try:
                s.bind(("127.0.0.1", port))
                return port
            except OSError:
                continue
    pytest.fail("no free port in 7340-7349")


class Server:
    def __init__(self, tmp):
        self.tmp, self.port = tmp, free_port()

    def start(self):
        env = {
            **{k: v for k, v in os.environ.items() if not k.startswith(("CODEATLAS_", "ANTHROPIC_"))},
            "CODEATLAS_DATA_DIR": str(self.tmp / "data"),
            "CODEATLAS_EMBEDDER": "hashing",
            "CODEATLAS_LOCAL_ROOTS": str(self.tmp / "roots"),
            "CODEATLAS_PORT": str(self.port),
        }
        self.proc = subprocess.Popen([sys.executable, "-m", "codeatlas", "serve"], env=env, stderr=subprocess.PIPE)
        for _ in range(200):
            try:
                assert self.call("/healthz")["status"] == "ok"
                return
            except (urllib.error.URLError, ConnectionError):
                assert self.proc.poll() is None, self.proc.stderr.read().decode()
                time.sleep(0.1)
        pytest.fail("the server did not start")

    def stop(self) -> int:
        self.proc.send_signal(signal.SIGTERM)
        code = self.proc.wait(15)
        self.proc.stderr.close()
        return code

    def call(self, path, body=None, method=None):
        data = None if body is None else json.dumps(body).encode()
        request = urllib.request.Request(
            f"http://127.0.0.1:{self.port}{path}", data, {"Content-Type": "application/json"}, method=method
        )
        with urllib.request.urlopen(request, timeout=20) as response:
            return json.loads(response.read() or "null")

    def index(self, path) -> str:
        repo = self.call("/api/repos", {"path": str(path)})["id"]
        return self.wait(repo)

    def wait(self, repo) -> str:
        for _ in range(600):
            job = self.call(f"/api/repos/{repo}")["job"]
            if job["status"] not in ("queued", "running"):
                assert job["status"] == "done", job
                return repo
            time.sleep(0.1)
        pytest.fail("indexing did not finish")


@pytest.fixture
def server(tmp_path):
    s = Server(tmp_path)
    s.start()
    yield s
    if s.proc.poll() is None:
        s.proc.kill()
        s.proc.wait()


def test_index_ask_restart(server, tmp_path):
    folder = write_tree(tmp_path / "roots" / "shop", SHOP)
    repo = server.index(folder)
    question = {
        "question": "Where is user authentication implemented, and which files will be affected if I change it?"
    }
    before = server.call(f"/api/repos/{repo}/ask", question)
    assert before["primary"][0]["path"] == "app/auth.py"
    assert {f["path"] for f in before["impact"]["files"]} == {"app/cli.py"}

    # SIGTERM is an ordinary stop: exit code 0 or the signal, no traceback, state on disk.
    assert server.stop() in (0, -signal.SIGTERM)
    server.start()
    assert [r["id"] for r in server.call("/api/repos")] == [repo]
    after = server.call(f"/api/repos/{repo}/ask", question)
    before.pop("took_ms"), after.pop("took_ms")
    assert after == before

    # An edit is picked up by a re-index that reads only the changed file.
    write_tree(
        folder, {"app/admin.py": "from .auth import hash_password\n\ndef reset(p):\n    return hash_password(p)\n"}
    )
    server.call(f"/api/repos/{repo}/reindex", {})
    server.wait(repo)
    assert "1 files read, 6 unchanged" in server.call(f"/api/repos/{repo}")["job"]["phase"]
    paths = {f["path"] for f in server.call(f"/api/repos/{repo}/ask", question)["impact"]["files"]}
    assert "app/admin.py" in paths

    server.call(f"/api/repos/{repo}", method="DELETE")
    assert server.call("/api/repos") == [] and not list((tmp_path / "data" / "repos").glob("*.db"))


def test_kill_during_indexing_recovers(server, tmp_path):
    many = {f"pkg/m{i}.py": f"def f{i}(x):\n    return x + {i}\n" * 40 for i in range(600)}
    folder = write_tree(tmp_path / "roots" / "big", many)
    repo = server.call("/api/repos", {"path": str(folder)})["id"]
    for _ in range(100):
        if server.call(f"/api/repos/{repo}")["job"]["status"] == "running":
            break
        time.sleep(0.02)
    server.proc.kill()
    server.proc.wait()
    server.proc.stderr.close()
    server.start()
    # The worker notices that its server is gone and gives up, so nothing stays "running" for ever.
    for _ in range(100):
        job = server.call(f"/api/repos/{repo}")["job"]
        if job["status"] in ("failed", "done"):
            break
        time.sleep(0.1)
    assert job["status"] in ("failed", "done")
    server.call(f"/api/repos/{repo}/reindex", {})
    server.wait(repo)
    assert server.call(f"/api/repos/{repo}")["stats"]["files"] == 600


def test_command_line(tmp_path):
    folder = write_tree(tmp_path / "shop", SHOP)
    env = {**os.environ, "CODEATLAS_DATA_DIR": str(tmp_path / "data"), "CODEATLAS_EMBEDDER": "hashing"}

    def run(*args):
        done = subprocess.run([sys.executable, "-m", "codeatlas", *args], env=env, capture_output=True, text=True)
        return done.returncode, done.stdout + done.stderr

    assert run("index", str(folder))[0] == 0
    assert "app/auth.py:17  function hash_password" in run("search", "shop", "hash password")[1]
    code, text = run("impact", "shop", "find_user")
    assert code == 0 and "login_view  app/web.py:9  [calls, import, depth 2]" in text
    assert "app/auth.py" in run("ask", "shop", "who calls hash_password?")[1]
    code, text = run("impact", "shop", "nothing_like_it")
    assert code == 1 and "No symbol or file" in text
