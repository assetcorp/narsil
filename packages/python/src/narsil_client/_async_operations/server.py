from __future__ import annotations

from collections.abc import Mapping
from typing import cast

from narsil_client._async_transport import AsyncOperationsBase
from narsil_client._exchange import Exchange
from narsil_client.models import (
    CapabilitiesResponse,
    LivenessResponse,
    MemoryStatsResponse,
    ReadinessResponse,
    VersionResponse,
)


class ServerOperations(AsyncOperationsBase):
    async def is_alive(
        self,
        *,
        timeout_ms: int | None = None,
        headers: Mapping[str, str] | None = None,
        max_response_bytes: int | None = None,
    ) -> LivenessResponse:
        return cast(
            LivenessResponse,
            await self._transport.json(
                Exchange(
                    method="GET",
                    path="/livez",
                    timeout_ms=timeout_ms,
                    headers=headers,
                    max_response_bytes=max_response_bytes,
                ),
                {200: LivenessResponse},
            ),
        )

    async def is_ready(
        self,
        *,
        timeout_ms: int | None = None,
        headers: Mapping[str, str] | None = None,
        max_response_bytes: int | None = None,
    ) -> ReadinessResponse:
        return cast(
            ReadinessResponse,
            await self._transport.json(
                Exchange(
                    method="GET",
                    path="/readyz",
                    timeout_ms=timeout_ms,
                    headers=headers,
                    max_response_bytes=max_response_bytes,
                ),
                {200: ReadinessResponse, 503: ReadinessResponse},
            ),
        )

    async def health(
        self,
        *,
        timeout_ms: int | None = None,
        headers: Mapping[str, str] | None = None,
        max_response_bytes: int | None = None,
    ) -> ReadinessResponse:
        return cast(
            ReadinessResponse,
            await self._transport.json(
                Exchange(
                    method="GET",
                    path="/health",
                    timeout_ms=timeout_ms,
                    headers=headers,
                    max_response_bytes=max_response_bytes,
                ),
                {200: ReadinessResponse, 503: ReadinessResponse},
            ),
        )

    async def version(
        self,
        *,
        timeout_ms: int | None = None,
        headers: Mapping[str, str] | None = None,
        max_response_bytes: int | None = None,
    ) -> VersionResponse:
        return cast(
            VersionResponse,
            await self._transport.json(
                Exchange(
                    method="GET",
                    path="/version",
                    timeout_ms=timeout_ms,
                    headers=headers,
                    max_response_bytes=max_response_bytes,
                ),
                {200: VersionResponse},
            ),
        )

    async def capabilities(
        self,
        *,
        timeout_ms: int | None = None,
        headers: Mapping[str, str] | None = None,
        max_response_bytes: int | None = None,
    ) -> CapabilitiesResponse:
        return cast(
            CapabilitiesResponse,
            await self._transport.json(
                Exchange(
                    method="GET",
                    path="/capabilities",
                    timeout_ms=timeout_ms,
                    headers=headers,
                    max_response_bytes=max_response_bytes,
                ),
                {200: CapabilitiesResponse},
            ),
        )

    async def get_memory_stats(
        self,
        *,
        timeout_ms: int | None = None,
        headers: Mapping[str, str] | None = None,
        max_response_bytes: int | None = None,
    ) -> MemoryStatsResponse:
        return cast(
            MemoryStatsResponse,
            await self._transport.json(
                Exchange(
                    method="GET",
                    path="/stats/memory",
                    timeout_ms=timeout_ms,
                    headers=headers,
                    max_response_bytes=max_response_bytes,
                ),
                {200: MemoryStatsResponse},
            ),
        )
