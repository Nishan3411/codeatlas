"""Draw a random sample of call edges from repositories on disk, for judging by reading the source.

    python eval/sample_edges.py --seed 2027 --per-level 12 path/to/redash path/to/gin ... > sample.json

`verdict` is left empty. eval/results/edge_sample.json is such a sample with the verdicts filled in.
"""

from __future__ import annotations

import argparse
import json
import random
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "backend"))

from codeatlas.ingest.scan import scan
from codeatlas.lang import extract
from codeatlas.paths import is_test_path
from codeatlas.resolver import Resolver

parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
parser.add_argument("repos", nargs="+", type=Path)
parser.add_argument("--seed", type=int, default=2027)
parser.add_argument("--per-level", type=int, default=12)
args = parser.parse_args()

rng, out = random.Random(args.seed), []
for root in args.repos:
    found = scan(root, max_files=20000, max_file_kb=1024, max_total_mb=500)
    files = {f.path: extract(f.data, f.path) for f in found.files}
    text = {f.path: f.data.decode("utf-8", "replace").splitlines() for f in found.files}
    edges = Resolver(files, found.configs, is_test_path).run().edges
    for level in ("exact", "import", "name"):
        pool = [e for e in edges if e.confidence == level and e.kind in ("calls", "instantiates")]
        for e in rng.sample(pool, min(args.per_level, len(pool))):
            src, dst = files[e.src[0]].symbols[e.src[1]], files[e.dst[0]].symbols[e.dst[1]]
            line = rng.choice(e.lines)
            out.append(
                {
                    "repo": root.name,
                    "confidence": level,
                    "rule": e.rule,
                    "at": f"{e.src[0]}:{line}",
                    "in": src.qualname,
                    "code": text[e.src[0]][line - 1].strip()[:160],
                    "target": f"{e.dst[0]}:{dst.name_line}",
                    "target_name": dst.qualname,
                    "verdict": "",
                }
            )
json.dump(out, sys.stdout, indent=1)
print()
