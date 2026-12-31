"""Shallow clones of untrusted repositories.

Nothing from the clone is ever executed: hooks, filters, LFS smudging,
submodules, symlinks and every transport except https are switched off, and the
user's own git configuration is not read. The clone lives in a temporary
directory only for as long as indexing takes.
"""

from __future__ import annotations

import base64
import os
import re
import shutil
import signal
import subprocess
import tempfile
import time
from collections.abc import Callable, Iterator
from contextlib import contextmanager, suppress
from dataclasses import dataclass
from pathlib import Path
from urllib.parse import urlsplit

_SEGMENT = re.compile(r"^[A-Za-z0-9_][A-Za-z0-9._-]{0,99}$")
_REF = re.compile(r"^[A-Za-z0-9_][A-Za-z0-9._/-]{0,199}$")


class GitError(Exception):
    """A clone problem that is safe to show to the user."""


@dataclass(frozen=True)
class RemoteRepo:
    host: str
    path: str  # owner/name, or group/subgroup/name on GitLab

    @property
    def url(self) -> str:
        return f"https://{self.host}/{self.path}.git"

    @property
    def name(self) -> str:
        return self.path


def parse_url(raw: str, allowed_hosts: tuple[str, ...]) -> RemoteRepo:
    """Accept exactly ``https://<allowed host>/<owner>/<name>[.git]``.

    The URL handed to git is rebuilt from the validated parts, so nothing that
    was not checked here can reach the command line.
    """
    raw = raw.strip()
    if len(raw) > 300 or any(ord(c) < 33 or ord(c) > 126 for c in raw):
        raise GitError("That is not a valid repository URL.")
    try:
        parts = urlsplit(raw)
        port = parts.port
    except ValueError:
        raise GitError("That is not a valid repository URL.") from None
    if parts.scheme != "https":
        raise GitError("Only https:// repository URLs are accepted.")
    if parts.username is not None or parts.password is not None:
        raise GitError("Do not put credentials in the URL. Set CODEATLAS_GIT_TOKEN instead.")
    if port not in (None, 443) or parts.query or parts.fragment:
        raise GitError("The URL must be just https://host/owner/repository.")
    host = (parts.hostname or "").lower()
    if host not in allowed_hosts:
        raise GitError(f"Host {host or '?'} is not allowed. Allowed: {', '.join(allowed_hosts)}.")
    path = parts.path.strip("/").removesuffix(".git")
    segments = path.split("/")
    if not 2 <= len(segments) <= 5 or not all(_SEGMENT.match(s) for s in segments):
        raise GitError("The URL must look like https://github.com/owner/repository.")
    return RemoteRepo(host, path)


def validate_ref(ref: str) -> str:
    if not _REF.match(ref) or ".." in ref or ref.endswith((".lock", "/")):
        raise GitError("That is not a valid branch or tag name.")
    return ref


_HARDENING = [
    "-c",
    "core.hooksPath=/dev/null",
    "-c",
    "core.symlinks=false",
    "-c",
    "core.fsmonitor=false",
    "-c",
    "protocol.allow=never",
    "-c",
    "protocol.https.allow=always",
    "-c",
    "http.followRedirects=false",
    "-c",
    "submodule.recurse=false",
    "-c",
    "filter.lfs.smudge=",
    "-c",
    "filter.lfs.process=",
    "-c",
    "filter.lfs.required=false",
    "-c",
    "credential.helper=",
    "-c",
    "gc.auto=0",
]


def _environment(home: str, remote: RemoteRepo, token: str) -> dict[str, str]:
    env = {
        "PATH": os.environ.get("PATH", "/usr/bin:/bin"),
        "HOME": home,
        "LC_ALL": "C",
        "GIT_CONFIG_NOSYSTEM": "1",
        "GIT_CONFIG_GLOBAL": os.devnull,
        "GIT_TERMINAL_PROMPT": "0",
        "GIT_ASKPASS": "true",
        "GIT_LFS_SKIP_SMUDGE": "1",
        "GIT_ALLOW_PROTOCOL": "https",
    }
    for name in ("SSL_CERT_FILE", "SSL_CERT_DIR", "HTTPS_PROXY", "https_proxy"):
        if name in os.environ:
            env[name] = os.environ[name]
    if token and remote.host == "github.com":
        # Through the environment, so the token never shows up in `ps`.
        basic = base64.b64encode(f"x-access-token:{token}".encode()).decode()
        env["GIT_CONFIG_COUNT"] = "1"
        env["GIT_CONFIG_KEY_0"] = f"http.https://{remote.host}/.extraHeader"
        env["GIT_CONFIG_VALUE_0"] = f"Authorization: Basic {basic}"
    return env


