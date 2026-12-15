from __future__ import annotations

import time
from collections.abc import Callable, Iterable, Mapping
from types import TracebackType
from typing import Any

import anyio
import httpx
from pydantic import BaseModel

from narsil_client._async_change_feed import AsyncChangeSubscription
from narsil_client._async_operations import AsyncOperations
from narsil_client._async_transport import AsyncTransport
from narsil_client._change_messages import PositionInput
from narsil_client._errors import DOC_NOT_FOUND, NOT_FOUND, TASK_NOT_FOUND, NarsilError
from narsil_client._exchange import Exchange, ndjson, path_segment
from narsil_client._helpers import (
    DEFAULT_TASK_POLL_INTERVAL_MS,
    batch_body,
    expect_import_result,
    expect_task,
    is_terminal,
    poll_settings,
    progress_key,
    task_gone,
    task_still_running,
)
from narsil_client._transport_core import build_settings
from narsil_client.models import AnyDocument, BatchResponse, ImportResult, TaskRecord


class AsyncNarsilClient(AsyncOperations):
    def __init__(
        self,
        url: str | list[str] | tuple[str, ...],
        *,
        api_key: str | None = None,
        headers: Mapping[str, str] | None = None,
        timeout_ms: int | None = None,
        max_response_bytes: int | None = None,
        url_skip_ms: int | None = None,
        max_url_skip_ms: int | None = None,
        http_client: httpx.AsyncClient | None = None,
    ) -> None:
        settings = build_settings(url, api_key, headers, timeout_ms, max_response_bytes)
        self._transport = AsyncTransport(settings, url_skip_ms, max_url_skip_ms, http_client)
        self._capabilities: frozenset[str] | None = None

    async def close_connections(self) -> None:
        await self._transport.aclose()

    async def __aenter__(self) -> AsyncNarsilClient:
        return self

    async def __aexit__(
        self,
        exc_type: type[BaseException] | None,
        exc: BaseException | None,
        traceback: TracebackType | None,
    ) -> None:
        await self.close_connections()

    async def get(
        self,
        name: str,
        id: str,
        *,
        vectors: bool | None = None,
        timeout_ms: int | None = None,
        headers: Mapping[str, str] | None = None,
        max_response_bytes: int | None = None,
    ) -> AnyDocument | None:
        try:
            answer = await super().get(
                name,
                id,
                vectors=None if vectors is None else ("true" if vectors else "false"),
                timeout_ms=timeout_ms,
                headers=headers,
                max_response_bytes=max_response_bytes,
            )
        except NarsilError as error:
            if error.code == DOC_NOT_FOUND:
                return None
            raise
        return answer.document

    async def get_task(
        self,
        id: str,
        *,
        timeout_ms: int | None = None,
        headers: Mapping[str, str] | None = None,
        max_response_bytes: int | None = None,
    ) -> TaskRecord | None:
        try:
            return await super().get_task(
                id, timeout_ms=timeout_ms, headers=headers, max_response_bytes=max_response_bytes
            )
        except NarsilError as error:
            if error.code == TASK_NOT_FOUND:
                return None
            raise

    async def is_alive(
        self,
        *,
        timeout_ms: int | None = None,
        headers: Mapping[str, str] | None = None,
        max_response_bytes: int | None = None,
    ) -> bool:
        exchange = Exchange(
            "GET", "/livez", timeout_ms=timeout_ms, headers=headers, max_response_bytes=max_response_bytes
        )
        return await self._transport.probe(exchange) == 200

    async def is_ready(
        self,
        *,
        timeout_ms: int | None = None,
        headers: Mapping[str, str] | None = None,
        max_response_bytes: int | None = None,
    ) -> bool:
        exchange = Exchange(
            "GET", "/readyz", timeout_ms=timeout_ms, headers=headers, max_response_bytes=max_response_bytes
        )
        return await self._transport.probe(exchange) == 200

    async def supports(self, capability: str) -> bool:
        if self._capabilities is None:
            try:
                announced = frozenset((await self.capabilities()).capabilities)
            except NarsilError as error:
                if error.code != NOT_FOUND:
                    raise
                announced = frozenset()
            self._capabilities = announced
        return capability in self._capabilities

    async def wait_for_task(
        self,
        task_id: str,
        *,
        poll_interval_ms: int = DEFAULT_TASK_POLL_INTERVAL_MS,
        wait_timeout_ms: int = 0,
        on_progress: Callable[[TaskRecord], None] | None = None,
        timeout_ms: int | None = None,
        headers: Mapping[str, str] | None = None,
    ) -> TaskRecord:
        interval, limit = poll_settings(poll_interval_ms, wait_timeout_ms)
        started = time.monotonic()
        reported: str | None = None
        while True:
            record = await self.get_task(task_id, timeout_ms=timeout_ms, headers=headers)
            if record is None:
                raise task_gone(task_id)
            key = progress_key(record)
            if key != reported:
                reported = key
                if on_progress is not None:
                    on_progress(record)
            if is_terminal(record):
                return record
            if limit > 0 and time.monotonic() - started >= limit:
                raise task_still_running(task_id, wait_timeout_ms, record)
            await anyio.sleep(interval)

    async def import_documents(
        self,
        name: str,
        documents: Iterable[Mapping[str, Any] | BaseModel] | str | bytes,
        *,
        timeout_ms: int | None = None,
        headers: Mapping[str, str] | None = None,
    ) -> ImportResult:
        answer = await self.import_ndjson(name, ndjson(documents), timeout_ms=timeout_ms, headers=headers)
        return expect_import_result(answer, f"/indexes/{path_segment(name)}/documents/_import")

    async def start_import(
        self,
        name: str,
        documents: Iterable[Mapping[str, Any] | BaseModel] | str | bytes,
        *,
        timeout_ms: int | None = None,
        headers: Mapping[str, str] | None = None,
    ) -> TaskRecord:
        answer = await self.import_ndjson(
            name, ndjson(documents), async_="true", timeout_ms=timeout_ms, headers=headers
        )
        return expect_task(answer, f"/indexes/{path_segment(name)}/documents/_import")

    async def insert_batch(
        self,
        name: str,
        documents: Iterable[Mapping[str, Any] | BaseModel],
        options: BaseModel | Mapping[str, Any] | None = None,
        *,
        timeout_ms: int | None = None,
        headers: Mapping[str, str] | None = None,
    ) -> BatchResponse:
        body = batch_body("insert", "documents", documents, options)
        return await self.write_batch(name, body, timeout_ms=timeout_ms, headers=headers)

    async def update_batch(
        self,
        name: str,
        updates: Iterable[Mapping[str, Any] | BaseModel],
        options: BaseModel | Mapping[str, Any] | None = None,
        *,
        timeout_ms: int | None = None,
        headers: Mapping[str, str] | None = None,
    ) -> BatchResponse:
        body = batch_body("update", "updates", updates, options)
        return await self.write_batch(name, body, timeout_ms=timeout_ms, headers=headers)

    def follow_changes(
        self,
        name: str,
        *,
        epoch: str | None = None,
        positions: Iterable[PositionInput] | None = None,
        filter: BaseModel | Mapping[str, Any] | None = None,
        credential: str | None = None,
        max_message_bytes: int | None = None,
    ) -> AsyncChangeSubscription:
        return AsyncChangeSubscription(
            self._transport.core,
            name,
            epoch=epoch,
            positions=positions,
            filter=filter,
            credential=credential,
            max_message_bytes=max_message_bytes,
        )

    async def remove_batch(
        self,
        name: str,
        doc_ids: Iterable[str],
        options: BaseModel | Mapping[str, Any] | None = None,
        *,
        timeout_ms: int | None = None,
        headers: Mapping[str, str] | None = None,
    ) -> BatchResponse:
        body = batch_body("delete", "docIds", doc_ids, options)
        return await self.write_batch(name, body, timeout_ms=timeout_ms, headers=headers)
