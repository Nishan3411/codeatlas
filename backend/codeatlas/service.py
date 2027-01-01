"""Repositories and indexing jobs, shared by the HTTP API and the CLI."""

from __future__ import annotations

import logging
import os
import queue
import re
import secrets
import subprocess
import sys
import threading
import time
from pathlib import Path

from .config import Settings
from .indexer import Indexer, IndexReport
from .ingest.git import GitError, RemoteRepo, parse_url, remove_stale_clones, shallow_clone, validate_ref
from .ingest.history import read_history
from .ingest.scan import ScanError, resolve_local_root, scan
from .repository import Repository
from .search.embed import load_embedder
from .search.engine import SearchEngine
from .store.db import Catalog, remove_database

log = logging.getLogger("codeatlas")
_ID = re.compile(r"^[a-f0-9]{12}$")


class NotFound(Exception):
    pass


class Service:
    def __init__(self, settings: Settings):
        self.settings = settings
        self.catalog = Catalog(settings.data_dir / "catalog.db")
        self.engine = SearchEngine(settings.embedder, settings.models_dir)

    def db_path(self, repo_id: str) -> Path:
        # The id becomes a file name, so it is checked even though every caller
        # got it from the catalogue.
        if not _ID.match(repo_id):
            raise NotFound("No such repository.")
        return self.settings.repos_dir / f"{repo_id}.db"

    # -- registering -----------------------------------------------------

    def add_remote(self, url: str, ref: str | None) -> str:
        remote = parse_url(url, self.settings.git_hosts)
        if ref:
            validate_ref(ref)
        name = remote.path + (f"@{ref}" if ref else "")
        return self.catalog.add_repo(
            secrets.token_hex(6), name, "git", f"https://{remote.host}/{remote.path}", ref or None
        )

    def add_local(self, path: str, allowed_roots: tuple[str, ...] | None = None) -> str:
        roots = self.settings.local_roots if allowed_roots is None else allowed_roots
        real = resolve_local_root(path, roots)
        return self.catalog.add_repo(secrets.token_hex(6), real.name or str(real), "local", str(real), None)

    def require(self, repo_id: str) -> dict:
        repo = self.catalog.repo(repo_id) if _ID.match(repo_id) else None
        if repo is None:
            raise NotFound("No such repository.")
        return repo

    def open(self, repo_id: str) -> Repository:
        repo = self.require(repo_id)
        path = self.db_path(repo_id)
        if not repo["indexed_at"] or not path.is_file():
            raise NotFound("This repository has not been indexed yet.")
        return Repository(path)

    def delete(self, repo_id: str) -> None:
        self.require(repo_id)
        self.catalog.delete_repo(repo_id)
        self.engine.forget(repo_id)
        remove_database(self.db_path(repo_id))

    # -- indexing, runs inside the worker process or the CLI --------------

    def index(self, repo_id: str, progress=lambda phase, done, total: None) -> IndexReport:
        repo = self.require(repo_id)
        s = self.settings
        if repo["kind"] == "git":
            host, _, path = repo["source"].removeprefix("https://").partition("/")
            remote = RemoteRepo(host, path)
            clone = shallow_clone(
                remote,
                repo["ref"],
                token=s.git_token,
                max_mb=s.max_repo_mb,
                timeout_s=s.clone_timeout_s,
                progress=lambda message: progress(message, 0, 0),
                parent=s.clones_dir,
                history=s.history,
            )
            progress("cloning", 0, 0)
            with clone as (root, commit):
                return self._index_folder(repo_id, root, commit, progress)
        root = Path(repo["source"])
        if not root.is_dir():
            raise ScanError("The folder no longer exists.")
        return self._index_folder(repo_id, root, None, progress)

    def _index_folder(self, repo_id: str, root: Path, commit: str | None, progress) -> IndexReport:
        s = self.settings
        progress("scanning", 0, 0)
        found = scan(root, max_files=s.max_files, max_file_kb=s.max_file_kb, max_total_mb=s.max_repo_mb)
        if not found.files:
            raise ScanError("No source files in a supported language (Python, JavaScript, TypeScript, Go, Java).")
        indexer = Indexer(self.db_path(repo_id), load_embedder(s.embedder, s.models_dir), progress)
        try:
            report = indexer.run(found, read_history(root) if s.history else [])
        finally:
            indexer.close()
        self.catalog.mark_indexed(repo_id, commit, report.stats)
        return report


