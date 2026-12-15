from __future__ import annotations

import httpx

POOL_CONNECTIONS = 256


REQUEST_TIMEOUT_SECONDS = 120.0
IMPORT_READ_TIMEOUT_SECONDS = 600.0
IMPORT_TIMEOUT = httpx.Timeout(REQUEST_TIMEOUT_SECONDS, read=IMPORT_READ_TIMEOUT_SECONDS)


def build_client(
    base_url: str, *, headers: dict[str, str] | None = None, timeout: float = REQUEST_TIMEOUT_SECONDS
) -> httpx.Client:
    limits = httpx.Limits(max_connections=POOL_CONNECTIONS, max_keepalive_connections=POOL_CONNECTIONS)
    return httpx.Client(base_url=base_url, timeout=timeout, headers=headers, limits=limits)
