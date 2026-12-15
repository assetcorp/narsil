from __future__ import annotations

from collections.abc import Mapping
from typing import Any, cast

from narsil_client._async_transport import AsyncOperationsBase
from narsil_client._exchange import Exchange, json_body, path_segment, query_value
from narsil_client.models import (
    ManualQuerySuggestion,
    ManualSuggestionResponse,
    OkResponse,
    QueryBansBody,
    QuerySuggestionsPreview,
    QuerySuggestionsSetting,
    QuerySuggestionsStatus,
    RecordQueryBody,
    RecordQueryResult,
    RemoveQueryBody,
    RemoveQueryResponse,
    TaskRecord,
)


class QuerySuggestionsOperations(AsyncOperationsBase):
    async def query_suggestions_status(
        self,
        name: str,
        *,
        timeout_ms: int | None = None,
        headers: Mapping[str, str] | None = None,
        max_response_bytes: int | None = None,
    ) -> QuerySuggestionsStatus:
        return cast(
            QuerySuggestionsStatus,
            await self._transport.json(
                Exchange(
                    method="GET",
                    path=f"/indexes/{path_segment(name)}/query-suggestions",
                    timeout_ms=timeout_ms,
                    headers=headers,
                    max_response_bytes=max_response_bytes,
                ),
                {200: QuerySuggestionsStatus},
            ),
        )

    async def update_query_suggestions(
        self,
        name: str,
        body: QuerySuggestionsSetting | Mapping[str, Any],
        *,
        timeout_ms: int | None = None,
        headers: Mapping[str, str] | None = None,
        max_response_bytes: int | None = None,
    ) -> OkResponse:
        return cast(
            OkResponse,
            await self._transport.json(
                Exchange(
                    method="PUT",
                    path=f"/indexes/{path_segment(name)}/query-suggestions",
                    body=json_body(body),
                    content_type="application/json",
                    timeout_ms=timeout_ms,
                    headers=headers,
                    max_response_bytes=max_response_bytes,
                ),
                {200: OkResponse},
            ),
        )

    async def record_query(
        self,
        name: str,
        body: RecordQueryBody | Mapping[str, Any],
        *,
        timeout_ms: int | None = None,
        headers: Mapping[str, str] | None = None,
        max_response_bytes: int | None = None,
    ) -> RecordQueryResult:
        return cast(
            RecordQueryResult,
            await self._transport.json(
                Exchange(
                    method="POST",
                    path=f"/indexes/{path_segment(name)}/query-suggestions/record",
                    body=json_body(body),
                    content_type="application/json",
                    timeout_ms=timeout_ms,
                    headers=headers,
                    max_response_bytes=max_response_bytes,
                ),
                {200: RecordQueryResult},
            ),
        )

    async def build_query_suggestions(
        self,
        name: str,
        *,
        timeout_ms: int | None = None,
        headers: Mapping[str, str] | None = None,
        max_response_bytes: int | None = None,
    ) -> TaskRecord:
        return cast(
            TaskRecord,
            await self._transport.json(
                Exchange(
                    method="POST",
                    path=f"/indexes/{path_segment(name)}/query-suggestions/build",
                    timeout_ms=timeout_ms,
                    headers=headers,
                    max_response_bytes=max_response_bytes,
                ),
                {202: TaskRecord},
            ),
        )

    async def preview_query_suggestions(
        self,
        name: str,
        *,
        limit: int | float | None = None,
        timeout_ms: int | None = None,
        headers: Mapping[str, str] | None = None,
        max_response_bytes: int | None = None,
    ) -> QuerySuggestionsPreview:
        return cast(
            QuerySuggestionsPreview,
            await self._transport.json(
                Exchange(
                    method="GET",
                    path=f"/indexes/{path_segment(name)}/query-suggestions/preview",
                    query={"limit": query_value(limit)},
                    timeout_ms=timeout_ms,
                    headers=headers,
                    max_response_bytes=max_response_bytes,
                ),
                {200: QuerySuggestionsPreview},
            ),
        )

    async def read_query_bans(
        self,
        name: str,
        *,
        timeout_ms: int | None = None,
        headers: Mapping[str, str] | None = None,
        max_response_bytes: int | None = None,
    ) -> QueryBansBody:
        return cast(
            QueryBansBody,
            await self._transport.json(
                Exchange(
                    method="GET",
                    path=f"/indexes/{path_segment(name)}/query-suggestions/bans",
                    timeout_ms=timeout_ms,
                    headers=headers,
                    max_response_bytes=max_response_bytes,
                ),
                {200: QueryBansBody},
            ),
        )

    async def replace_query_bans(
        self,
        name: str,
        body: QueryBansBody | Mapping[str, Any],
        *,
        timeout_ms: int | None = None,
        headers: Mapping[str, str] | None = None,
        max_response_bytes: int | None = None,
    ) -> QueryBansBody:
        return cast(
            QueryBansBody,
            await self._transport.json(
                Exchange(
                    method="PUT",
                    path=f"/indexes/{path_segment(name)}/query-suggestions/bans",
                    body=json_body(body),
                    content_type="application/json",
                    timeout_ms=timeout_ms,
                    headers=headers,
                    max_response_bytes=max_response_bytes,
                ),
                {200: QueryBansBody},
            ),
        )

    async def remove_query(
        self,
        name: str,
        body: RemoveQueryBody | Mapping[str, Any],
        *,
        timeout_ms: int | None = None,
        headers: Mapping[str, str] | None = None,
        max_response_bytes: int | None = None,
    ) -> RemoveQueryResponse:
        return cast(
            RemoveQueryResponse,
            await self._transport.json(
                Exchange(
                    method="POST",
                    path=f"/indexes/{path_segment(name)}/query-suggestions/remove",
                    body=json_body(body),
                    content_type="application/json",
                    timeout_ms=timeout_ms,
                    headers=headers,
                    max_response_bytes=max_response_bytes,
                ),
                {200: RemoveQueryResponse},
            ),
        )

    async def add_manual_suggestion(
        self,
        name: str,
        body: ManualQuerySuggestion | Mapping[str, Any],
        *,
        timeout_ms: int | None = None,
        headers: Mapping[str, str] | None = None,
        max_response_bytes: int | None = None,
    ) -> ManualSuggestionResponse:
        return cast(
            ManualSuggestionResponse,
            await self._transport.json(
                Exchange(
                    method="POST",
                    path=f"/indexes/{path_segment(name)}/query-suggestions/manual",
                    body=json_body(body),
                    content_type="application/json",
                    timeout_ms=timeout_ms,
                    headers=headers,
                    max_response_bytes=max_response_bytes,
                ),
                {200: ManualSuggestionResponse},
            ),
        )
