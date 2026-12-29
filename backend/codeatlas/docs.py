"""Documentation generated from the index: Markdown with source links.

It only restates what the code says (signatures, the authors' own docstrings,
resolved relationships). Nothing is invented for an undocumented function; it
is listed as undocumented instead.
"""

from __future__ import annotations

import re
from collections import Counter, defaultdict

from . import architecture
from .repository import Repository

_ROUTE = re.compile(
    r"\.(route|get|post|put|delete|patch|websocket)\(\s*[rf]?[\"']([^\"']*)[\"'](?:.*?methods\s*=\s*[\[(]([^\])]*))?",
    re.S,
)
_JAVA_ROUTE = re.compile(r"^(Get|Post|Put|Delete|Patch|Request)Mapping\b(?:.*?\"([^\"]*)\")?", re.S)


def first_sentence(doc: str, limit: int = 200) -> str:
    paragraph = re.split(r"\n\s*\n", doc.strip(), maxsplit=1)[0]
    text = re.sub(r"\s+", " ", paragraph).strip()
    m = re.match(r"(.{10,}?[.!?])(\s|$)", text)
    text = m.group(1) if m else text
    return text if len(text) <= limit else text[: limit - 3].rstrip() + "..."


def escape(text: str) -> str:
    """Repository text must not be able to add markup, links or HTML to the page."""
    text = text.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
    return re.sub(r"([\\`*_\[\]|#!])", r"\\\1", text)


def code(text: str) -> str:
    text = text.replace("\n", " ")
    fence = "`" * (max((len(m) for m in re.findall(r"`+", text)), default=0) + 1)
    pad = " " if text.startswith("`") or text.endswith("`") else ""
    return f"{fence}{pad}{text}{pad}{fence}"


def cell(text: str) -> str:
    return code(text).replace("|", "\\|")


def routes(repo: Repository) -> list[dict]:
    out = []
    rows = repo.conn.execute(
        "SELECT s.id, s.qualname, s.decorators, s.name_line, f.path FROM symbols s JOIN files f ON f.id = s.file_id "
        "WHERE s.decorators != '[]' AND f.is_test = 0 ORDER BY f.path, s.start_line"
    )
    import json

    for r in rows:
        for d in json.loads(r["decorators"]):
            m, j = (
                _ROUTE.search("." + d if not d.startswith(".") and "." not in d.split("(")[0] else d),
                _JAVA_ROUTE.match(d),
            )
            if m:
                methods = re.findall(r"[A-Z]+", m.group(3) or "") or (
                    ["GET"] if m.group(1) == "route" else [m.group(1).upper()]
                )
                out.append(
                    {
                        "methods": methods,
                        "path": m.group(2),
                        "handler": r["qualname"],
                        "file": r["path"],
                        "line": r["name_line"],
                    }
                )
            elif j:
                verb = j.group(1).upper()
                out.append(
                    {
                        "methods": ["ANY" if verb == "REQUEST" else verb],
                        "path": j.group(2) or "/",
                        "handler": r["qualname"],
                        "file": r["path"],
                        "line": r["name_line"],
                    }
                )
    return out


def coverage(repo: Repository) -> dict:
    row = repo.conn.execute(
        "SELECT COUNT(*), COALESCE(SUM(s.doc != ''), 0) FROM symbols s JOIN files f ON f.id = s.file_id "
        "WHERE s.exported = 1 AND f.is_test = 0 AND s.kind IN ('class','interface','function','method')"
    ).fetchone()
    return {"public_symbols": row[0], "documented": row[1], "share": round(row[1] / row[0], 3) if row[0] else None}


