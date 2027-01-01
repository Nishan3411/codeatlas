"""Settings. Everything comes from environment variables, see .env.example."""

from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parents[2]


def _int(name: str, default: int) -> int:
    raw = os.environ.get(name, "").strip()
    try:
        return int(raw) if raw else default
    except ValueError:
        raise SystemExit(f"{name} must be a whole number, got {raw!r}") from None


def _list(name: str, default: str = "") -> tuple[str, ...]:
    return tuple(p.strip() for p in os.environ.get(name, default).split(",") if p.strip())


@dataclass(frozen=True)
class Settings:
    data_dir: Path = field(default_factory=lambda: Path(os.environ.get("CODEATLAS_DATA_DIR") or PROJECT_ROOT / "data"))
    host: str = field(default_factory=lambda: os.environ.get("CODEATLAS_HOST") or "127.0.0.1")
    port: int = field(default_factory=lambda: _int("CODEATLAS_PORT", 7300))
    # Required for any non-loopback bind; sent as "Authorization: Bearer ..."
    access_token: str = field(default_factory=lambda: os.environ.get("CODEATLAS_ACCESS_TOKEN", "").strip())
    # Host header allow list, which is what defeats DNS rebinding.
    allowed_hosts: tuple[str, ...] = field(
        default_factory=lambda: _list("CODEATLAS_ALLOWED_HOSTS", "127.0.0.1,localhost,::1")
    )
    # Folders that the HTTP API may index. Empty: only git URLs over the API.
    local_roots: tuple[str, ...] = field(default_factory=lambda: _list("CODEATLAS_LOCAL_ROOTS"))
    git_hosts: tuple[str, ...] = field(
        default_factory=lambda: _list("CODEATLAS_GIT_HOSTS", "github.com,gitlab.com,bitbucket.org,codeberg.org")
    )
    git_token: str = field(default_factory=lambda: os.environ.get("CODEATLAS_GIT_TOKEN", "").strip())
    embedder: str = field(default_factory=lambda: os.environ.get("CODEATLAS_EMBEDDER") or "static")
    frontend_dir: Path = field(
        default_factory=lambda: Path(os.environ.get("CODEATLAS_FRONTEND_DIR") or PROJECT_ROOT / "frontend" / "out")
    )

    max_repo_mb: int = field(default_factory=lambda: _int("CODEATLAS_MAX_REPO_MB", 500))
    max_files: int = field(default_factory=lambda: _int("CODEATLAS_MAX_FILES", 20000))
    max_file_kb: int = field(default_factory=lambda: _int("CODEATLAS_MAX_FILE_KB", 1024))
    clone_timeout_s: int = field(default_factory=lambda: _int("CODEATLAS_CLONE_TIMEOUT_S", 300))
    # How many commits to read behind the newest one. 0 turns the history off.
    history: int = field(default_factory=lambda: _int("CODEATLAS_HISTORY", 200))
    index_timeout_s: int = field(default_factory=lambda: _int("CODEATLAS_INDEX_TIMEOUT_S", 1800))

    llm_model: str = field(default_factory=lambda: os.environ.get("CODEATLAS_LLM_MODEL") or "claude-opus-5-6")

    @property
    def models_dir(self) -> Path:
        return Path(os.environ.get("CODEATLAS_MODELS_DIR") or self.data_dir / "models")

    @property
    def repos_dir(self) -> Path:
        return self.data_dir / "repos"

    @property
    def clones_dir(self) -> Path:
        return self.data_dir / "tmp"

    @property
    def is_loopback(self) -> bool:
        return self.host in ("127.0.0.1", "::1", "localhost")
