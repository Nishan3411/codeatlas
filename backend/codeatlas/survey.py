"""Views over a whole index: every file and its links, a list of definitions, outside packages, recent changes."""

from __future__ import annotations

import json
import sys
from collections import defaultdict

from .docs import _package
from .repository import SYMBOL_SQL, Repository, brief
from .store.graph import CONFIDENCE_NAMES

_NODE = frozenset(
    "assert async_hooks buffer child_process cluster console constants crypto dgram dns domain events fs http http2 https "
    "inspector module net os path perf_hooks process punycode querystring readline repl stream string_decoder timers tls "
    "tty url util v8 vm wasi worker_threads zlib test".split()
)
SORTS = {
    "used_by": "used_by DESC, s.qualname",
    "uses": "uses DESC, s.qualname",
    "lines": "s.end_line - s.start_line DESC, s.qualname",
    "name": "s.name COLLATE NOCASE, f.path",
    "path": "f.path, s.start_line",
}


def _like(text: str) -> str:
    return "%" + text.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"


def galaxy(repo: Repository) -> dict:
    """All files and all references between them. Guesses by name alone are left out."""
    files = repo.files()
    index = {f["id"]: i for i, f in enumerate(files)}
    rows = repo.conn.execute(
        "SELECT s.file_id, d.file_id, COUNT(*), MAX(e.confidence) FROM edges e JOIN symbols s ON s.id = e.src "
        "JOIN symbols d ON d.id = e.dst WHERE e.confidence >= 1 AND s.file_id != d.file_id GROUP BY s.file_id, d.file_id"
    )
    return {
        "files": [{k: f[k] for k in ("path", "lang", "lines", "symbols", "is_test")} for f in files],
        "links": [[index[a], index[b], n, CONFIDENCE_NAMES[level]] for a, b, n, level in rows],
    }


def definitions(
    repo: Repository,
    *,
    text: str = "",
    kind: str | None = None,
    tests: bool = False,
    undocumented: bool = False,
    sort: str = "used_by",
    offset: int = 0,
    limit: int = 50,
) -> dict:
    where, args = ["s.kind != 'module'"], []
    if text:
        where.append("(s.qualname LIKE ? ESCAPE '\\' OR f.path LIKE ? ESCAPE '\\')")
        args += [_like(text)] * 2
    if kind:
        where.append("s.kind = ?")
        args.append(kind)
    if not tests:
        where.append("f.is_test = 0")
    if undocumented:
        where.append("s.doc = '' AND s.exported = 1 AND s.kind != 'variable'")
    condition = " AND ".join(where)
    total = repo.conn.execute(
        f"SELECT COUNT(*) FROM symbols s JOIN files f ON f.id = s.file_id WHERE {condition}", args
    ).fetchone()[0]
    # A count of places that use it, not of calls: one function that calls another ten times counts once.
    count = (
        "(SELECT COUNT(DISTINCT e.{0}) FROM edges e WHERE e.{1} = s.id AND e.kind != 'imports' AND e.confidence >= 1)"
    )
    sql = SYMBOL_SQL.replace(
        "SELECT ", f"SELECT {count.format('src', 'dst')} AS used_by, {count.format('dst', 'src')} AS uses, ", 1
    )
    rows = repo.conn.execute(f"{sql} WHERE {condition} ORDER BY {SORTS[sort]} LIMIT ? OFFSET ?", (*args, limit, offset))
    drop = ("decorators", "file_id", "parent_id")
    return {
        "total": total,
        "offset": offset,
        "rows": [{k: v for k, v in repo._symbol(r).items() if k not in drop} for r in rows],
    }


def suggest(repo: Repository, text: str, limit: int = 12) -> list[dict]:
    """Names that start with or contain the text, for a list that updates while somebody types."""
    rows = repo.conn.execute(
        f"{SYMBOL_SQL} WHERE s.kind != 'module' AND s.qualname LIKE ? ESCAPE '\\' ORDER BY s.name != ? COLLATE NOCASE, "
        "s.name NOT LIKE ? ESCAPE '\\', f.is_test, s.kind = 'variable', LENGTH(s.qualname), f.path LIMIT ?",
        (_like(text), text, _like(text)[1:], limit),
    )
    keep = ("id", "kind", "name", "qualname", "path", "start_line", "end_line", "name_line", "is_test")
    return [{k: s[k] for k in keep} for r in rows if (s := repo._symbol(r))]


