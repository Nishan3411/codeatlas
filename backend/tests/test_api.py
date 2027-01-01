"""The HTTP layer: every endpoint, and the checks in front of it."""

import re
import time

import pytest
from fastapi.testclient import TestClient

from codeatlas.api import create_app
from codeatlas.config import Settings
from codeatlas.security import content_security_policy

from .conftest import SHOP, write_tree

BASE = "http://127.0.0.1:7349"


@pytest.fixture(scope="module")
def client(tmp_path_factory):
    tmp = tmp_path_factory.mktemp("api")
    write_tree(tmp / "roots" / "shop", SHOP)
    (tmp / "outside").mkdir()
    patch = pytest.MonkeyPatch()
    patch.setenv("CODEATLAS_DATA_DIR", str(tmp / "data"))
    patch.setenv("CODEATLAS_EMBEDDER", "hashing")
    patch.setenv("CODEATLAS_LOCAL_ROOTS", str(tmp / "roots"))
    patch.setenv("CODEATLAS_FRONTEND_DIR", str(tmp / "no-frontend"))
    patch.delenv("ANTHROPIC_API_KEY", raising=False)
    with TestClient(create_app(Settings()), base_url=BASE) as c:
        c.tmp = tmp
        response = c.post("/api/repos", json={"path": str(tmp / "roots" / "shop")})
        assert response.status_code == 202, response.text
        c.repo = f"/api/repos/{response.json()['id']}"
        deadline = time.time() + 60
        while (job := c.get(c.repo).json()["job"])["status"] in ("queued", "running"):
            assert time.time() < deadline
            time.sleep(0.05)
        assert job["status"] == "done", job
        yield c
    patch.undo()


def sid(client, name):
    return client.get(f"{client.repo}/symbols", params={"name": name}).json()[0]["id"]


def test_health_and_config(client):
    assert client.get("/healthz").json()["status"] == "ok"
    config = client.get("/api/config").json()
    assert config["embedder_kind"] == "hashing" and config["llm"] == {"enabled": False, "model": None}


def test_repository_listing(client):
    (repo,) = client.get("/api/repos").json()
    assert repo["name"] == "shop" and repo["stats"]["files"] == 6


def test_files_and_source(client):
    assert [f["path"] for f in client.get(f"{client.repo}/files").json()] == sorted(SHOP)
    file = client.get(f"{client.repo}/file", params={"path": "app/store.py"}).json()
    assert file["content"].startswith("class UserStore") and file["symbols"][1]["name"] == "UserStore"


def test_symbol_page(client):
    data = client.get(f"{client.repo}/symbols/{sid(client, 'Authenticator.login')}").json()
    assert data["source"].lstrip().startswith("def login")
    assert {e["src"]["qualname"] for e in data["incoming"]} == {"login_view", "test_login"}
    assert {e["dst"]["qualname"] for e in data["outgoing"]} == {"UserStore.find_user", "hash_password"}


def test_position_lookup(client):
    at = client.get(f"{client.repo}/at", params={"path": "app/auth.py", "line": 14}).json()
    assert at["qualname"] == "Authenticator.login"
    assert client.get(f"{client.repo}/at", params={"path": "app/auth.py", "line": 999}).status_code == 404


def test_search_ask_impact(client):
    hits = client.get(f"{client.repo}/search", params={"q": "hash password"}).json()
    assert hits["results"][0]["symbol"]["qualname"] == "hash_password" and hits["semantic_available"]
    answer = client.post(f"{client.repo}/ask", json={"question": "who calls hash_password?"}).json()
    assert answer["engine"] == "local" and "app/auth.py" in answer["markdown"]
    by_symbol = client.get(f"{client.repo}/impact", params={"symbol": sid(client, "find_user")}).json()
    by_file = client.get(f"{client.repo}/impact", params={"path": "app/store.py"}).json()
    assert by_symbol["summary"]["files"] == 3 and by_file["summary"]["files"] == 3


def test_graphs_and_docs(client):
    graph = client.get(f"{client.repo}/graph/symbol/{sid(client, 'login_view')}").json()
    assert {n["label"] for n in graph["nodes"]} >= {"login_view", "main", "Authenticator.login"}
    assert client.get(f"{client.repo}/graph/file", params={"path": "app/auth.py"}).json()["edges"]
    assert client.get(f"{client.repo}/architecture").json()["mermaid"].startswith("flowchart")
    assert client.get(f"{client.repo}/ast", params={"path": "app/web.py"}).json()["type"] == "module"
    assert "# shop" in client.get(f"{client.repo}/docs").json()["markdown"]
    archive = client.get(f"{client.repo}/docs.zip")
    assert archive.content[:2] == b"PK"


