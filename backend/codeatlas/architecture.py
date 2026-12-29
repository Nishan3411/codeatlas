"""Component-level view of a repository, derived from resolved references."""

from __future__ import annotations

import re
from collections import Counter, defaultdict

from .repository import Repository


def _components(paths: list[str], prefix: str, target: int) -> dict[str, str]:
    """Group files into at most ``target`` folders by splitting the largest first.

    A fixed directory depth gives either one box or two hundred. Splitting the
    biggest component until there are enough boxes adapts to the layout.
    """
    groups: dict[str, list[str]] = {prefix: paths}
    final: set[str] = set()
    while len(groups) < target:
        candidates = [g for g in groups if g not in final and len(groups[g]) > 1]
        if not candidates:
            break
        biggest = max(candidates, key=lambda g: (len(groups[g]), g))
        cut = len(biggest) + 1 if biggest else 0
        parts: dict[str, list[str]] = defaultdict(list)
        for p in groups[biggest]:
            head, _, rest = p[cut:].partition("/")
            key = f"{biggest}/{head}".lstrip("/") if rest else biggest
            parts[key].append(p)
        if set(parts) == {biggest} or (len(groups) - 1 + len(parts) > target and len(groups) >= 4):
            final.add(biggest)
            continue
        del groups[biggest]
        if biggest in parts:  # files directly in the folder stay as their own box
            final.add(biggest)
        groups.update(parts)
    return {p: g for g, members in groups.items() for p in members}


def build(repo: Repository, prefix: str = "", *, tests: bool = False, max_nodes: int = 16) -> dict:
    """Components under ``prefix`` and the references between them.

    With few enough files the nodes are the files themselves.
    """
    prefix = prefix.strip("/")
    files = [f for f in repo.files() if tests or not f["is_test"]]
    inside = [f for f in files if not prefix or f["path"].startswith(prefix + "/")]
    by_id = {f["id"]: f for f in inside}
    if len(inside) <= max_nodes:
        group = {f["path"]: f["path"] for f in inside}
    else:
        group = _components([f["path"] for f in inside], prefix, max_nodes)
    nodes: dict[str, dict] = {}
    for f in inside:
        key = group[f["path"]]
        n = nodes.setdefault(
            key,
            {
                "id": key or "(root)",
                "files": 0,
                "lines": 0,
                "symbols": 0,
                "langs": Counter(),
                "is_file": key == f["path"],
            },
        )
        n["files"] += 1
        n["lines"] += f["lines"]
        n["symbols"] += f["symbols"]
        n["langs"][f["lang"]] += f["lines"]
    weights: Counter = Counter()
    outside_in = outside_out = 0
    for src, dst, count in repo.graph.file_edges(min_confidence=1):
        a, b = by_id.get(src), by_id.get(dst)
        if a and b:
            ga, gb = group[a["path"]], group[b["path"]]
            if ga != gb:
                weights[(ga, gb)] += count
        elif b:
            outside_in += count
        elif a:
            outside_out += count
    cyclic = _cyclic_edges(set(nodes), set(weights))
    back = _back_edges({e: weights[e] for e in cyclic})
    return {
        "prefix": prefix,
        "nodes": [
            {**n, "langs": dict(n["langs"].most_common()), "label": _label(k, prefix)}
            for k, n in sorted(nodes.items(), key=lambda kv: -kv[1]["lines"])
        ],
        "edges": [
            {
                "src": a or "(root)",
                "dst": b or "(root)",
                "weight": w,
                "cyclic": (a, b) in cyclic,
                "back": (a, b) in back,
            }
            for (a, b), w in weights.most_common()
        ],
        "outside": {"incoming": outside_in, "outgoing": outside_out},
    }


def _label(key: str, prefix: str) -> str:
    if key == prefix:
        return "(files here)" if prefix else "(root)"
    return key[len(prefix) + 1 :] if prefix else key


def _cyclic_edges(nodes: set[str], edges: set[tuple[str, str]]) -> set[tuple[str, str]]:
    """Edges inside a strongly connected component (Tarjan, iterative)."""
    out = defaultdict(list)
    for a, b in edges:
        out[a].append(b)
    index: dict[str, int] = {}
    low: dict[str, int] = {}
    component: dict[str, int] = {}
    stack: list[str] = []
    on_stack: set[str] = set()
    for root in sorted(nodes):
        if root in index:
            continue
        work = [(root, iter(out[root]))]
        index[root] = low[root] = len(index)
        stack.append(root)
        on_stack.add(root)
        while work:
            node, it = work[-1]
            for nxt in it:
                if nxt not in index:
                    index[nxt] = low[nxt] = len(index)
                    stack.append(nxt)
                    on_stack.add(nxt)
                    work.append((nxt, iter(out[nxt])))
                    break
                if nxt in on_stack:
                    low[node] = min(low[node], index[nxt])
            else:
                work.pop()
                if work:
                    low[work[-1][0]] = min(low[work[-1][0]], low[node])
                if low[node] == index[node]:
                    while True:
                        member = stack.pop()
                        on_stack.discard(member)
                        component[member] = index[node]
                        if member == node:
                            break
    return {(a, b) for a, b in edges if component[a] == component[b]}


