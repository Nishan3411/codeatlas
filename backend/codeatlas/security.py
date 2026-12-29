"""HTTP hardening for a server that reads private code on a developer's machine.

A web page the developer visits can send requests to 127.0.0.1, so binding to
loopback is not enough:

* The Host header must be on the allow list, which stops DNS rebinding.
* A request that changes state must not carry a foreign Origin (CSRF).
* With CODEATLAS_ACCESS_TOKEN set, every API call needs the bearer token. It is
  mandatory when binding to anything but loopback.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import re
from pathlib import Path
from urllib.parse import urlsplit

MAX_BODY = 64 * 1024


def _hostname(value: str) -> str:
    try:
        return (urlsplit("//" + value).hostname or "").lower()
    except ValueError:
        return ""


def content_security_policy(frontend: Path) -> str:
    """Next.js inlines small scripts into the exported pages: allow them by hash."""
    hashes: set[str] = set()
    for page in sorted(frontend.glob("**/*.html")) if frontend.is_dir() else []:
        for body in re.findall(rb"<script(?![^>]*\bsrc=)[^>]*>(.*?)</script>", page.read_bytes(), re.S):
            hashes.add("'sha256-" + base64.b64encode(hashlib.sha256(body).digest()).decode() + "'")
    return (
        f"default-src 'none'; script-src 'self' {' '.join(sorted(hashes))}; style-src 'self' 'unsafe-inline'; img-src 'self' data:; "
        "font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'"
    )


class SecurityMiddleware:
    def __init__(self, app, *, allowed_hosts: tuple[str, ...], token: str, csp: str):
        self.app, self.allowed, self.token = app, {h.lower() for h in allowed_hosts}, token
        self.headers = [
            (b"content-security-policy", csp.encode()),
            (b"x-content-type-options", b"nosniff"),
            (b"referrer-policy", b"no-referrer"),
            (b"x-frame-options", b"DENY"),
            (b"cross-origin-resource-policy", b"same-origin"),
        ]

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            if scope["type"] == "websocket":
                await send({"type": "websocket.close", "code": 1008})
                return
            await self.app(scope, receive, send)
            return
        headers = {k.lower(): v.decode("latin-1") for k, v in scope["headers"]}
        problem = self._check(scope, headers)
        if problem:
            await self._reject(send, *problem)
            return
        seen = 0
        started = False

        async def limited_receive():
            nonlocal seen
            message = await receive()
            seen += len(message.get("body", b""))
            if seen > MAX_BODY:
                raise _TooLarge
            return message

        async def send_with_headers(message):
            nonlocal started
            if message["type"] == "http.response.start":
                started = True
                message = {**message, "headers": [*message["headers"], *self.headers]}
                if scope["path"].startswith("/api"):
                    message["headers"].append((b"cache-control", b"no-store"))
            await send(message)

        try:
            await self.app(scope, limited_receive, send_with_headers)
        except _TooLarge:
            if not started:
                await self._reject(send, 413, "The request is too large.")

    def _check(self, scope, headers: dict[bytes, str]) -> tuple[int, str] | None:
        if _hostname(headers.get(b"host", "")) not in self.allowed:
            return 421, "Unknown host. Add it to CODEATLAS_ALLOWED_HOSTS."
        path = scope["path"]
        if scope["method"] not in ("GET", "HEAD", "OPTIONS"):
            origin = headers.get(b"origin")
            if origin is not None and _hostname(urlsplit(origin).netloc) not in self.allowed:
                return 403, "Cross-origin request refused."
            if headers.get(b"sec-fetch-site") == "cross-site":
                return 403, "Cross-origin request refused."
            if int(headers.get(b"content-length") or 0) > MAX_BODY:
                return 413, "The request is too large."
        if self.token and path.startswith("/api"):
            scheme, _, given = headers.get(b"authorization", "").partition(" ")
            if scheme.lower() != "bearer" or not hmac.compare_digest(given.strip().encode(), self.token.encode()):
                return 401, "An access token is required."
        return None

    async def _reject(self, send, status: int, message: str) -> None:
        body = json.dumps({"detail": message}).encode()
        headers = [(b"content-type", b"application/json"), (b"content-length", str(len(body)).encode()), *self.headers]
        await send({"type": "http.response.start", "status": status, "headers": headers})
        await send({"type": "http.response.body", "body": body})


class _TooLarge(Exception):
    pass