def run_job(settings: Settings, job_id: str, stop: threading.Event) -> int:
    """Entry point of the worker process."""
    service = Service(settings)
    job = service.catalog.job(job_id)
    if job is None:
        return 2
    last = [0.0, ""]
    parent = os.getppid()

    def progress(phase: str, done: int, total: int) -> None:
        # Asked to stop, or the server was killed. The open transaction rolls back, and git and its clone go too.
        if stop.is_set() or os.getppid() != parent:
            raise SystemExit(1)
        now = time.monotonic()
        if phase != last[1] or now - last[0] > 0.3:  # do not let progress writes dominate
            last[:] = [now, phase]
            service.catalog.update_job(job_id, "running", phase, done, total)

    try:
        report = service.index(job["repo_id"], progress)
    except (GitError, ScanError, NotFound) as exc:
        service.catalog.update_job(job_id, "failed", error=str(exc))
        return 1
    except Exception:
        log.exception("indexing failed")
        service.catalog.update_job(
            job_id, "failed", error="Indexing failed unexpectedly. The server log has the details."
        )
        return 1
    service.catalog.update_job(
        job_id, "done", f"{report.changed} files read, {report.unchanged} unchanged, {report.removed} removed"
    )
    return 0


def _end(proc: subprocess.Popen) -> None:
    """Ask first, so that the worker can stop git and delete the clone."""
    proc.terminate()
    try:
        proc.wait(5)
    except subprocess.TimeoutExpired:
        proc.kill()
        proc.wait()


class JobRunner:
    """Runs one indexing job at a time, each in its own process.

    A separate process returns its memory when it ends, can be killed when it
    takes too long, and keeps a crash in a native parser away from the server.
    """

    def __init__(self, service: Service):
        self.service = service
        self.queue: queue.Queue[tuple[str, str] | None] = queue.Queue()
        self.current: tuple[str, subprocess.Popen] | None = None
        self.stopping = False
        self.lock = threading.Lock()
        self.thread = threading.Thread(target=self._loop, name="jobs", daemon=True)

    def start(self) -> None:
        interrupted = self.service.catalog.fail_interrupted_jobs()
        if interrupted:
            log.warning("%d job(s) were interrupted by the last shutdown", interrupted)
        # Clones of a server that was killed. A worker that outlived it notices within a second and cleans up itself.
        remove_stale_clones(self.service.settings.clones_dir)
        self.thread.start()

    def submit(self, repo_id: str) -> str:
        """Queue a job, or return the one already waiting for this repository."""
        with self.lock:
            latest = self.service.catalog.latest_job(repo_id)
            if latest and latest["status"] in ("queued", "running"):
                return latest["id"]
            job_id = secrets.token_hex(8)
            self.service.catalog.create_job(job_id, repo_id)
        self.queue.put((job_id, repo_id))
        return job_id

    def cancel_repo(self, repo_id: str) -> None:
        current = self.current
        if current and current[0] == repo_id:
            _end(current[1])

    def stop(self) -> None:
        self.stopping = True
        self.queue.put(None)
        current = self.current
        if current:
            _end(current[1])
        self.thread.join(10)
        self.service.catalog.fail_interrupted_jobs()

    def _loop(self) -> None:
        while not self.stopping:
            item = self.queue.get()
            if item is None:
                return
            job_id, repo_id = item
            if self.service.catalog.job(job_id) is None:  # repository deleted meanwhile
                continue
            try:
                self._run(job_id, repo_id)
            except Exception:
                log.exception("job %s", job_id)
                self.service.catalog.update_job(job_id, "failed", error="The indexing process could not be started.")

    def _run(self, job_id: str, repo_id: str) -> None:
        proc = subprocess.Popen([sys.executable, "-m", "codeatlas", "run-job", job_id], stdin=subprocess.DEVNULL)
        self.current = (repo_id, proc)
        error = None
        try:
            proc.wait(self.service.settings.index_timeout_s)
        except subprocess.TimeoutExpired:
            _end(proc)
            error = f"Indexing took longer than {self.service.settings.index_timeout_s} seconds."
        finally:
            self.current = None
        job = self.service.catalog.job(job_id)
        if job and job["status"] in ("queued", "running"):
            self.service.catalog.update_job(
                job_id, "failed", error=error or "The indexing process stopped unexpectedly."
            )
        self.service.engine.forget(repo_id)
