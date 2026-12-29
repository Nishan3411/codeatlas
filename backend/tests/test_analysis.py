"""Impact, architecture and generated documentation."""

import pytest

from codeatlas import architecture, docs, impact, syntax

from .conftest import SHOP


def target(repo, name):
    return repo.find_symbols(name)[0]["id"]


def reached(result):
    return {d["symbol"]["qualname"]: (d["depth"], d["confidence"], d["relation"]) for d in result["dependents"]}


def test_transitive_callers_with_depth(shop):
    result = impact.analyse(shop, [target(shop, "UserStore.find_user")])
    assert reached(result) == {
        "Authenticator.login": (1, "import", "calls"),
        "login_view": (2, "import", "calls"),
        "test_login": (2, "import", "calls"),
        "main": (3, "import", "calls"),
    }
    assert [f["path"] for f in result["files"]] == ["app/auth.py", "app/web.py", "app/cli.py"]
    assert [f["path"] for f in result["tests"]] == ["tests/test_auth.py"]
    assert result["summary"]["files"] == 3 and result["summary"]["test_files"] == 1
    assert "app/billing.py" not in {i["path"] for i in result["importers"]}


def test_depth_and_confidence_limits(shop):
    seed = [target(shop, "UserStore.find_user")]
    assert reached(impact.analyse(shop, seed, max_depth=1)).keys() == {"Authenticator.login"}
    assert not impact.analyse(shop, seed, min_confidence=2)["dependents"]


def test_evidence_lines_are_real_call_sites(shop):
    for d in impact.analyse(shop, [target(shop, "UserStore.find_user")])["dependents"]:
        line = shop.line(d["evidence"]["path"], d["evidence"]["line"])
        assert d["via"]["name"] in line


def test_path_is_as_certain_as_its_weakest_edge(workspace):
    """The shorter route is a guess, the longer one is certain: report the certain one."""
    workspace.index(
        {
            "a.py": """
            class Engine:
                def ignite(self): ...
            def start(e: Engine):
                e.ignite()
            def middle(e: Engine):
                start(e)
            def far(x, e: Engine):
                x.ignite()
                middle(e)
            def guess(x):
                x.ignite()
            """
        }
    )
    repo = workspace.open()
    found = reached(impact.analyse(repo, [target(repo, "ignite")]))
    assert found["far"][:2] == (3, "import")
    assert found["guess"][:2] == (1, "name")


def test_constructor_and_dynamic_dispatch(workspace):
    workspace.index(
        {
            "a.py": """
            def connect(): ...
            class Base:
                def run(self): ...
            class Job(Base):
                def __init__(self):
                    connect()
                def run(self):
                    connect()
            def make():
                return Job()
            def go(b: Base):
                b.run()
            """
        }
    )
    repo = workspace.open()
    found = reached(impact.analyse(repo, [target(repo, "connect")]))
    assert found["make"][2] == "instantiates" and found["make"][0] == 2
    assert found["go"] == (2, "name", "may-call")


def test_recursion_and_cycles_terminate(workspace):
    workspace.index({"a.py": "def a():\n    b()\ndef b():\n    a()\n    b()\n"})
    repo = workspace.open()
    assert reached(impact.analyse(repo, [target(repo, "a")])).keys() == {"b"}


def test_go_methods_count_as_part_of_their_type(workspace):
    workspace.index(
        {
            "go.mod": "module x.com/m\n",
            "s/a.go": "package s\ntype M struct{}\n",
            "s/b.go": "package s\nfunc (m *M) Load() {}\nfunc Use(m *M) { m.Load() }\n",
        }
    )
    repo = workspace.open()
    assert "Use" in reached(impact.analyse(repo, [target(repo, "M")]))


# -- architecture ----------------------------------------------------------


