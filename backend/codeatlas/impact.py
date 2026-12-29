"""Change impact: what may break if these symbols change?

A dependent is only as certain as the weakest reference on the path to it, so
each one is reported with the best achievable bottleneck confidence. Running
one breadth-first search per confidence level, strongest first, computes that
directly: a node first reached while only edges of level L or better are
allowed has bottleneck L, and its BFS depth is the shortest path at that level.
"""

from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass

from .repository import Repository, brief
from .store.graph import CONFIDENCE_NAMES, GraphEdge

CONTAINERS = {"class", "interface", "object", "enum", "module"}
CONSTRUCTORS = {"__init__", "__new__", "constructor"}


@dataclass(slots=True)
class Reached:
    depth: int
    confidence: int
    via: int
    edge: GraphEdge


def seeds_for(repo: Repository, symbol_id: int) -> list[int]:
    """Changing a class or a file means changing everything inside it."""
    sym = repo.symbol(symbol_id)
    if sym is None:
        return []
    inner = repo.descendants(symbol_id) if sym["kind"] in CONTAINERS or sym["kind"] == "type" else []
    return [symbol_id, *inner]


def analyse(
    repo: Repository, targets: list[int], *, max_depth: int = 5, min_confidence: int = 0, limit: int = 1500
) -> dict:
    targets = list(dict.fromkeys(targets))
    seeds = list(dict.fromkeys(s for t in targets for s in seeds_for(repo, t)))
    incoming = _IncomingEdges(repo)
    reached: dict[int, Reached] = {}
    truncated = False
    for level in range(2, min_confidence - 1, -1):
        depth_of = dict.fromkeys(seeds, 0)
        frontier = list(seeds)
        depth = 0
        while frontier and depth < max_depth:
            depth += 1
            following = []
            for node, edges in incoming.of(frontier):
                for e in edges:
                    if e.confidence < level or e.src in depth_of:
                        continue
                    if len(reached) >= limit and e.src not in reached:
                        truncated = True
                        continue
                    depth_of[e.src] = depth
                    if e.src not in reached:
                        reached[e.src] = Reached(depth, level, node, e)
                    # Module-level code runs on import. Following it further would
                    # drag in every importer, which is what `importers` is for.
                    if not incoming.is_module(e.src):
                        following.append(e.src)
            frontier = following
    return _report(repo, targets, seeds, reached, truncated, max_depth)


class _IncomingEdges:
    """Fetches each node's dependents once, across the three searches."""

    def __init__(self, repo: Repository):
        self.repo = repo
        self.cache: dict[int, list[GraphEdge]] = {}
        self.modules: dict[int, bool] = {}

    def _implied(self, nodes: list[int]) -> list[GraphEdge]:
        """Calls that reach a node without naming it.

        ``Base.run()`` may land in an overriding ``Sub.run``, and ``Repo()``
        runs ``Repo.__init__`` although the reference points at the class.
        """
        out = []
        by_base = defaultdict(list)
        for e in self.repo.graph.outgoing(nodes, ["overrides"]):
            by_base[e.dst].append(e.src)
        for call in self.repo.graph.incoming(list(by_base), ["calls"]):
            for sub in by_base[call.dst]:
                out.append(GraphEdge(call.src, sub, "may-call", 0, "dynamic-dispatch", call.lines, call.candidates))

        by_class = defaultdict(list)
        for sid, sym in self.repo.symbols(nodes).items():
            owner = sym["qualname"].split(".")[-2:-1]
            if sym["kind"] == "method" and (sym["name"] in CONSTRUCTORS or owner == [sym["name"]]):
                by_class[sym["parent_id"]].append(sid)
        for new in self.repo.graph.incoming(list(by_class), ["instantiates"]):
            for init in by_class[new.dst]:
                out.append(GraphEdge(new.src, init, new.kind, new.confidence, "runs-constructor", new.lines, 1))
        return out

    def is_module(self, node: int) -> bool:
        if node not in self.modules:
            sym = self.repo.symbol(node)
            self.modules[node] = sym is None or sym["kind"] == "module"
        return self.modules[node]

    def of(self, nodes: list[int]):
        missing = [n for n in nodes if n not in self.cache]
        for n in missing:
            self.cache[n] = []
        for e in [*self.repo.graph.incoming(missing), *(self._implied(missing) if missing else ())]:
            self.cache[e.dst].append(e)
        unseen = [e.src for n in missing for e in self.cache[n] if e.src not in self.modules]
        for sid, sym in self.repo.symbols(list(set(unseen))).items():
            self.modules[sid] = sym["kind"] == "module"
        for n in nodes:
            yield n, sorted(self.cache[n], key=lambda e: (-e.confidence, e.src))