@pytest.mark.parametrize(
    "path",
    ["../../../etc/passwd", "/etc/passwd", "app/../../data/catalog.db", "..%2f..%2fetc%2fpasswd", "app/auth.py\0"],
)
@pytest.mark.parametrize("endpoint", ["file", "ast", "docs", "graph/file", "impact"])
def test_paths_cannot_leave_the_index(client, endpoint, path):
    assert client.get(f"{client.repo}/{endpoint}", params={"path": path}).status_code == 404


@pytest.mark.parametrize("repo_id", ["../catalog", "x" * 12, "0" * 12, "%2e%2e%2fcatalog", "a'--"])
def test_unknown_repository(client, repo_id):
    assert client.get(f"/api/repos/{repo_id}/files").status_code == 404


def test_folder_outside_the_roots_is_refused(client):
    for path in (client.tmp / "outside", client.tmp / "data", "/etc", f"{client.tmp}/roots/../outside"):
        response = client.post("/api/repos", json={"path": str(path)})
        assert response.status_code == 400 and "outside" in response.json()["detail"]


def test_bad_input_is_rejected(client):
    assert client.post("/api/repos", json={}).status_code == 400
    assert client.post("/api/repos", json={"url": "file:///etc"}).status_code == 400
    assert client.get(f"{client.repo}/search", params={"q": "x", "limit": 9999}).status_code == 422
    assert client.get(f"{client.repo}/impact").status_code == 400
    assert client.get("/api/nope").status_code == 404
    assert client.post(f"{client.repo}/ask", json={"question": "a" * 70_000}).status_code in (413, 422)


# -- the middleware --------------------------------------------------------


def test_foreign_host_and_origin(client):
    assert client.get("/api/repos", headers={"Host": "evil.example"}).status_code == 421
    assert client.get("/", headers={"Host": "evil.example"}).status_code == 421
    for headers in ({"Origin": "https://evil.example"}, {"Origin": "null"}, {"Sec-Fetch-Site": "cross-site"}):
        assert client.post(f"{client.repo}/reindex", headers=headers).status_code == 403
        assert client.delete(client.repo, headers=headers).status_code == 403
    assert client.get("/api/repos").status_code == 200


def test_security_headers(client):
    headers = client.get("/healthz").headers
    assert "default-src 'none'" in headers["content-security-policy"]
    assert headers["x-content-type-options"] == "nosniff"


def test_csp_allows_only_the_known_inline_scripts(tmp_path):
    (tmp_path / "index.html").write_text("<script>one()</script><script src='/a.js'></script>")
    csp = content_security_policy(tmp_path)
    assert len(re.findall("sha256-", csp)) == 1 and "script-src 'self' 'sha256-" in csp


def test_token_is_required_when_set(tmp_path):
    settings = Settings(data_dir=tmp_path, access_token="t0ken", embedder="none", frontend_dir=tmp_path / "x")
    with TestClient(create_app(settings), base_url=BASE) as c:
        assert c.get("/healthz").status_code == 200
        assert c.get("/api/repos").status_code == 401
        assert c.get("/api/repos", headers={"Authorization": "Bearer wrong"}).status_code == 401
        assert c.get("/api/repos", headers={"Authorization": "Bearer t0ken"}).status_code == 200


def test_public_bind_needs_a_token(tmp_path):
    with pytest.raises(SystemExit, match="ACCESS_TOKEN"):
        create_app(Settings(data_dir=tmp_path, host="0.0.0.0", access_token="", embedder="none"))


def test_lists_over_the_repository(client):
    get = lambda name, **params: client.get(f"{client.repo}/{name}", params=params)  # noqa: E731
    assert len(get("galaxy").json()["files"]) == 6
    assert get("definitions", sort="name", limit=3).json()["rows"][0]["name"]
    assert get("definitions", sort="id; DROP TABLE symbols").status_code == 422
    assert get("suggest", q="find").json() and get("suggest", q="").status_code == 422
    assert get("outside").json() == [] and get("history").json()["recorded"] is True
    assert get("links", path="app/auth.py").json()["links"] and get("links", path="../x").status_code == 404
