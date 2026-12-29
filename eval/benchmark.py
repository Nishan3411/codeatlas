"""Index time, peak memory and query latency on one repository.

    python eval/benchmark.py path/to/redash --embedder static --out eval/results/benchmark_redash.json

Indexing runs as `python -m codeatlas index` in a child process with an empty data directory, so the peak memory is that
of a real run from cold. "unchanged" indexes the same folder again; "one file" does so after one source file was edited
in a temporary copy. Latency is measured in this process on the finished index, without HTTP.
"""

from __future__ import annotations

import argparse
import json
import os
import platform
import random
import shutil
import statistics
import subprocess
import sys
import tempfile
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))

from codeatlas import architecture, docs, impact
from codeatlas.ask.answer import answer
from codeatlas.repository import Repository
from codeatlas.search.engine import SearchEngine

QUESTION = "Where is user authentication implemented, and which files will be affected if I change it?"


def index(folder: Path, env: dict) -> dict:
    started = time.perf_counter()
    proc = subprocess.Popen(
        [sys.executable, "-m", "codeatlas", "index", str(folder)],
        env=env,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    _, status, usage = os.wait4(proc.pid, 0)
    if status:
        raise SystemExit("indexing failed")
    peak = usage.ru_maxrss / (1 if platform.system() == "Darwin" else 1 / 1024) / 1e6
    return {
        "seconds": round(time.perf_counter() - started, 2),
        "cpu_seconds": round(usage.ru_utime + usage.ru_stime, 2),
        "peak_mb": round(peak),
    }


def latency(calls) -> dict:
    times = []
    for call in calls:
        t = time.perf_counter()
        call()
        times.append((time.perf_counter() - t) * 1000)
    times.sort()
    at = lambda q: round(times[int(q * (len(times) - 1))], 1)  # noqa: E731
    return {"n": len(times), "p50_ms": round(statistics.median(times), 1), "p95_ms": at(0.95), "max_ms": at(1)}


def main() -> None:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("repo", type=Path)
    p.add_argument("--embedder", default="static")
    p.add_argument("--models", type=Path, default=ROOT / "data" / "models")
    p.add_argument("--queries", type=Path, default=ROOT / "eval/queries_test_redash.json")
    p.add_argument("--out", type=Path)
    a = p.parse_args()
    result: dict = {
        "machine": f"{platform.system()} {platform.machine()}, {os.cpu_count()} cores",
        "load_average_before": [round(x, 1) for x in os.getloadavg()],
        "embedder": a.embedder,
    }
    with tempfile.TemporaryDirectory(prefix="codeatlas-bench-") as tmp:
        folder = Path(tmp) / a.repo.name
        shutil.copytree(a.repo, folder, symlinks=True, ignore=shutil.ignore_patterns(".git"))
        env = {
            **os.environ,
            "CODEATLAS_DATA_DIR": f"{tmp}/data",
            "CODEATLAS_MODELS_DIR": str(a.models),
            "CODEATLAS_EMBEDDER": a.embedder,
        }
        result["index_cold"] = index(folder, env)
        result["index_unchanged"] = index(folder, env)
        edited = max((f for f in folder.rglob("*.py") if f.stat().st_size < 20_000), key=lambda f: f.stat().st_size)
        with open(edited, "a") as f:
            f.write("\n\ndef added_by_the_benchmark():\n    return 1\n")
        result["index_one_file_changed"] = index(folder, env)

        (db,) = Path(tmp, "data", "repos").glob("*.db")
        result["database_mb"] = round(db.stat().st_size / 1e6, 1)
        repo, engine = Repository(db), SearchEngine(a.embedder, a.models)
        stats = repo.meta("stats")
        result |= {k: stats[k] for k in ("files", "lines", "symbols", "vectors")}
        result["edges"], result["phases"] = stats["graph"]["edges"], stats["timings"]
        queries = [q["query"] for q in json.loads(a.queries.read_text())["queries"]]
        engine.search(repo, "r", "warm up")
        for mode in ("lexical", "semantic", "hybrid"):
            result[f"search_{mode}"] = latency(
                [lambda q=q, m=mode: engine.search(repo, "r", q, mode=m) for q in queries]
            )
        ids = [r[0] for r in repo.conn.execute("SELECT id FROM symbols WHERE kind != 'variable'")]
        sample = random.Random(1).sample(ids, min(200, len(ids)))
        result["impact"] = latency([lambda i=i: impact.analyse(repo, [i]) for i in sample])
        result["ask"] = latency([lambda q=q: answer(repo, engine, "r", q) for q in [QUESTION] * 5 + queries])
        result["architecture"] = latency([lambda: architecture.build(repo)] * 10)
        result["docs_overview"] = latency([lambda: docs.overview(repo, "x")] * 10)
        repo.close()
    result["load_average_after"] = [round(x, 1) for x in os.getloadavg()]
    print(json.dumps(result, indent=1))
    if a.out:
        a.out.parent.mkdir(parents=True, exist_ok=True)
        a.out.write_text(json.dumps(result, indent=1) + "\n")


if __name__ == "__main__":
    main()
