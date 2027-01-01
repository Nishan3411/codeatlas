"""Record what the site shows, from a running CodeAtlas with Redash and Flask in it.

    python site/scripts/data.py http://127.0.0.1:7300      (from the repository root)

data/sky.json       every file of Redash and every reference between two files, for the galaxy
data/story.json     one function, its file, who uses it, what it uses, and its source
data/answers.json   questions with the answers of the local engine, and the lines around every citation
data/reach.json     what a change of a few definitions reaches
data/flask.json     the files of src/flask; public/flask/N.json has the source and the links of file N
public/licences.txt the licences of both repositories. Their source is shown on the site.
"""

from __future__ import annotations

import json
import subprocess
import sys
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SITE = ROOT / "site"
BASE = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:7300"
FILE, NAME, LINE = "redash/tasks/queries/execution.py", "enqueue_query", 104
QUESTIONS = [
    "Where are old query results cleaned up?",
    "Where are alerts evaluated?",
    "How does Redash connect to PostgreSQL?",
    "What does run_query do?",
    "Where is enqueue_query used?",
    "Where are dashboards rendered?",
    "Where are permissions checked?",
    "How do I bake a cake?",
]
REACH = ["enqueue_query", "gen_query_hash", "User.verify_password", "Alert.evaluate", "Query"]


def call(url_path: str, body: dict | None = None, **query: object):
    url = f"{BASE}/api{url_path}" + (f"?{urllib.parse.urlencode(query)}" if query else "")
    data = json.dumps(body).encode() if body else None
    with urllib.request.urlopen(urllib.request.Request(url, data, {"Content-Type": "application/json"})) as r:
        return json.load(r)


def write(path: str, data: object) -> None:
    file = SITE / path
    file.parent.mkdir(parents=True, exist_ok=True)
    file.write_text(json.dumps(data, separators=(",", ":"), ensure_ascii=False) + "\n")
    if not path.startswith("public/flask"):
        print(f"{path}: {file.stat().st_size / 1024:.0f} KB")


def short(s: dict) -> dict:
    """A definition with only what the site needs."""
    return {
        k: s[k] for k in ("id", "kind", "name", "qualname", "path", "start_line", "end_line", "name_line", "is_test")
    }


def main() -> None:
    repos = {r["name"]: r for r in call("/repos") if r["indexed_at"]}
    redash, flask = repos["getredash/redash"], repos["pallets/flask"]
    at = f"/repos/{redash['id']}"

    sky = call(f"{at}/galaxy")
    files = [[f["path"], f["lang"], f["lines"], f["symbols"], int(f["is_test"])] for f in sky["files"]]
    write("data/sky.json", {"files": files, "links": [link[:3] for link in sky["links"]]})

    page = call(f"{at}/file", path=FILE)
    chosen = next(s for s in page["symbols"] if s["name"] == NAME)
    full = call(f"{at}/symbols/{chosen['id']}")
    graph = call(f"{at}/graph/symbol/{chosen['id']}")
    known = {n["id"]: n for n in graph["nodes"]}

    def end(edge: dict, side: str) -> dict:
        n = known[edge[side]]
        return {k: n[k] for k in ("label", "path", "line", "is_test")} | {"level": edge["confidence"]}

    lines = page["content"].split("\n")
    first, last = chosen["start_line"], chosen["end_line"]
    links = call(f"{at}/links", path=FILE)
    here = [x for x in links["links"] if first <= x[0] <= last]
    stats = redash["stats"]
    write(
        "data/story.json",
        {
            "repo": {
                "name": redash["name"],
                "commit": redash["commit_sha"],
                "files": len(files),
                "lines": stats["lines"],
                "symbols": stats["symbols"],
                "references": stats["graph"]["edges"],
            },
            "file": FILE,
            "definitions": [
                [s["qualname"], s["kind"], s["start_line"], s["end_line"]]
                for s in page["symbols"]
                if s["kind"] != "module"
            ],
            "name": NAME,
            "line": LINE,
            "first": first,
            "code": "\n".join(lines[first - 1 : last]),
            "above": [end(e, "src") for e in graph["edges"] if e["dst"] == chosen["id"]],
            "below": [end(e, "dst") for e in graph["edges"] if e["src"] == chosen["id"]],
            "links": {
                "targets": [short(t) for t in links["targets"] if any(x[1] == t["id"] for x in here)],
                "links": [[x[0] - first + 1, *x[1:]] for x in here],
                "used": {},
            },
            "lines": full["end_line"] - full["start_line"] + 1,
        },
    )

    sources: dict[str, list[str]] = {}
    answers = []
    for question in QUESTIONS:
        a = call(f"{at}/ask", {"question": question, "engine": "local"})
        excerpts = {}
        for section in a["sections"]:
            section["statements"] = section["statements"][:5]
            for statement in section["statements"]:
                for c in statement["citations"]:
                    path = c["path"]
                    if path not in sources:
                        sources[path] = call(f"{at}/file", path=path)["content"].split("\n")
                    start = max(1, c["line"] - 4)
                    excerpts[f"{path}:{c['line']}"] = [start, "\n".join(sources[path][start - 1 : c["line"] + 9])]
                    if c["text"][:40] not in sources[path][c["line"] - 1]:
                        raise SystemExit(f"{path}:{c['line']} does not say {c['text']}")
        answers.append({k: a[k] for k in ("question", "sections", "notes", "took_ms")} | {"excerpts": excerpts})
    write("data/answers.json", answers)

    reach = []
    for name in REACH:
        s = next(
            d
            for d in call(f"{at}/definitions", q=name, limit=50, tests="true")["rows"]
            if d["qualname"] == name and d["lang"] == "python"
        )
        r = call(f"{at}/impact", symbol=s["id"], depth=10)
        rows = [
            [f["path"], f["depth"], f["confidence"], f["line"], t]
            for t, key in ((0, "files"), (1, "tests"))
            for f in r[key]
        ]
        reach.append({"target": short(s), "files": rows})
    write("data/reach.json", reach)

    names = []
    for f in call(f"/repos/{flask['id']}/files"):
        if not f["path"].startswith("src/flask/"):
            continue
        names.append([f["path"], f["lines"]])
        page = call(f"/repos/{flask['id']}/file", path=f["path"])
        write(
            f"public/flask/{len(names) - 1}.json",
            {
                "lang": page["lang"],
                "content": page["content"],
                "links": call(f"/repos/{flask['id']}/links", path=f["path"]),
            },
        )
    write("data/flask.json", {"commit": flask["commit_sha"], "files": names})
    text = []
    for repo, name in ((redash, "LICENSE"), (flask, "LICENSE.txt")):
        url = f"https://raw.githubusercontent.com/{repo['name']}/{repo['commit_sha']}/{name}"
        licence = subprocess.run(
            ["curl", "-sSf", "--max-time", "20", url], check=True, capture_output=True, text=True
        ).stdout
        text.append(f"{repo['name']}, https://github.com/{repo['name']}, commit {repo['commit_sha']}\n\n{licence}")
    (SITE / "public/licences.txt").write_text(
        "The site of CodeAtlas shows source code of two projects.\n\n" + "\n\n----\n\n".join(text)
    )


main()
