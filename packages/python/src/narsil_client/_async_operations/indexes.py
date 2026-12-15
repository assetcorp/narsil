from __future__ import annotations

from collections.abc import Mapping
from typing import Any, cast

from narsil_client._async_transport import AsyncOperationsBase
from narsil_client._exchange import Exchange, json_body, path_segment
from narsil_client.models import (
    DocumentCountResponse,
    HttpCreateIndexBody,
    IndexClearedResponse,
    IndexCreatedResponse,
    IndexDroppedResponse,
    IndexListResponse,
    IndexPartitionsResponse,
    IndexStateResponse,
    IndexStats,
)


class IndexesOperations(AsyncOperationsBase):
    async def list_indexes(
        self,
        *,
        timeout_ms: int | None = None,
        headers: Mapping[str, str] | None = None,
        max_response_bytes: int | None = None,
    ) -> IndexListResponse:
        return cast(
            IndexListResponse,
            await self._transport.json(
                Exchange(
                    method="GET",
                    path="/indexes",
                    timeout_ms=timeout_ms,
                    headers=headers,
                    max_response_bytes=max_response_bytes,
                ),
                {200: IndexListResponse},
            ),
        )

    async def create_index(
        self,
        body: HttpCreateIndexBody | Mapping[str, Any],
        *,
        timeout_ms: int | None = None,
        headers: Mapping[str, str] | None = None,
        max_response_bytes: int | None = None,
    ) -> IndexCreatedResponse:
        return cast(
            IndexCreatedResponse,
            await self._transport.json(
                Exchange(
                    method="POST",
                    path="/indexes",
                    body=json_body(body),
                    content_type="application/json",
                    timeout_ms=timeout_ms,
                    headers=headers,
                    max_response_bytes=max_response_bytes,
                ),
                {201: IndexCreatedResponse},
            ),
        )

    async def drop_index(
        self,
        name: str,
        *,
        timeout_ms: int | None = None,
        headers: Mapping[str, str] | None = None,
        max_response_bytes: int | None = None,
    ) -> IndexDroppedResponse:
        return cast(
            IndexDroppedResponse,
            await self._transport.json(
                Exchange(
                    method="DELETE",
                    path=f"/indexes/{path_segment(name)}",
                    timeout_ms=timeout_ms,
                    headers=headers,
                    max_response_bytes=max_response_bytes,
                ),
                {200: IndexDroppedResponse},
            ),
        )

    async def get_stats(
        self,
        name: str,
        *,
        timeout_ms: int | None = None,
        headers: Mapping[str, str] | None = None,
        max_response_bytes: int | None = None,
    ) -> IndexStats:
        return cast(
            IndexStats,
            await self._transport.json(
                Exchange(
                    method="GET",
                    path=f"/indexes/{path_segment(name)}/stats",
                    timeout_ms=timeout_ms,
                    headers=headers,
                    max_response_bytes=max_response_bytes,
                ),
                {200: IndexStats},
            ),
        )

    async def get_partition_stats(
        self,
        name: str,
        *,
        timeout_ms: int | None = None,
        headers: Mapping[str, str] | None = None,
        max_response_bytes: int | None = None,
    ) -> IndexPartitionsResponse:
        return cast(
            IndexPartitionsResponse,
            await self._transport.json(
                Exchange(
                    method="GET",
                    path=f"/indexes/{path_segment(name)}/partitions",
                    timeout_ms=timeout_ms,
                    headers=headers,
                    max_response_bytes=max_response_bytes,
                ),
                {200: IndexPartitionsResponse},
            ),
        )

    async def clear(
        self,
        name: str,
        *,
        timeout_ms: int | None = None,
        headers: Mapping[str, str] | None = None,
        max_response_bytes: int | None = None,
    ) -> IndexClearedResponse:
        return cast(
            IndexClearedResponse,
            await self._transport.json(
                Exchange(
                    method="POST",
                    path=f"/indexes/{path_segment(name)}/_clear",
                    timeout_ms=timeout_ms,
                    headers=headers,
                    max_response_bytes=max_response_bytes,
                ),
                {200: IndexClearedResponse},
            ),
        )

    async def open(
        self,
        name: str,
        *,
        timeout_ms: int | None = None,
        headers: Mapping[str, str] | None = None,
        max_response_bytes: int | None = None,
    ) -> IndexStateResponse:
        return cast(
            IndexStateResponse,
            await self._transport.json(
                Exchange(
                    method="POST",
                    path=f"/indexes/{path_segment(name)}/_open",
                    timeout_ms=timeout_ms,
                    headers=headers,
                    max_response_bytes=max_response_bytes,
                ),
                {200: IndexStateResponse},
            ),
        )

    async def close(
        self,
        name: str,
        *,
        timeout_ms: int | None = None,
        headers: Mapping[str, str] | None = None,
        max_response_bytes: int | None = None,
    ) -> IndexStateResponse:
        return cast(
            IndexStateResponse,
            await self._transport.json(
                Exchange(
                    method="POST",
                    path=f"/indexes/{path_segment(name)}/_close",
                    timeout_ms=timeout_ms,
                    headers=headers,
                    max_response_bytes=max_response_bytes,
                ),
                {200: IndexStateResponse},
            ),
        )

    async def count_documents(
        self,
        name: str,
        *,
        timeout_ms: int | None = None,
        headers: Mapping[str, str] | None = None,
        max_response_bytes: int | None = None,
    ) -> DocumentCountResponse:
        return cast(
            DocumentCountResponse,
            await self._transport.json(
                Exchange(
                    method="GET",
                    path=f"/indexes/{path_segment(name)}/count",
                    timeout_ms=timeout_ms,
                    headers=headers,
                    max_response_bytes=max_response_bytes,
                ),
                {200: DocumentCountResponse},
            ),
        )