def test_architecture_weights_and_cycles(workspace):
    files = {f"core/c{i}.py": f"def f{i}(): ...\n" for i in range(12)}
    files |= {
        "web/a.py": "from core.c0 import f0\nfrom jobs.b import g\ndef h():\n    f0()\n    g()\n",
        "jobs/b.py": "from web import a\ndef g():\n    a.h()\n",
    }
    files |= {f"web/x{i}.py": "x = 1\n" for i in range(6)} | {f"jobs/x{i}.py": "x = 1\n" for i in range(6)}
    workspace.index(files)
    graph = architecture.build(workspace.open(), max_nodes=4)
    assert {n["id"] for n in graph["nodes"]} == {"core", "web", "jobs"}
    cyclic = {(e["src"], e["dst"]): e["cyclic"] for e in graph["edges"]}
    assert cyclic == {("web", "core"): False, ("web", "jobs"): True, ("jobs", "web"): True}
    # Only the lighter half of the cycle is reported as running backwards.
    assert sum(e["back"] for e in graph["edges"]) == 1
    assert "n0" in architecture.to_mermaid(graph)


def test_back_edges_break_every_cycle():
    weights = {("a", "b"): 50, ("b", "c"): 40, ("c", "a"): 2, ("c", "d"): 9, ("d", "b"): 1}
    assert architecture._back_edges(weights) == {("c", "a"), ("d", "b")}


def test_architecture_drills_down_to_files(shop):
    graph = architecture.build(shop, "app")
    assert all(n["is_file"] for n in graph["nodes"])
    assert {"src": "app/web.py", "dst": "app/auth.py"} in [{k: e[k] for k in ("src", "dst")} for e in graph["edges"]]


def test_mermaid_labels_cannot_break_out(workspace):
    workspace.index({'we"]; click n0 "x/a.py': "x = 1\n", "b/b.py": "y = 1\n"})
    text = architecture.to_mermaid(architecture.build(workspace.open()))
    assert all(line.count('"') in (0, 2) for line in text.splitlines()) and ";" not in text


# -- documentation ---------------------------------------------------------


def test_file_page(shop):
    page = docs.file_page(shop, "app/auth.py")
    assert "User authentication: passwords and sessions." in page
    assert "`app/web.py:9`" in page  # where the class is used
    assert "## Without a doc comment" in page and "`hash_password`" in page.split("Without a doc comment")[1]
    assert docs.file_page(shop, "../../etc/passwd") is None


def test_routes_and_overview(shop):
    (route,) = docs.routes(shop)
    assert route == {
        "methods": ["POST"],
        "path": "/login",
        "handler": "login_view",
        "file": "app/web.py",
        "line": 8,
    }
    text = docs.overview(shop, "shop")
    assert text.startswith("# shop") and "/login" in text and "```mermaid" in text


def test_docstrings_cannot_inject_markup(workspace):
    evil = "<img src=x onerror=alert(1)> [click](javascript:alert(1)) ![x](http://evil/p.png) `code`"
    workspace.index({"a.py": f'def f():\n    """{evil}"""\n'})
    page = docs.file_page(workspace.open(), "a.py")
    assert "<img" not in page and "](" not in page.replace("\\](", "").replace("\\]", "")


@pytest.mark.parametrize("path", sorted(SHOP))
def test_ast_excerpt_matches_the_source(shop, path):
    source = shop.content(path)
    tree = syntax.excerpt(source, path, depth=4)

    def walk(node):
        yield node
        for child in node.get("children", []):
            yield from walk(child)

    assert tree["bytes"][0] <= tree["bytes"][1] == len(source)
    for node in walk(tree):
        start, end = node["bytes"]
        assert 0 <= start <= end <= len(source)
        assert source[:start].count(b"\n") + 1 == node["start"][0]
        for child in node["children"]:
            assert start <= child["bytes"][0] <= child["bytes"][1] <= end


def test_ast_is_loaded_level_by_level(shop):
    source = shop.content("app/auth.py")
    top = syntax.excerpt(source, "app/auth.py", depth=2)
    collapsed = next(n for n in top["children"] if n["more"])
    start, end = collapsed["bytes"]
    opened = syntax.excerpt(source, "app/auth.py", start=start, end=end, depth=2)
    assert opened["type"] == collapsed["type"] and opened["children"]
