"""Resilient JSON-RPC client for Pharos Atlantic with pacing, 429 backoff, and URL redaction."""

from __future__ import annotations

import json
import re
import time
import urllib.error
import urllib.parse
import urllib.request
from typing import Any

from .constants import PHAROS_ATLANTIC

_KEY_SEGMENT_RE = re.compile(r"/([A-Za-z0-9_-]{20,})(?=/|$)")


def redact_rpc_url(raw_url: str) -> str:
    """Redact API keys, basic-auth credentials, and query strings from RPC URLs."""
    try:
        parsed = urllib.parse.urlsplit(raw_url)
        if not parsed.scheme or not parsed.netloc:
            return raw_url
        host = parsed.hostname or ""
        if parsed.port:
            host = f"{host}:{parsed.port}"
        path = _KEY_SEGMENT_RE.sub("/REDACTED", parsed.path)
        query = "REDACTED" if parsed.query else ""
        return urllib.parse.urlunsplit((parsed.scheme, host, path, query, ""))
    except Exception:
        return "[REDACTED_RPC_URL]"


class PharosRpcError(RuntimeError):
    """Structured JSON-RPC error returned by a Pharos node."""

    def __init__(self, method: str, code: int, message: str, data: Any = None) -> None:
        self.method = method
        self.code = code
        self.rpc_message = message
        self.data = data
        detail = f" ({data})" if data else ""
        super().__init__(f"RPC {method} error [{code}]: {message}{detail}")


class PharosRpcClient:
    """Zero-dependency stdlib JSON-RPC client with request pacing and retry backoff."""

    def __init__(
        self,
        url: str = PHAROS_ATLANTIC["default_rpc_url"],
        *,
        min_interval_ms: int = 140,
        max_retries: int = 5,
        timeout_seconds: float = 20.0,
    ) -> None:
        self.url = url
        self.min_interval_s = min_interval_ms / 1000.0
        self.max_retries = max_retries
        self.timeout_seconds = timeout_seconds
        self._next_id = 1
        self._last_call_ts = 0.0

    def call(self, method: str, params: list[Any] | None = None) -> Any:
        payload_params = params if params is not None else []
        last_err: Exception | None = None

        for attempt in range(self.max_retries + 1):
            now = time.monotonic()
            wait = self.min_interval_s - (now - self._last_call_ts)
            if wait > 0:
                time.sleep(wait)
            self._last_call_ts = time.monotonic()

            req_id = self._next_id
            self._next_id += 1
            body = json.dumps(
                {"jsonrpc": "2.0", "id": req_id, "method": method, "params": payload_params}
            ).encode("utf-8")

            req = urllib.request.Request(
                self.url,
                data=body,
                headers={"Content-Type": "application/json", "Accept": "application/json"},
                method="POST",
            )
            try:
                with urllib.request.urlopen(req, timeout=self.timeout_seconds) as resp:
                    parsed = json.loads(resp.read().decode("utf-8"))
            except urllib.error.HTTPError as exc:
                if exc.code in (429, 502, 503, 504) and attempt < self.max_retries:
                    time.sleep(min(0.4 * (2**attempt), 4.0))
                    last_err = exc
                    continue
                raise RuntimeError(f"RPC HTTP {exc.code} calling {method} on {redact_rpc_url(self.url)}") from exc
            except Exception as exc:
                if attempt < self.max_retries:
                    time.sleep(min(0.4 * (2**attempt), 4.0))
                    last_err = exc
                    continue
                raise

            if "error" in parsed and parsed["error"] is not None:
                err = parsed["error"]
                code = int(err.get("code", -32000))
                msg = str(err.get("message", "Unknown RPC error"))
                data = err.get("data")
                is_rate_limit = code == -32011 or "too many" in msg.lower() or "rate" in msg.lower()
                if is_rate_limit and attempt < self.max_retries:
                    time.sleep(min(0.5 * (2**attempt), 4.0))
                    last_err = PharosRpcError(method, code, msg, data)
                    continue
                raise PharosRpcError(method, code, msg, data)

            return parsed.get("result")

        if last_err is not None:
            raise last_err
        raise RuntimeError(f"RPC {method} failed after {self.max_retries} retries")