def _back_edges(weights: dict[tuple[str, str], int]) -> set[tuple[str, str]]:
    """The light edges that close the cycles.

    In a large cycle nearly every edge is cyclic, which helps nobody. Ordering
    the components so that little weight points backwards (the greedy heuristic
    of Eades, Lin and Smyth for the minimum feedback arc set) singles out the
    references that would have to go to make the graph acyclic.
    """
    left = {n for e in weights for n in e}
    head: list[str] = []
    tail: list[str] = []
    while left:
        out, into = Counter(), Counter()
        for (a, b), w in weights.items():
            if a in left and b in left:
                out[a] += w
                into[b] += w
        sinks = sorted(n for n in left if not out[n])
        sources = sorted(n for n in left if not into[n] and out[n])
        if sinks:
            tail += sinks
            left -= set(sinks)
        elif sources:
            head += sources
            left -= set(sources)
        else:
            best = max(sorted(left), key=lambda n: out[n] - into[n])
            head.append(best)
            left.remove(best)
    position = {n: i for i, n in enumerate(head + tail[::-1])}
    return {(a, b) for a, b in weights if position[a] > position[b]}


def to_mermaid(graph: dict, max_edges: int = 60) -> str:
    ids = {n["id"]: f"n{i}" for i, n in enumerate(graph["nodes"])}
    safe = lambda s: re.sub(r"[^\w ./()@-]", "_", s)  # noqa: E731  labels come from the repository
    out = ["flowchart LR"]
    out += [
        f'    {ids[n["id"]]}["{safe(n["label"])}<br/>{n["files"]} file{"s" * (n["files"] != 1)}"]'
        for n in graph["nodes"]
    ]
    for e in graph["edges"][:max_edges]:
        arrow = "-.->" if e["back"] else "-->"
        out.append(f"    {ids[e['src']]} {arrow}|{e['weight']}| {ids[e['dst']]}")
    return "\n".join(out) + "\n"


def neighbourhood(
    repo: Repository, symbol_id: int, *, depth: int = 1, min_confidence: int = 1, max_nodes: int = 60
) -> dict:
    """Call graph around one symbol, for drawing."""
    from .store.graph import CONFIDENCE_NAMES

    kinds = ["calls", "instantiates", "inherits", "implements", "overrides", "decorates", "uses"]
    level = {symbol_id: 0}
    edges = {}
    truncated = False
    for direction in ("incoming", "outgoing"):
        frontier = [symbol_id]
        for step in range(1, depth + 1):
            fetch = repo.graph.incoming if direction == "incoming" else repo.graph.outgoing
            following = []
            for e in sorted(
                fetch(frontier, kinds, min_confidence), key=lambda e: (-e.confidence, e.kind != "calls", e.src, e.dst)
            ):
                other = e.src if direction == "incoming" else e.dst
                if other not in level:
                    if len(level) >= max_nodes:
                        truncated = True
                        continue
                    level[other] = -step if direction == "incoming" else step
                    following.append(other)
                edges[(e.src, e.dst, e.kind)] = e
            frontier = following
    symbols = repo.symbols(list(level))
    return {
        "center": symbol_id,
        "nodes": [
            {
                "id": i,
                "label": s["qualname"],
                "kind": s["kind"],
                "path": s["path"],
                "line": s["name_line"],
                "level": level[i],
                "is_test": s["is_test"],
            }
            for i, s in symbols.items()
        ],
        "edges": [
            {
                "src": e.src,
                "dst": e.dst,
                "kind": e.kind,
                "confidence": CONFIDENCE_NAMES[e.confidence],
                "rule": e.rule,
                "line": e.lines[0] if e.lines else None,
            }
            for e in edges.values()
        ],
        "truncated": truncated,
    }


def file_graph(repo: Repository, path: str, max_nodes: int = 50) -> dict:
    """Files that reference this file, and files it references."""
    files = {f["id"]: f for f in repo.files()}
    center = next((f for f in files.values() if f["path"] == path), None)
    if center is None:
        return {"center": None, "nodes": [], "edges": [], "truncated": False}
    touching = [e for e in repo.graph.file_edges(1) if center["id"] in e[:2]]
    touching.sort(key=lambda e: (files[e[0]]["is_test"], -e[2]))
    keep = touching[:max_nodes]
    level = {center["id"]: 0}
    for src, dst, _ in keep:
        level.setdefault(src if dst == center["id"] else dst, -1 if dst == center["id"] else 1)
    return {
        "center": center["id"],
        "nodes": [
            {
                "id": i,
                "label": files[i]["path"].rsplit("/", 1)[-1],
                "kind": "file",
                "path": files[i]["path"],
                "line": 1,
                "level": lv,
                "is_test": bool(files[i]["is_test"]),
            }
            for i, lv in level.items()
        ],
        "edges": [
            {"src": a, "dst": b, "kind": "references", "confidence": "import", "rule": f"{w} references", "line": None}
            for a, b, w in keep
        ],
        "truncated": len(touching) > len(keep),
    }
