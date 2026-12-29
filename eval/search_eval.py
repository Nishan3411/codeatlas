"""Recall@k and MRR for lexical, semantic and hybrid search on a labelled set.

python eval/search_eval.py --db index.db --queries eval/queries_test_redash.json --embedder static
"""

from __future__ import annotations

import argparse
import json
import statistics
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))

from codeatlas.repository import Repository  # noqa: E402
from codeatlas.search.engine import SearchEngine  # noqa: E402


def evaluate(db: Path, queries: list[dict], embedder: str, models: Path, verbose: bool = False) -> dict:
    engine = SearchEngine(embedder, models)
    repo = Repository(db)
    paths = {
        (r[0], r[1]): r[2]
        for r in repo.conn.execute("SELECT f.path, s.qualname, s.id FROM symbols s JOIN files f ON f.id=s.file_id")
    }
    out: dict[str, dict] = {}
    engine.search(repo, "warm", "warm up")
    for mode in ("lexical", "semantic", "hybrid"):
        rows, times = [], []
        for q in queries:
            keys = [tuple(r.split("::")) for r in q["relevant"]]
            missing = [k for k in keys if k not in paths]
            if missing:
                raise SystemExit(f"label not in index: {missing}")
            relevant = {paths[k] for k in keys}
            files = {k[0] for k in keys}
            t = time.perf_counter()
            hits = [h.symbol_id for h in engine.search(repo, "warm", q["query"], mode=mode, limit=50)]
            times.append((time.perf_counter() - t) * 1000)
            syms = repo.symbols(hits)
            ranked_files = list(dict.fromkeys(syms[h]["path"] for h in hits))
            first = next((i for i, h in enumerate(hits, 1) if h in relevant), None)
            first_file = next((i for i, f in enumerate(ranked_files, 1) if f in files), None)
            rows.append(
                {
                    "query": q["query"],
                    "rank": first,
                    "hit@1": first == 1,
                    "hit@5": first is not None and first <= 5,
                    "recall@5": len(relevant & set(hits[:5])) / len(relevant),
                    "recall@10": len(relevant & set(hits[:10])) / len(relevant),
                    "rr": 1 / first if first and first <= 10 else 0.0,
                    "file_rr": 1 / first_file if first_file and first_file <= 10 else 0.0,
                }
            )
        keys = ("hit@1", "hit@5", "recall@5", "recall@10", "rr", "file_rr")
        out[mode] = {k: round(statistics.mean(r[k] for r in rows), 3) for k in keys}
        out[mode]["p50_ms"] = round(statistics.median(times), 1)
        out[mode]["p95_ms"] = round(sorted(times)[int(0.95 * (len(times) - 1))], 1)
        out[mode]["ranks"] = {r["query"]: r["rank"] for r in rows}
    repo.close()
    return out


def main() -> None:
    p = argparse.ArgumentParser()
    p.add_argument("--db", type=Path, required=True)
    p.add_argument("--queries", type=Path, required=True)
    p.add_argument("--embedder", default="static")
    p.add_argument("--models", type=Path, default=ROOT / "data" / "models")
    p.add_argument("--out", type=Path)
    p.add_argument("--ranks", action="store_true")
    a = p.parse_args()
    spec = json.loads(a.queries.read_text())
    result = evaluate(a.db, spec["queries"], a.embedder, a.models)
    print(f"{len(spec['queries'])} queries, {spec['split']}")
    print(
        f"{'mode':10}{'hit@1':>8}{'hit@5':>8}{'R@5':>8}{'R@10':>8}{'MRR@10':>8}{'fileMRR':>9}{'p50 ms':>8}{'p95 ms':>8}"
    )
    for mode, m in result.items():
        print(
            f"{mode:10}{m['hit@1']:8.3f}{m['hit@5']:8.3f}{m['recall@5']:8.3f}{m['recall@10']:8.3f}{m['rr']:8.3f}{m['file_rr']:9.3f}{m['p50_ms']:8.1f}{m['p95_ms']:8.1f}"
        )
    if a.ranks:
        for q in result["hybrid"]["ranks"]:
            print(f"  {str([result[m]['ranks'][q] for m in result]):22} {q}")
    if a.out:
        a.out.parent.mkdir(parents=True, exist_ok=True)
        a.out.write_text(
            json.dumps({"queries": len(spec["queries"]), "embedder": a.embedder, "modes": result}, indent=1)
        )


if __name__ == "__main__":
    main()
