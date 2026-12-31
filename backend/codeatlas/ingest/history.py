"""The recent commits of a repository: what changed, when, and which files.

Only commit metadata and path names are read, never old file contents. A missing or unreadable history is not an error:
the index is complete without it, and the interface says that there is none.
"""

from __future__ import annotations

import os
import subprocess
import tempfile
from dataclasses import dataclass, field
from pathlib import Path

from .git import _HARDENING

MAX_COMMITS = 300
MAX_FILES = 400  # per commit; a mass rename says nothing about single files
_FORMAT = "%x1e%H%x1f%ct%x1f%an%x1f%s"


@dataclass(frozen=True, slots=True)
class Commit:
    sha: str
    at: int
    author: str
    subject: str
    files: list[tuple[str, str]] = field(default_factory=list)  # (A, M, D or T; path)
    more: int = 0  # changed files that are not listed


def read_history(root: Path, *, timeout_s: int = 60) -> list[Commit]:
    """Newest first, without merges. Paths are relative to ``root``, which may be a folder inside a repository."""
    with tempfile.TemporaryDirectory(prefix="codeatlas-history-") as home:
        env = {
            "PATH": os.environ.get("PATH", "/usr/bin:/bin"),
            "HOME": home,
            "LC_ALL": "C.UTF-8",
            "GIT_CONFIG_NOSYSTEM": "1",
            "GIT_CONFIG_GLOBAL": os.devnull,
            "GIT_OPTIONAL_LOCKS": "0",
            "GIT_TERMINAL_PROMPT": "0",
            # A partial clone must not fetch what is missing: the configuration of a local folder is untrusted input.
            "GIT_NO_LAZY_FETCH": "1",
            "GIT_ALLOW_PROTOCOL": "",
        }
        git = ["git", *_HARDENING, "-c", "log.showSignature=false", "-c", "core.quotePath=false", "-C", str(root)]
        run = lambda *args: subprocess.run(  # noqa: E731
            [*git, *args], env=env, stdin=subprocess.DEVNULL, capture_output=True, timeout=timeout_s
        )
        try:
            shallow = run("rev-parse", "--git-path", "shallow")
            log = run(
                *("log", f"--max-count={MAX_COMMITS}", "--no-merges", "--no-renames", "--name-status", "--relative"),
                *("--no-ext-diff", "--no-textconv", "--no-color", f"--format={_FORMAT}", "HEAD", "--", "."),
            )
        except (OSError, subprocess.TimeoutExpired):
            return []
        if log.returncode != 0 or shallow.returncode != 0:
            return []
        try:
            edge = set((root / shallow.stdout.decode().strip()).read_text().split())
        except OSError:
            edge = set()
    return parse_log(log.stdout.decode("utf-8", "replace"), edge)


def parse_log(text: str, edge: set[str] = frozenset()) -> list[Commit]:
    """``edge``: commits whose parents were not fetched. git shows every file as added there, which is not true."""
    out = []
    for record in text.split("\x1e")[1:]:
        head, _, rest = record.partition("\n")
        parts = head.split("\x1f", 3)
        if len(parts) != 4 or parts[0] in edge:
            continue
        files = []
        for line in rest.split("\n"):
            change, tab, path = line.partition("\t")
            if tab and not path.startswith('"'):  # quoted: control characters in a name, which the scanner skips too
                files.append((change[:1], path))
        out.append(
            Commit(
                parts[0],
                int(parts[1]),
                parts[2][:120],
                parts[3][:300],
                files[:MAX_FILES],
                max(0, len(files) - MAX_FILES),
            )
        )
    return out
