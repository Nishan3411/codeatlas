"""The HTTP API, and the static frontend."""

import io
import zipfile
from collections.abc import Iterator
from contextlib import asynccontextmanager
from typing import Annotated, Literal

from fastapi import Depends, FastAPI, HTTPException, Query, Request, Response
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from . import __version__, architecture, docs, impact, survey, syntax
from .ask.answer import answer, to_markdown
from .ask.llm import writer_from_environment
from .config import Settings
from .ingest.git import GitError
from .ingest.scan import ScanError
from .repository import Repository
from .search.engine import SearchEngine
from .security import SecurityMiddleware, content_security_policy
from .service import JobRunner, NotFound, Service
from .store.graph import CONFIDENCE

Confidence = Literal["exact", "import", "name"]
PathParam = Annotated[str, Query(min_length=1, max_length=400)]


class AddRepo(BaseModel):
    url: str | None = Field(None, max_length=300)
    ref: str | None = Field(None, max_length=200)
    path: str | None = Field(None, max_length=1000)


class Ask(BaseModel):
    question: str = Field(min_length=3, max_length=500)
    engine: Literal["auto", "local"] = "auto"


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or Settings()
    if not settings.is_loopback and not settings.access_token:
        raise SystemExit("Refusing to listen on a public address without CODEATLAS_ACCESS_TOKEN.")
    service = Service(settings)
    jobs = JobRunner(service)
    writer = writer_from_environment(settings.llm_model)

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        jobs.start()
        yield
        jobs.stop()

    app = FastAPI(
        title="CodeAtlas",
        version=__version__,
        lifespan=lifespan,
        docs_url=None,
        redoc_url=None,
        openapi_url="/api/openapi.json",
    )
    app.add_middleware(
        SecurityMiddleware,
        # Loopback stays allowed for health checks inside a container; no web page can forge that Host header.
        allowed_hosts=(*settings.allowed_hosts, "127.0.0.1"),
        token=settings.access_token,
        csp=content_security_policy(settings.frontend_dir),
    )

    @app.exception_handler(NotFound)
    async def not_found(_: Request, exc: NotFound):
        return JSONResponse({"detail": str(exc)}, 404)

    @app.exception_handler(GitError)
    @app.exception_handler(ScanError)
    async def bad_source(_: Request, exc: Exception):
        return JSONResponse({"detail": str(exc)}, 400)

    def open_repo(repo_id: str) -> Iterator[Repository]:
        repo = service.open(repo_id)
        try:
            yield repo
        finally:
            repo.close()

    # No `from __future__ import annotations` in this module: FastAPI could not resolve this local name from a string.
    Repo = Annotated[Repository, Depends(open_repo)]

    def symbol_or_404(repo: Repository, symbol_id: int) -> dict:
        sym = repo.symbol(symbol_id)
        if sym is None:
            raise HTTPException(404, "No such symbol. The repository may have been re-indexed.")
        return sym

    def with_job(repo: dict) -> dict:
        return {**repo, "job": service.catalog.latest_job(repo["id"])}

    # -- service ---------------------------------------------------------

    @app.get("/healthz")
    def healthz():
        service.catalog.repos()  # proves that the data directory is usable
        return {"status": "ok", "version": __version__}

    @app.get("/api/config")
    def config():
        embedder = service.engine.embedder
        return {
            "version": __version__,
            "embedder": embedder.name if embedder else None,
            "embedder_kind": settings.embedder if embedder else "none",
            "llm": {"enabled": writer is not None, "model": settings.llm_model if writer else None},
            "git_hosts": settings.git_hosts,
            "local_folders": bool(settings.local_roots),
        }

    # -- repositories ----------------------------------------------------

    @app.get("/api/repos")
    def list_repos():
        return [with_job(r) for r in service.catalog.repos()]

    @app.post("/api/repos", status_code=202)
    def add_repo(body: AddRepo):
        if bool(body.url) == bool(body.path):
            raise HTTPException(400, "Give either a repository URL or a local folder.")
        repo_id = service.add_remote(body.url, body.ref) if body.url else service.add_local(body.path or "")
        jobs.submit(repo_id)
        return with_job(service.require(repo_id))

    @app.get("/api/repos/{repo_id}")
    def get_repo(repo_id: str):
        return with_job(service.require(repo_id))

    @app.post("/api/repos/{repo_id}/reindex", status_code=202)
    def reindex(repo_id: str):
        service.require(repo_id)
        jobs.submit(repo_id)
        return with_job(service.require(repo_id))

    @app.delete("/api/repos/{repo_id}", status_code=204)
    def delete_repo(repo_id: str):
        service.require(repo_id)
        jobs.cancel_repo(repo_id)
        service.delete(repo_id)

    # -- code ------------------------------------------------------------

    @app.get("/api/repos/{repo_id}/files")
    def files(repo: Repo):
        return repo.files()

    @app.get("/api/repos/{repo_id}/file")
    def file(repo: Repo, path: PathParam):
        info = repo.file(path)
        if info is None:
            raise HTTPException(404, "That file is not in the index.")
        text = (repo.content(path) or b"").decode("utf-8", "replace")
        return {**info, "content": text, "symbols": repo.file_symbols(path), "flags": repo.flags(path)}

    @app.get("/api/repos/{repo_id}/links")
    def links(repo: Repo, path: PathParam):
        if repo.file(path) is None:
            raise HTTPException(404, "That file is not in the index.")
        return survey.links(repo, path)

    @app.get("/api/repos/{repo_id}/ast")
    def ast(
        repo: Repo,
        path: PathParam,
        start: Annotated[int, Query(ge=0)] = 0,
        end: Annotated[int | None, Query(ge=0)] = None,
        depth: Annotated[int, Query(ge=1, le=12)] = 5,
    ):
        source = repo.content(path)
        if source is None:
            raise HTTPException(404, "That file is not in the index.")
        return syntax.excerpt(
            source, path, start=min(start, len(source)), end=None if end is None else min(end, len(source)), depth=depth
        )

    @app.get("/api/repos/{repo_id}/flags")
    def flags(repo: Repo):
        return repo.flags()

    @app.get("/api/repos/{repo_id}/symbols")
    def symbols(repo: Repo, name: Annotated[str, Query(min_length=1, max_length=200)]):
        return repo.find_symbols(name)

    @app.get("/api/repos/{repo_id}/symbols/{symbol_id}")
    def symbol(repo: Repo, symbol_id: int):
        sym = symbol_or_404(repo, symbol_id)
        lines = repo.source_lines(sym["path"])[sym["start_line"] - 1 : sym["end_line"]]
        return {
            **sym,
            "source": "\n".join(lines[:400]),
            "source_truncated": len(lines) > 400,
            **repo.neighbours(symbol_id),
        }

    @app.get("/api/repos/{repo_id}/at")
    def symbol_at(repo: Repo, path: PathParam, line: Annotated[int, Query(ge=1)]):
        sym = repo.symbol_at(path, line)
        if sym is None:
            raise HTTPException(404, "Nothing is indexed at that position.")
        return sym

    # -- search and questions --------------------------------------------

    @app.get("/api/repos/{repo_id}/search")
    def search(
        repo_id: str,
        repo: Repo,
        q: Annotated[str, Query(min_length=1, max_length=300)],
        mode: Literal["hybrid", "lexical", "semantic"] = "hybrid",
        limit: Annotated[int, Query(ge=1, le=100)] = 20,
        tests: bool | None = None,
    ):
        return search_results(service.engine, repo, repo_id, q, mode, limit, tests)

    @app.post("/api/repos/{repo_id}/ask")
    def ask(repo_id: str, repo: Repo, body: Ask):
        result = answer(repo, service.engine, repo_id, body.question, writer if body.engine == "auto" else None)
        result["markdown"] = to_markdown(result)
        return result

    # -- graph -----------------------------------------------------------

    @app.get("/api/repos/{repo_id}/impact")
    def impact_of(
        repo: Repo,
        symbol: int | None = None,
        path: Annotated[str | None, Query(max_length=400)] = None,
        depth: Annotated[int, Query(ge=1, le=10)] = 5,
        min_confidence: Confidence = "name",
    ):
        if (symbol is None) == (path is None):
            raise HTTPException(400, "Give either a symbol id or a file path.")
        if path is not None:
            found = repo.file_symbols(path)
            if not found:
                raise HTTPException(404, "That file is not in the index.")
            symbol = found[0]["id"]
        symbol_or_404(repo, symbol)
        return impact.analyse(repo, [symbol], max_depth=depth, min_confidence=CONFIDENCE[min_confidence])

    @app.get("/api/repos/{repo_id}/graph/symbol/{symbol_id}")
    def symbol_graph(
        repo: Repo, symbol_id: int, depth: Annotated[int, Query(ge=1, le=3)] = 1, min_confidence: Confidence = "import"
    ):
        symbol_or_404(repo, symbol_id)
        return architecture.neighbourhood(repo, symbol_id, depth=depth, min_confidence=CONFIDENCE[min_confidence])

    @app.get("/api/repos/{repo_id}/graph/file")
    def file_graph(repo: Repo, path: PathParam):
        if repo.file(path) is None:
            raise HTTPException(404, "That file is not in the index.")
        return architecture.file_graph(repo, path)

    @app.get("/api/repos/{repo_id}/architecture")
    def architecture_of(repo: Repo, prefix: Annotated[str, Query(max_length=400)] = "", tests: bool = False):
        graph = architecture.build(repo, prefix, tests=tests)
        return {**graph, "mermaid": architecture.to_mermaid(graph)}

    @app.get("/api/repos/{repo_id}/galaxy")
    def galaxy(repo: Repo):
        return survey.galaxy(repo)

    # -- lists over the whole repository ---------------------------------

    @app.get("/api/repos/{repo_id}/definitions")
    def definitions(
        repo: Repo,
        q: Annotated[str, Query(max_length=200)] = "",
        kind: Literal["function", "method", "class", "interface", "enum", "type", "object", "variable"] | None = None,
        tests: bool = False,
        undocumented: bool = False,
        sort: Literal["used_by", "uses", "lines", "name", "path"] = "used_by",
        offset: Annotated[int, Query(ge=0)] = 0,
        limit: Annotated[int, Query(ge=1, le=500)] = 50,
    ):
        return survey.definitions(
            repo, text=q, kind=kind, tests=tests, undocumented=undocumented, sort=sort, offset=offset, limit=limit
        )

    @app.get("/api/repos/{repo_id}/suggest")
    def suggest(repo: Repo, q: Annotated[str, Query(min_length=1, max_length=200)]):
        return survey.suggest(repo, q)

    @app.get("/api/repos/{repo_id}/outside")
    def outside(repo: Repo):
        return survey.outside(repo)

    @app.get("/api/repos/{repo_id}/history")
    def history(repo: Repo, path: Annotated[str | None, Query(max_length=400)] = None):
        return survey.history(repo, path)

    # -- generated documentation -----------------------------------------

    @app.get("/api/repos/{repo_id}/docs")
    def docs_page(repo_id: str, repo: Repo, path: Annotated[str | None, Query(max_length=400)] = None):
        if path is None:
            return {"markdown": docs.overview(repo, service.require(repo_id)["name"]), "coverage": docs.coverage(repo)}
        page = docs.file_page(repo, path)
        if page is None:
            raise HTTPException(404, "That file is not in the index.")
        return {"markdown": page, "coverage": None}

    @app.get("/api/repos/{repo_id}/docs.zip")
    def docs_zip(repo_id: str, repo: Repo):
        buffer = io.BytesIO()
        with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as z:
            z.writestr("README.md", docs.overview(repo, service.require(repo_id)["name"]))
            for f in repo.files():
                if not f["is_test"]:
                    z.writestr(f"files/{f['path']}.md", docs.file_page(repo, f["path"]) or "")
        return Response(
            buffer.getvalue(),
            media_type="application/zip",
            headers={"Content-Disposition": f'attachment; filename="docs-{repo_id}.zip"'},
        )

    @app.api_route("/api/{rest:path}", methods=["GET", "POST", "PUT", "DELETE", "PATCH"], include_in_schema=False)
    def unknown(rest: str):
        raise HTTPException(404, "No such endpoint.")

    if settings.frontend_dir.is_dir():
        app.mount("/", StaticFiles(directory=settings.frontend_dir, html=True), name="frontend")
    else:

        @app.get("/")
        def no_frontend():
            return Response(
                "The API is running. Build the web interface with: cd frontend && npm ci && npm run build\n",
                media_type="text/plain",
            )

    app.state.service, app.state.jobs = service, jobs
    return app


def search_results(
    engine: SearchEngine, repo: Repository, key: str, q: str, mode: str, limit: int, tests: bool | None
) -> dict:
    hits = engine.search(repo, key, q, mode=mode, limit=limit, tests=tests)
    symbols = repo.symbols([h.symbol_id for h in hits])
    results = []
    for h in hits:
        s = symbols[h.symbol_id]
        lines = repo.source_lines(s["path"])[s["start_line"] - 1 : min(s["end_line"], s["start_line"] + 7)]
        results.append(
            {
                "symbol": {k: v for k, v in s.items() if k not in ("decorators", "file_id")},
                "score": round(h.score, 5),
                "lexical_rank": None if h.lexical_rank is None else h.lexical_rank + 1,
                "semantic_rank": None if h.semantic_rank is None else h.semantic_rank + 1,
                "snippet": "\n".join(line[:200] for line in lines),
            }
        )
    embedder = engine.embedder
    semantic = embedder is not None and repo.meta("embedder") == embedder.name
    return {"query": q, "mode": mode, "semantic_available": semantic, "results": results}
