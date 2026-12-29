"""Score the resolver's call graph against the hand-labelled fixtures in eval/callgraph.

    python eval/callgraph_eval.py            # table
    python eval/callgraph_eval.py --errors   # also list every wrong and missed edge
    python eval/callgraph_eval.py --json out.json

An edge is one (file, line, target). Precision = correct predicted edges / predicted edges. Recall = labelled targets
found / labelled targets. Where several targets are correct (dynamic dispatch, written `A | B`) finding any one counts.
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT.parent / "backend"))

from codeatlas.ingest.scan import scan  # noqa: E402
from codeatlas.lang import extract  # noqa: E402
from codeatlas.paths import is_test_path  # noqa: E402
from codeatlas.resolver import Resolver  # noqa: E402

LABEL = re.compile(r"(?:#|//) -> (.+?)\s*$")
JAVA_ROOT = "src/main/java/"


def labels(root: Path) -> dict[tuple[str, int], list[set[str]]]:
    """(path, line) -> list of targets; each target is the set of acceptable answers."""
    out = {}
    for path in sorted(root.rglob("*")):
        if path.suffix not in {".py", ".ts", ".tsx", ".js", ".go", ".java"}:
            continue
        rel = path.relative_to(root).as_posix().removeprefix(JAVA_ROOT)
        for number, line in enumerate(path.read_text().splitlines(), 1):
            if m := LABEL.search(line):
                targets = [] if m[1] in ("external", "none") else [set(t.split(" | ")) for t in m[1].split(", ")]
                out[(rel, number)] = targets
    return out


def predictions(root: Path) -> set[tuple[str, int, str, str]]:
    found = scan(root, max_files=1000, max_file_kb=1024, max_total_mb=10)
    files = {f.path: extract(f.data, f.path) for f in found.files}
    result = Resolver(files, found.configs, is_test_path).run()
    out = set()
    for e in result.edges:
        if e.kind not in ("calls", "instantiates"):
            continue
        src, (dst, idx) = e.src[0].removeprefix(JAVA_ROOT), e.dst
        target = f"{dst.removeprefix(JAVA_ROOT)}::{files[dst].symbols[idx].qualname}"
        out |= {(src, line, target, e.confidence) for line in e.lines}
    return out


def score(root: Path) -> dict:
    truth, predicted = labels(root), predictions(root)
    by_line = defaultdict(set)
    levels = {level: [0, 0] for level in ("exact", "import", "name")}
    wrong = []
    for path, line, target, confidence in sorted(predicted):
        by_line[(path, line)].add(target)
        correct = any(target in accepted for accepted in truth.get((path, line), []))
        levels[confidence][0] += correct
        levels[confidence][1] += 1
        if not correct:
            wrong.append(f"{path}:{line} -> {target} [{confidence}]")
    missed = [
        f"{path}:{line} -> {' | '.join(sorted(accepted))}"
        for (path, line), targets in truth.items()
        for accepted in targets
        if not accepted & by_line[(path, line)]
    ]
    total = sum(len(t) for t in truth.values())
    return {"levels": levels, "labelled": total, "found": total - len(missed), "wrong": wrong, "missed": missed}


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--errors", action="store_true")
    parser.add_argument("--json", type=Path)
    args = parser.parse_args()
    results = {d.name: score(d) for d in sorted((ROOT / "callgraph").iterdir()) if d.is_dir()}
    ratio = lambda a, b: f"{a}/{b} ({a / b:.0%})" if b else "-"  # noqa: E731
    print(f"{'language':<12}{'precision':>16}{'recall':>16}   exact / import / name precision")
    everything = {level: [0, 0] for level in ("exact", "import", "name")}
    labelled = found = 0
    for name, r in [*results.items(), ("all", None)]:
        if r is None:
            r = {"levels": everything, "labelled": labelled, "found": found}
        else:
            labelled, found = labelled + r["labelled"], found + r["found"]
            for level, (good, n) in r["levels"].items():
                everything[level][0] += good
                everything[level][1] += n
        good, n = (sum(v[i] for v in r["levels"].values()) for i in (0, 1))
        detail = " / ".join(ratio(*r["levels"][level]) for level in ("exact", "import", "name"))
        print(f"{name:<12}{ratio(good, n):>16}{ratio(r['found'], r['labelled']):>16}   {detail}")
        if args.errors and "wrong" in r:
            print(*(f"    wrong   {w}" for w in r["wrong"]), *(f"    missed  {m}" for m in r["missed"]), sep="\n")
    if args.json:
        args.json.write_text(json.dumps(results, indent=1) + "\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