def _tree_size(root: Path) -> int:
    total = 0
    for folder, _, names in os.walk(root):
        for name in names:
            try:
                total += os.lstat(os.path.join(folder, name)).st_size
            except OSError:
                continue
    return total


def _explain(stderr: str) -> str:
    text = stderr.lower()
    if "not found" in text or "could not read username" in text or "authentication failed" in text or "403" in text:
        return "Repository not found, or it is private. Private repositories need CODEATLAS_GIT_TOKEN."
    if "remote branch" in text:
        return "That branch or tag does not exist."
    if "redirect" in text:
        return "The repository has moved. Use its current URL."
    if "could not resolve host" in text or "failed to connect" in text:
        return "The git host could not be reached."
    return "git could not clone the repository."


@contextmanager
def shallow_clone(
    remote: RemoteRepo,
    ref: str | None = None,
    *,
    token: str = "",
    max_mb: int = 500,
    timeout_s: int = 300,
    progress: Callable[[str], None] = lambda message: None,
    parent: Path | None = None,
    history: int = 0,
) -> Iterator[tuple[Path, str]]:
    """Yield (worktree, commit sha) and delete the clone afterwards.

    ``history`` asks for that many commits behind the newest one, without their file contents.
    """
    if shutil.which("git") is None:
        raise GitError("git is not installed on the server.")
    if parent:
        parent.mkdir(parents=True, exist_ok=True)
    tmp = Path(tempfile.mkdtemp(prefix="codeatlas-clone-", dir=parent)).resolve()
    try:
        target = tmp / "repo"
        env = _environment(str(tmp), remote, token)
        cmd = ["git", *_HARDENING, "clone", "--quiet", "--depth", "1", "--single-branch", "--no-tags"]
        cmd += ["--no-recurse-submodules", "--template="]
        if ref:
            cmd += ["--branch", validate_ref(ref)]
        cmd += ["--", remote.url, str(target)]
        _run_limited(cmd, env, tmp, max_mb, timeout_s, progress)
        head = subprocess.run(
            ["git", *_HARDENING, "-C", str(target), "rev-parse", "HEAD"],
            env=env,
            capture_output=True,
            text=True,
            timeout=30,
        )
        if head.returncode != 0:
            raise GitError("The repository is empty.")
        if history:
            fetch = ["git", *_HARDENING, "-C", str(target), "fetch", "--quiet", "--no-tags", "--no-recurse-submodules"]
            fetch += [f"--depth={history}", "--filter=blob:none", "--", remote.url, head.stdout.strip()]
            # The code is here already. A host that cannot do this costs the history, not the index.
            with suppress(GitError):
                _run_limited(fetch, env, tmp, max_mb, min(timeout_s, 60), lambda message: progress("Reading history"))
        yield target, head.stdout.strip()
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


def remove_stale_clones(parent: Path) -> int:
    """Delete what a killed process left behind. Only call this while nothing is being cloned."""
    stale = [p for p in parent.glob("codeatlas-clone-*") if p.is_dir() and not p.is_symlink()]
    for path in stale:
        shutil.rmtree(path, ignore_errors=True)
    return len(stale)


def _run_limited(
    cmd: list[str], env: dict, tmp: Path, max_mb: int, timeout_s: int, progress: Callable[[str], None]
) -> None:
    """git has no size limit of its own, so watch the directory while it runs."""
    with open(tmp / "stderr", "w+b") as err:
        proc = subprocess.Popen(
            cmd,
            env=env,
            cwd=tmp,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,
            stderr=err,
            start_new_session=True,
        )
        deadline = time.monotonic() + timeout_s
        try:
            while True:
                try:
                    proc.wait(timeout=0.5)
                    break
                except subprocess.TimeoutExpired:
                    pass
                size = _tree_size(tmp)
                progress(f"Cloning, {size / 1e6:.0f} MB")
                if size > max_mb * 1_000_000:
                    raise GitError(f"The repository is larger than the {max_mb} MB limit.")
                if time.monotonic() > deadline:
                    raise GitError(f"Cloning took longer than {timeout_s} seconds.")
        finally:
            if proc.poll() is None:
                os.killpg(proc.pid, signal.SIGKILL)
                proc.wait()
        if proc.returncode != 0:
            err.seek(0)
            raise GitError(_explain(err.read(4000).decode("utf-8", "replace")))
    if _tree_size(tmp) > max_mb * 1_000_000:
        raise GitError(f"The repository is larger than the {max_mb} MB limit.")
