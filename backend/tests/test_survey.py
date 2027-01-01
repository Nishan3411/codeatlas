"""History, and the lists over a whole repository."""

import os
import subprocess

import pytest

from codeatlas import survey
from codeatlas.indexer import Indexer
from codeatlas.ingest.history import parse_log, read_history
from codeatlas.search.embed import HashingEmbedder

from .conftest import SHOP, scan_tree, write_tree


def git(root, *args, when=1_700_000_000):
    env = {
        **os.environ,
        **{
            f"GIT_{who}_{what}": value
            for who in ("AUTHOR", "COMMITTER")
            for what, value in (("NAME", "Ada"), ("EMAIL", "a@example.com"), ("DATE", f"{when} +0000"))
        },
        "GIT_CONFIG_GLOBAL": os.devnull,
    }
    subprocess.run(["git", "-C", str(root), *args], env=env, check=True, capture_output=True)


@pytest.fixture
def versioned(workspace):
    root = write_tree(workspace.root, SHOP)
    git(root, "init", "-q", "-b", "main")
    git(root, "add", ".")
    git(root, "commit", "-qm", "Start")
    with (root / "app/store.py").open("a") as f:
        f.write("\n# later\n")
    write_tree(root, {"docs/größe.txt": "x"})
    git(root, "add", ".")
    git(root, "commit", "-qm", "Change the store | and \x1b more", when=1_700_000_100)
    return workspace


def index(workspace, commits=()):
    indexer = Indexer(workspace.db, HashingEmbedder())
    try:
        indexer.run(scan_tree(workspace.root), commits)
    finally:
        indexer.close()
    return workspace.open()


def test_history_is_read_newest_first(versioned):
    newest, first = read_history(versioned.root)
    assert (newest.author, newest.at) == ("Ada", 1_700_000_100) and newest.subject.startswith("Change the store | and")
    assert newest.files == [("M", "app/store.py"), ("A", "docs/größe.txt")]
    assert {p for _, p in first.files} == set(SHOP)


def test_a_folder_inside_a_repository_sees_only_itself(versioned):
    newest, _ = read_history(versioned.root / "app")
    assert newest.files == [("M", "store.py")]


def test_no_history_is_not_an_error(tmp_path):
    assert read_history(tmp_path) == []


def test_the_configuration_of_a_repository_runs_nothing(versioned, tmp_path):
    trap = tmp_path / "trap"
    script = write_tree(tmp_path, {"run.sh": f"#!/bin/sh\ntouch {trap}\n"}) / "run.sh"
    script.chmod(0o755)
    for key in ("core.fsmonitor", "core.pager", "diff.external", "gpg.program", "core.sshCommand", "diff.x.textconv"):
        git(versioned.root, "config", key, str(script))
    git(versioned.root, "config", "log.showSignature", "true")
    write_tree(versioned.root, {".gitattributes": "* diff=x\n"})
    trap.unlink(missing_ok=True)
    assert len(read_history(versioned.root)) == 2 and not trap.exists()


def test_the_oldest_commit_of_a_shallow_clone_is_left_out():
    text = "\x1eaaa\x1f2\x1fAda\x1fNew\n\nM\ta.py\n\x1ebbb\x1f1\x1fAda\x1fOld\n\nA\ta.py\nA\tb.py\n"
    assert [c.sha for c in parse_log(text, {"bbb"})] == ["aaa"]


def test_history_of_the_index(versioned):
    repo = index(versioned, read_history(versioned.root))
    page = survey.history(repo)
    assert page["recorded"] and [len(c["files"]) for c in page["commits"]] == [2, 6]
    top = page["files"][0]
    assert (top["path"], top["commits"], top["last"]) == ("app/store.py", 2, 1_700_000_100) and top["used_by"] >= 1
    assert len(survey.history(repo, "app/store.py")["commits"]) == 2
    assert len(survey.history(repo, "app/auth.py")["commits"]) == 1