def links(repo: Repository, path: str) -> dict:
    """What the names in one file lead to, line by line, and from how many places each definition in it is used."""
    out = []
    targets: dict[int, dict] = {}
    rows = repo.conn.execute(
        "SELECT e.dst, e.kind, e.confidence, e.lines, e.candidates FROM edges e JOIN symbols s ON s.id = e.src "
        "JOIN files f ON f.id = s.file_id WHERE f.path = ? AND e.kind != 'overrides' ORDER BY e.confidence DESC",
        (path,),
    ).fetchall()
    symbols = repo.symbols(list({r["dst"] for r in rows}))
    for r in rows:
        targets[r["dst"]] = brief(symbols[r["dst"]])
        level = CONFIDENCE_NAMES[r["confidence"]]
        out += [[line, r["dst"], level, r["kind"], r["candidates"]] for line in json.loads(r["lines"])]
    used = repo.conn.execute(
        "SELECT d.id, COUNT(DISTINCT e.src) FROM symbols d JOIN files f ON f.id = d.file_id JOIN edges e ON e.dst = d.id "
        "WHERE f.path = ? AND e.kind != 'imports' AND e.confidence >= 1 GROUP BY d.id",
        (path,),
    )
    return {"links": sorted(out), "targets": list(targets.values()), "used": {i: n for i, n in used}}


def _origin(module: str, lang: str) -> str:
    if lang == "python":
        return "standard" if module.split(".")[0] in sys.stdlib_module_names else "package"
    if lang == "go":
        return "package" if "." in module.split("/")[0] else "standard"
    if lang == "java":
        return "standard" if module.startswith(("java.", "javax.")) else "package"
    if module.startswith((".", "/", "@/", "~/")):
        return "unresolved"  # a path inside the repository that leads to no indexed file
    return "standard" if module.startswith("node:") or module.split("/")[0] in _NODE else "package"


def outside(repo: Repository) -> list[dict]:
    """Packages that are imported but not part of the repository, with the files that import them."""
    found: dict[tuple[str, str], dict] = {}
    for module, count, path, lang, is_test in repo.conn.execute(
        "SELECT e.module, e.count, f.path, f.lang, f.is_test FROM externals e JOIN files f ON f.id = e.file_id ORDER BY f.path"
    ):
        origin = _origin(module, lang)
        # A stub such as _typeshed.wsgi belongs to its first part, whatever the depth.
        name = module if origin == "unresolved" else module.split(".")[0] if lang == "python" else _package(module)
        entry = found.setdefault(
            (origin, name), {"name": name, "origin": origin, "imports": 0, "modules": {}, "files": {}}
        )
        entry["imports"] += count
        entry["modules"][module] = entry["modules"].get(module, 0) + count
        file = entry["files"].setdefault(path, {"path": path, "is_test": bool(is_test), "imports": 0})
        file["imports"] += count
    return [
        {
            **e,
            "modules": [
                {"name": m, "imports": n} for m, n in sorted(e["modules"].items(), key=lambda x: (-x[1], x[0]))
            ],
            "files": list(e["files"].values()),
        }
        for e in sorted(found.values(), key=lambda e: (-len(e["files"]), e["name"]))
    ]


def history(repo: Repository, path: str | None = None) -> dict:
    """Recent commits, and how often each file changed in them. ``recorded`` is false for an index without history."""
    known = repo.conn.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='commits'").fetchone()
    if not known:
        return {"recorded": False, "commits": [], "files": []}
    where = "WHERE id IN (SELECT commit_id FROM commit_files WHERE path = ?)" if path else ""
    commits = [
        dict(r)
        for r in repo.conn.execute(
            f"SELECT id, sha, at, author, subject, more FROM commits {where} ORDER BY id", (path,) if path else ()
        )
    ]
    changed: dict[int, list] = defaultdict(list)
    for commit, change, name in repo.conn.execute("SELECT commit_id, change, path FROM commit_files ORDER BY path"):
        changed[commit].append({"path": name, "change": change})
    for c in commits:
        c["files"] = changed[c.pop("id")]
    files = [
        dict(r)
        for r in repo.conn.execute(
            "SELECT f.path, f.lines, f.is_test, COUNT(*) AS commits, MAX(c.at) AS last, "
            "(SELECT COUNT(DISTINCT s.file_id) FROM edges e JOIN symbols d ON d.id = e.dst JOIN symbols s ON s.id = e.src "
            " WHERE d.file_id = f.id AND s.file_id != f.id AND e.confidence >= 1) AS used_by "
            "FROM commit_files x JOIN commits c ON c.id = x.commit_id JOIN files f ON f.path = x.path "
            "GROUP BY f.id ORDER BY commits DESC, used_by DESC, f.path"
        )
    ]
    return {"recorded": True, "commits": commits, "files": files}