def overview(repo: Repository, name: str) -> str:
    stats = repo.meta("stats") or {}
    graph = architecture.build(repo)
    cov = coverage(repo)
    out = [f"# {escape(name)}", ""]
    langs = ", ".join(f"{x['lang']} ({x['lines']:,} lines)" for x in stats.get("languages", []))
    out += [f"{stats.get('files', 0):,} source files, {stats.get('lines', 0):,} lines: {langs}.", ""]
    if cov["share"] is not None:
        out += [
            f"{cov['documented']:,} of {cov['public_symbols']:,} public functions and classes have a doc comment ({cov['share']:.0%}).",
            "",
        ]
    out += ["## Components", "", "```mermaid", architecture.to_mermaid(graph).rstrip(), "```", ""]
    out += ["| Component | Files | Lines | Depends on |", "|---|---:|---:|---|"]
    deps = defaultdict(list)
    for e in graph["edges"]:
        deps[e["src"]].append(e["dst"])
    for n in graph["nodes"]:
        targets = ", ".join(cell(d) for d in deps[n["id"]][:5]) or "nothing inside the repository"
        out.append(f"| {cell(n['id'])} | {n['files']} | {n['lines']:,} | {targets} |")
    out += [
        "",
        "## Most used symbols",
        "",
        "Ranked by the number of distinct places in non-test code that reference them.",
        "",
    ]
    out += ["| Symbol | Defined at | References |", "|---|---|---:|"]
    rows = repo.conn.execute(
        "SELECT d.qualname, f.path, d.name_line, COUNT(DISTINCT e.src) AS n FROM edges e JOIN symbols d ON d.id = e.dst JOIN files f ON f.id = d.file_id "
        "JOIN symbols s ON s.id = e.src JOIN files g ON g.id = s.file_id WHERE e.confidence >= 1 AND e.kind != 'imports' AND d.kind != 'module' "
        "AND f.is_test = 0 AND g.is_test = 0 GROUP BY d.id ORDER BY n DESC, f.path LIMIT 20"
    )
    out += [f"| {cell(r[0])} | {cell(f'{r[1]}:{r[2]}')} | {r[3]} |" for r in rows]
    found = routes(repo)
    if found:
        out += [
            "",
            "## HTTP routes",
            "",
            "Found from route decorators; routes registered by other means are not listed.",
            "",
        ]
        out += ["| Method | Path | Handler | Source |", "|---|---|---|---|"]
        out += [
            f"| {', '.join(r['methods'])} | {cell(r['path'] or '/')} | {cell(r['handler'])} | {cell(str(r['file']) + ':' + str(r['line']))} |"
            for r in found[:200]
        ]
    ext = Counter()
    for r in repo.conn.execute(
        "SELECT module, SUM(count) FROM externals e JOIN files f ON f.id = e.file_id WHERE f.is_test = 0 GROUP BY module"
    ):
        ext[_package(r[0])] += r[1]
    if ext:
        out += ["", "## External packages", "", ", ".join(f"{code(m)} ({n})" for m, n in ext.most_common(40)), ""]
    return "\n".join(out) + "\n"


def _package(module: str) -> str:
    if module.startswith("@"):
        return "/".join(module.split("/")[:2])
    if "/" in module and "." in module.split("/")[0]:  # github.com/owner/name
        return "/".join(module.split("/")[:3])
    return (
        module.split("/")[0].split(".")[0]
        if "/" in module or module.count(".") < 2
        else ".".join(module.split(".")[:3])
    )


def file_page(repo: Repository, path: str) -> str | None:
    info = repo.file(path)
    if info is None:
        return None
    symbols = repo.file_symbols(path)
    module, rest = symbols[0], symbols[1:]
    callers: dict[int, set[str]] = defaultdict(set)
    incoming = repo.graph.incoming([s["id"] for s in symbols], min_confidence=1)
    sources = repo.symbols(list({e.src for e in incoming}))
    for e in incoming:
        if e.kind != "imports" and sources[e.src]["path"] != path:
            callers[e.dst].add(f"{sources[e.src]['path']}:{e.lines[0]}")
    importers = sorted({sources[e.src]["path"] for e in incoming if e.kind == "imports"} - {path})
    out = [f"# {code(path)}", "", f"{info['lang']}, {info['lines']} lines.", ""]
    if module["doc"]:
        out += [escape(module["doc"]), ""]
    if importers:
        shown = ", ".join(code(p) for p in importers[:12])
        out += [
            f"Imported by {len(importers)} file{'s' * (len(importers) != 1)}: {shown}{' and others' if len(importers) > 12 else ''}.",
            "",
        ]
    undocumented = []
    for s in rest:
        if s["kind"] == "variable" or (s["kind"] == "type" and not s["exported"]):
            continue
        level = "##" if s["parent_id"] == module["id"] else "###"
        out += [
            f"{level} {code(s['qualname'])}",
            "",
            f"{s['kind'].capitalize()}, {code(f'{path}:{s["name_line"]}')}",
            "",
        ]
        if s["signature"]:
            fence = "~~~~" if "~~~" not in s["signature"] else "~~~~~~"
            out += [f"{fence}{info['lang'] if info['lang'] != 'tsx' else 'typescript'}", s["signature"], fence, ""]
        if s["doc"]:
            out += [escape(s["doc"]), ""]
        elif s["exported"]:
            undocumented.append(s)
        used = sorted(callers.get(s["id"], ()))
        if used:
            more = f" and {len(used) - 6} more" if len(used) > 6 else ""
            out += [f"Used at {', '.join(code(u) for u in used[:6])}{more}.", ""]
    if undocumented:
        out += ["## Without a doc comment", "", ", ".join(code(s["qualname"]) for s in undocumented), ""]
    return "\n".join(out) + "\n"
