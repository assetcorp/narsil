from __future__ import annotations

from collections.abc import Mapping
from typing import Annotated, Any, Literal, cast

from narsil_client._async_transport import AsyncOperationsBase
from narsil_client._exchange import AsyncUpload, Exchange, json_body, path_segment, query_value
from narsil_client._model import OPEN_ENUM
from narsil_client.models import (
    BatchBody,
    BatchResponse,
    DocumentBody,
    DocumentExistsResponse,
    DocumentIdResponse,
    DocumentPutResponse,
    DocumentRemovedResponse,
    DocumentResponse,
    ImportResult,
    InsertBody,
    ListParams,
    ListResult,
    MultiGetBody,
    MultiGetResponse,
    OkResponse,
    TaskRecord,
)


class DocumentsOperations(AsyncOperationsBase):
    async def insert(
        self,
        name: str,
        body: InsertBody | Mapping[str, Any],
        *,
        timeout_ms: int | None = None,
        headers: Mapping[str, str] | None = None,
        max_response_bytes: int | None = None,
    ) -> DocumentIdResponse:
        return cast(
            DocumentIdResponse,
            await self._transport.json(
                Exchange(
                    method="POST",
                    path=f"/indexes/{path_segment(name)}/documents",
                    body=json_body(body),
                    content_type="application/json",
                    timeout_ms=timeout_ms,
                    headers=headers,
                    max_response_bytes=max_response_bytes,
                ),
                {201: DocumentIdResponse},
            ),
        )

    async def write_batch(
        self,
        name: str,
        body: BatchBody | Mapping[str, Any],
        *,
        timeout_ms: int | None = None,
        headers: Mapping[str, str] | None = None,
        max_response_bytes: int | None = None,
    ) -> BatchResponse:
        return cast(
            BatchResponse,
            await self._transport.json(
                Exchange(
                    method="POST",
                    path=f"/indexes/{path_segment(name)}/documents/_batch",
                    body=json_body(body),
                    content_type="application/json",
                    timeout_ms=timeout_ms,
                    headers=headers,
                    max_response_bytes=max_response_bytes,
                ),
                {200: BatchResponse},
            ),
        )

    async def list_documents(
        self,
        name: str,
        body: ListParams | Mapping[str, Any],
        *,
        timeout_ms: int | None = None,
        headers: Mapping[str, str] | None = None,
        max_response_bytes: int | None = None,
    ) -> ListResult:
        return cast(
            ListResult,
            await self._transport.json(
                Exchange(
                    method="POST",
                    path=f"/indexes/{path_segment(name)}/documents/_list",
                    body=json_body(body),
                    content_type="application/json",
                    repeatable=True,
                    timeout_ms=timeout_ms,
                    headers=headers,
                    max_response_bytes=max_response_bytes,
                ),
                {200: ListResult},
            ),
        )

    async def get_multiple(
        self,
        name: str,
        body: MultiGetBody | Mapping[str, Any],
        *,
        timeout_ms: int | None = None,
        headers: Mapping[str, str] | None = None,
        max_response_bytes: int | None = None,
    ) -> MultiGetResponse:
        return cast(
            MultiGetResponse,
            await self._transport.json(
                Exchange(
                    method="POST",
                    path=f"/indexes/{path_segment(name)}/documents/_multi-get",
                    body=json_body(body),
                    content_type="application/json",
                    repeatable=True,
                    timeout_ms=timeout_ms,
                    headers=headers,
                    max_response_bytes=max_response_bytes,
                ),
                {200: MultiGetResponse},
            ),
        )

    async def import_ndjson(
        self,
        name: str,
        body: AsyncUpload,
        *,
        async_: Annotated[Literal["true", "false"], OPEN_ENUM] | None = None,
        timeout_ms: int | None = None,
        headers: Mapping[str, str] | None = None,
        max_response_bytes: int | None = None,
    ) -> ImportResult | TaskRecord:
        return cast(
            ImportResult | TaskRecord,
            await self._transport.json(
                Exchange(
                    method="POST",
                    path=f"/indexes/{path_segment(name)}/documents/_import",
                    query={"async": query_value(async_)},
                    body=body,
                    content_type="application/x-ndjson",
                    carries_corpus=True,
                    timeout_ms=timeout_ms,
                    headers=headers,
                    max_response_bytes=max_response_bytes,
                ),
                {200: ImportResult, 202: TaskRecord},
            ),
        )

    async def wait_for_writes(
        self,
        name: str,
        *,
        timeout_ms: int | None = None,
        headers: Mapping[str, str] | None = None,
        max_response_bytes: int | None = None,
    ) -> OkResponse:
        return cast(
            OkResponse,
            await self._transport.json(
                Exchange(
                    method="POST",
                    path=f"/indexes/{path_segment(name)}/_wait-for-writes",
                    timeout_ms=timeout_ms,
                    headers=headers,
                    max_response_bytes=max_response_bytes,
                ),
                {200: OkResponse},
            ),
        )

    async def get(
        self,
        name: str,
        id: str,
        *,
        vectors: Annotated[Literal["true", "false"], OPEN_ENUM] | None = None,
        timeout_ms: int | None = None,
        headers: Mapping[str, str] | None = None,
        max_response_bytes: int | None = None,
    ) -> DocumentResponse:
        return cast(
            DocumentResponse,
            await self._transport.json(
                Exchange(
                    method="GET",
                    path=f"/indexes/{path_segment(name)}/documents/{path_segment(id)}",
                    query={"vectors": query_value(vectors)},
                    timeout_ms=timeout_ms,
                    headers=headers,
                    max_response_bytes=max_response_bytes,
                ),
                {200: DocumentResponse},
            ),
        )

    async def put(
        self,
        name: str,
        id: str,
        body: DocumentBody | Mapping[str, Any],
        *,
        timeout_ms: int | None = None,
        headers: Mapping[str, str] | None = None,
        max_response_bytes: int | None = None,
    ) -> DocumentPutResponse:
        return cast(
            DocumentPutResponse,
            await self._transport.json(
                Exchange(
                    method="PUT",
                    path=f"/indexes/{path_segment(name)}/documents/{path_segment(id)}",
                    body=json_body(body),
                    content_type="application/json",
                    timeout_ms=timeout_ms,
                    headers=headers,
                    max_response_bytes=max_response_bytes,
                ),
                {200: DocumentPutResponse, 201: DocumentPutResponse},
            ),
        )

    async def update(
        self,
        name: str,
        id: str,
        body: DocumentBody | Mapping[str, Any],
        *,
        timeout_ms: int | None = None,
        headers: Mapping[str, str] | None = None,
        max_response_bytes: int | None = None,
    ) -> DocumentIdResponse:
        return cast(
            DocumentIdResponse,
            await self._transport.json(
                Exchange(
                    method="PATCH",
                    path=f"/indexes/{path_segment(name)}/documents/{path_segment(id)}",
                    body=json_body(body),
                    content_type="application/json",
                    timeout_ms=timeout_ms,
                    headers=headers,
                    max_response_bytes=max_response_bytes,
                ),
                {200: DocumentIdResponse},
            ),
        )

    async def remove(
        self,
        name: str,
        id: str,
        *,
        wait: Annotated[Literal["true", "false"], OPEN_ENUM] | None = None,
        timeout_ms: int | None = None,
        headers: Mapping[str, str] | None = None,
        max_response_bytes: int | None = None,
    ) -> DocumentRemovedResponse:
        return cast(
            DocumentRemovedResponse,
            await self._transport.json(
                Exchange(
                    method="DELETE",
                    path=f"/indexes/{path_segment(name)}/documents/{path_segment(id)}",
                    query={"wait": query_value(wait)},
                    timeout_ms=timeout_ms,
                    headers=headers,
                    max_response_bytes=max_response_bytes,
                ),
                {200: DocumentRemovedResponse},
            ),
        )

    async def has(
        self,
        name: str,
        id: str,
        *,
        timeout_ms: int | None = None,
        headers: Mapping[str, str] | None = None,
        max_response_bytes: int | None = None,
    ) -> DocumentExistsResponse:
        return cast(
            DocumentExistsResponse,
            await self._transport.json(
                Exchange(
                    method="GET",
                    path=f"/indexes/{path_segment(name)}/documents/{path_segment(id)}/_exists",
                    timeout_ms=timeout_ms,
                    headers=headers,
                    max_response_bytes=max_response_bytes,
                ),
                {200: DocumentExistsResponse},
            ),
        )
