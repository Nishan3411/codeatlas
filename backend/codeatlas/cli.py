"""Command line: serve, index, search, ask, impact, docs, models."""

from __future__ import annotations

import argparse
import dataclasses
import logging
import os
import signal
import sys
import threading

from .config import Settings


def _parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(prog="codeatlas", description="Index a repository, then search, map and question it.")
    sub = p.add_subparsers(dest="command", required=True)
    serve = sub.add_parser("serve", help="run the API and the web interface")
    serve.add_argument("--host")
    serve.add_argument("--port", type=int)
    serve.add_argument(
        "--allow-root",
        action="append",
        default=[],
        metavar="DIR",
        help="folder that may be indexed over the API (repeatable)",
    )
    index = sub.add_parser("index", help="index a git URL or a local folder")
    index.add_argument("source")
    index.add_argument("--ref", help="branch or tag, for a git URL")
    sub.add_parser("list", help="show indexed repositories")
    for name, help_text, arg in (
        ("search", "search the code", "query"),
        ("ask", "ask a question", "question"),
        ("impact", "what depends on a symbol or file", "target"),
    ):
        c = sub.add_parser(name, help=help_text)
        c.add_argument("repo", help="repository id or name")
        c.add_argument(arg)
        if name == "search":
            c.add_argument("--mode", choices=("hybrid", "lexical", "semantic"), default="hybrid")
    d = sub.add_parser("docs", help="print generated documentation")
    d.add_argument("repo")
    d.add_argument("path", nargs="?")
    m = sub.add_parser("models", help="download embedding model weights")
    m.add_argument("action", choices=("pull",))
    m.add_argument("kind", nargs="?", choices=("static", "onnx"), default="static")
    job = sub.add_parser("run-job")  # internal: the worker process
    job.add_argument("job_id")
    return p


def main(argv: list[str] | None = None) -> int:
    args = _parser().parse_args(argv)
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
    settings = Settings()
    if args.command == "serve":
        return _serve(args, settings)
    if args.command == "models":
        from .search.embed import download_model

        download_model(args.kind, settings.models_dir)
        return 0
    stop = threading.Event()
    if args.command == "run-job":
        signal.signal(signal.SIGTERM, lambda *_: stop.set())
    # Extraction recurses into nested code. Its frames are on the heap, but a
    # roomier native stack costs nothing and covers the C calls in between.
    result: list[int] = [1]
    threading.stack_size(256 * 1024 * 1024)
    thread = threading.Thread(target=lambda: result.__setitem__(0, _repository_command(args, settings, stop)))
    thread.start()
    thread.join()
    return result[0]


def _serve(args, settings: Settings) -> int:
    import uvicorn

    from .api import create_app
    from .search.embed import load_embedder

    settings = dataclasses.replace(
        settings,
        host=args.host or settings.host,
        port=args.port or settings.port,
        local_roots=(*settings.local_roots, *args.allow_root),
    )
    # The worker process reads its settings from the environment.
    os.environ["CODEATLAS_LOCAL_ROOTS"] = ",".join(settings.local_roots)
    if settings.embedder in ("static", "onnx") and load_embedder(settings.embedder, settings.models_dir) is None:
        print(
            f"Semantic search is off: run 'python -m codeatlas models pull {settings.embedder}' once to enable it.",
            file=sys.stderr,
        )
    app = create_app(settings)
    shown = "127.0.0.1" if settings.is_loopback else settings.host
    print(f"CodeAtlas on http://{shown}:{settings.port}", flush=True)
    uvicorn.run(
        app,
        host=settings.host,
        port=settings.port,
        log_level="warning",
        server_header=False,
        timeout_graceful_shutdown=10,
    )
    return 0


def _repository_command(args, settings: Settings, stop: threading.Event) -> int:
    from .ingest.git import GitError
    from .ingest.scan import ScanError
    from .service import NotFound, Service, run_job

    if args.command == "run-job":
        return run_job(settings, args.job_id, stop)
    service = Service(settings)
    try:
        if args.command == "list":
            for r in service.catalog.repos():
                lines = f"{r['stats']['lines']:,} lines" if r["stats"] else "not indexed"
                print(f"{r['id']}  {r['name']}  {lines}  {(r['commit_sha'] or '')[:10]}")
            return 0
        if args.command == "index":
            return _index(service, args)
        return _query(service, args)
    except (GitError, ScanError, NotFound) as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 1


def _index(service, args) -> int:
    if "://" in args.source:
        repo_id = service.add_remote(args.source, args.ref)
    else:
        # Someone who can run this command can read the folder anyway.
        folder = os.path.realpath(os.path.expanduser(args.source))
        repo_id = service.add_local(folder, (folder,))
    shown = [""]

    def progress(phase: str, done: int, total: int) -> None:
        if phase != shown[0]:
            shown[0] = phase
            print(f"  {phase}", file=sys.stderr)

    report = service.index(repo_id, progress)
    s = report.stats
    refs = s["graph"]["references"]
    print(
        f"{repo_id}  {s['files']} files, {s['lines']:,} lines, {s['symbols']:,} symbols, {s['graph']['edges']:,} edges in {s['timings']['total']} s"
    )
    print(
        f"  {report.changed} files read, {report.unchanged} unchanged, {report.removed} removed; {refs.get('calls', 0):,} calls seen"
    )
    return 0


def _find_repo(service, wanted: str) -> str:
    from .service import NotFound

    for r in service.catalog.repos():
        if wanted in (r["id"], r["name"], r["source"], r["name"].split("/")[-1]):
            return r["id"]
    raise NotFound(f"No repository called {wanted}. See: codeatlas list")


def _query(service, args) -> int:
    from . import docs, impact
    from .ask.answer import answer, to_markdown
    from .ask.llm import writer_from_environment
    from .service import NotFound

    repo_id = _find_repo(service, args.repo)
    with service.open(repo_id) as repo:
        if args.command == "search":
            hits = service.engine.search(repo, repo_id, args.query, mode=args.mode, limit=12)
            syms = repo.symbols([h.symbol_id for h in hits])
            for h in hits:
                s = syms[h.symbol_id]
                print(f"{s['path']}:{s['name_line']}  {s['kind']} {s['qualname']}")
        elif args.command == "ask":
            print(
                to_markdown(
                    answer(
                        repo,
                        service.engine,
                        repo_id,
                        args.question,
                        writer_from_environment(service.settings.llm_model),
                    )
                )
            )
        elif args.command == "docs":
            page = (
                docs.file_page(repo, args.path) if args.path else docs.overview(repo, service.require(repo_id)["name"])
            )
            if page is None:
                raise NotFound("That file is not in the index.")
            print(page)
        else:
            found = repo.file_symbols(args.target)[:1] or repo.find_symbols(args.target)[:1]
            if not found:
                raise NotFound(f"No symbol or file called {args.target}.")
            result = impact.analyse(repo, [found[0]["id"]])
            print(f"{found[0]['qualname']} in {found[0]['path']}:{found[0]['name_line']}")
            for d in result["dependents"]:
                s, e = d["symbol"], d["evidence"]
                print(
                    f"  {'  ' * (d['depth'] - 1)}{s['qualname']}  {e['path']}:{e['line']}  [{d['relation']}, {d['confidence']}, depth {d['depth']}]"
                )
            print(result["summary"])
    return 0