def test_an_index_from_before_the_history(workspace):
    repo = index(workspace) if write_tree(workspace.root, SHOP) else None
    assert survey.history(repo) == {"recorded": True, "commits": [], "files": []}
    repo.close()
    import sqlite3

    with sqlite3.connect(workspace.db) as c:
        c.execute("DROP TABLE commits")
    assert survey.history(workspace.open())["recorded"] is False


def test_galaxy_has_every_file_and_valid_links(workspace):
    write_tree(workspace.root, SHOP)
    page = survey.galaxy(index(workspace))
    paths = [f["path"] for f in page["files"]]
    assert paths == sorted(SHOP)
    pairs = {(paths[a], paths[b]) for a, b, _, _ in page["links"]}
    assert ("app/auth.py", "app/store.py") in pairs and all(a != b for a, b in pairs)


def test_definitions_filter_sort_and_page(workspace):
    write_tree(workspace.root, SHOP)
    repo = index(workspace)
    everything = survey.definitions(repo, tests=True, limit=500)
    assert everything["total"] == len(everything["rows"])
    used = [r["used_by"] for r in everything["rows"]]
    assert used == sorted(used, reverse=True) and used[0] > 0
    second = survey.definitions(repo, tests=True, limit=2, offset=2)["rows"]
    assert [r["id"] for r in second] == [r["id"] for r in everything["rows"][2:4]]
    assert not any(r["is_test"] for r in survey.definitions(repo)["rows"])
    assert {r["kind"] for r in survey.definitions(repo, kind="class")["rows"]} == {"class"}
    assert survey.definitions(repo, text="100%_")["total"] == 0
    assert all(not r["doc"] for r in survey.definitions(repo, undocumented=True)["rows"])


def test_suggestions_put_the_exact_name_first(workspace):
    workspace.root.joinpath("a.py").write_text(
        "def find_all(): pass\ndef find(): pass\ndef refind(): pass\nfinder = 1\n"
    )
    names = [s["name"] for s in survey.suggest(index(workspace), "find")]
    assert names[0] == "find" and names[-1] == "refind" and set(names) == {"find", "find_all", "finder", "refind"}


def test_outside_packages_are_grouped_and_classified(workspace):
    write_tree(
        workspace.root,
        {
            "a.py": "import os.path\nimport os\nfrom flask.json import tag\nimport flask\n",
            "b.ts": "import fs from 'node:fs'\nimport x from '@scope/pkg/deep'\n",
            "go.mod": "module example.com/me\n",
            "c.go": 'package main\nimport (\n\t"net/http"\n\t"github.com/a/b/c"\n)\nfunc main() { http.Get(""); c.Run() }\n',
        },
    )
    found = {e["name"]: e for e in survey.outside(index(workspace))}
    origin = {name: e["origin"] for name, e in found.items()}
    assert origin["flask"] == origin["@scope/pkg"] == origin["github.com/a/b"] == "package"
    assert origin["os"] == origin["node:fs"] == origin["net"] == "standard"
    assert survey._origin("@/logo.svg", "tsx") == survey._origin("../gone", "tsx") == "unresolved"
    assert len(found["flask"]["modules"]) == 2 and found["flask"]["files"] == [
        {"path": "a.py", "is_test": False, "imports": 2}
    ]


def test_links_of_a_file_name_a_line_that_holds_the_target(workspace):
    write_tree(workspace.root, SHOP)
    repo = index(workspace)
    page = survey.links(repo, "app/auth.py")
    targets = {t["id"]: t for t in page["targets"]}
    assert page["links"] and any(t["path"] == "app/store.py" for t in targets.values())
    for line, dst, _, kind, _ in page["links"]:
        if targets[dst]["kind"] != "module" and kind == "calls":
            assert targets[dst]["name"] in repo.line("app/auth.py", line)
    assert page["used"] and all(n > 0 for n in page["used"].values())