def _report(repo: Repository, targets, seeds, reached: dict[int, Reached], truncated: bool, max_depth: int) -> dict:
    symbols = repo.symbols(list({*targets, *seeds, *reached, *(r.via for r in reached.values())}))
    dependents = []
    files: dict[str, dict] = {}
    for sid, r in sorted(reached.items(), key=lambda kv: (kv[1].depth, -kv[1].confidence, kv[0])):
        sym, via = symbols[sid], symbols[r.via]
        line = r.edge.lines[0] if r.edge.lines else sym["name_line"]
        dependents.append(
            {
                "symbol": brief(sym),
                "depth": r.depth,
                "confidence": CONFIDENCE_NAMES[r.confidence],
                "relation": r.edge.kind,
                "rule": r.edge.rule,
                "via": brief(via),
                "evidence": {"path": sym["path"], "line": line, "lines": list(r.edge.lines)},
            }
        )
        f = files.get(sym["path"])
        if f is None:
            f = files[sym["path"]] = {
                "path": sym["path"],
                "is_test": sym["is_test"],
                "depth": r.depth,
                "confidence": r.confidence,
                "symbols": 0,
                "line": line,
                "via": via["qualname"],
                "relation": r.edge.kind,
            }
        elif (r.confidence, -r.depth, r.edge.kind != "imports") > (
            f["confidence"],
            -f["depth"],
            f["relation"] != "imports",
        ):
            # On a tie, "calls login" says more than "imports login".
            f.update(depth=r.depth, confidence=r.confidence, line=line, via=via["qualname"], relation=r.edge.kind)
        f["symbols"] += 1
    own = {symbols[t]["path"] for t in targets if t in symbols}
    affected = sorted(
        (f for p, f in files.items() if p not in own),
        key=lambda f: (-f["confidence"], f["depth"], -f["symbols"], f["path"]),
    )
    for f in affected:
        f["confidence"] = CONFIDENCE_NAMES[f["confidence"]]
    importers = transitive_importers(repo, sorted(own))
    levels = defaultdict(int)
    for d in dependents:
        levels[d["confidence"]] += 1
    return {
        "targets": [brief(symbols[t]) for t in targets if t in symbols],
        "summary": {
            "dependents": len(dependents),
            "files": sum(not f["is_test"] for f in affected),
            "test_files": sum(f["is_test"] for f in affected),
            "importing_files": len(importers),
            "by_confidence": {k: levels[k] for k in ("exact", "import", "name")},
            "max_depth": max_depth,
            "truncated": truncated,
        },
        "dependents": dependents,
        "files": [f for f in affected if not f["is_test"]],
        "tests": [f for f in affected if f["is_test"]],
        "importers": importers[:400],
    }


def transitive_importers(repo: Repository, paths: list[str], max_depth: int = 4) -> list[dict]:
    """Files that load these files on import, directly or through others.

    An upper bound: importing a module does not mean using what changed in it.
    """
    if not paths:
        return []
    names = {r["id"]: r["path"] for r in repo.conn.execute("SELECT id, path FROM files")}
    ids = {p: i for i, p in names.items()}
    seen = {ids[p]: 0 for p in paths if p in ids}
    frontier, out = list(seen), []
    for depth in range(1, max_depth + 1):
        if not frontier:
            break
        rows: set[int] = set()
        for i in range(0, len(frontier), 500):
            part = frontier[i : i + 500]
            rows |= {
                r[0]
                for r in repo.conn.execute(
                    "SELECT DISTINCT s.file_id FROM edges e JOIN symbols s ON s.id = e.src JOIN symbols d ON d.id = e.dst "
                    f"WHERE e.kind = 'imports' AND d.file_id IN ({','.join('?' * len(part))})",
                    part,
                )
            }
        frontier = sorted(rows - seen.keys())
        for f in frontier:
            seen[f] = depth
            out.append({"path": names[f], "depth": depth})
    return out
