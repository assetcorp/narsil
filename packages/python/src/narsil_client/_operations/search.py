from __future__ import annotations

from collections.abc import Mapping
from typing import Any, cast

from narsil_client._exchange import Exchange, json_body, path_segment
from narsil_client._sync_transport import SyncOperationsBase
from narsil_client.models import (
    HttpMultiQuery,
    HttpMultiResult,
    HttpQueryParams,
    HttpQueryResult,
    PreflightResult,
    SuggestParams,
    SuggestResult,
)


class SearchOperations(SyncOperationsBase):
    def multi_query(
        self,
        body: HttpMultiQuery,
        *,
        timeout_ms: int | None = None,
        headers: Mapping[str, str] | None = None,
        max_response_bytes: int | None = None,
    ) -> HttpMultiResult:
        return cast(
            HttpMultiResult,
            self._transport.json(
                Exchange(
                    method="POST",
                    path="/multi-search",
                    body=json_body(body),
                    content_type="application/json",
                    repeatable=True,
                    timeout_ms=timeout_ms,
                    headers=headers,
                    max_response_bytes=max_response_bytes,
                ),
                {200: HttpMultiResult},
            ),
        )

    def query(
        self,
        name: str,
        body: HttpQueryParams | Mapping[str, Any],
        *,
        timeout_ms: int | None = None,
        headers: Mapping[str, str] | None = None,
        max_response_bytes: int | None = None,
    ) -> HttpQueryResult:
        return cast(
            HttpQueryResult,
            self._transport.json(
                Exchange(
                    method="POST",
                    path=f"/indexes/{path_segment(name)}/search",
                    body=json_body(body),
                    content_type="application/json",
                    repeatable=True,
                    timeout_ms=timeout_ms,
                    headers=headers,
                    max_response_bytes=max_response_bytes,
                ),
                {200: HttpQueryResult},
            ),
        )

    def preflight(
        self,
        name: str,
        body: HttpQueryParams | Mapping[str, Any],
        *,
        timeout_ms: int | None = None,
        headers: Mapping[str, str] | None = None,
        max_response_bytes: int | None = None,
    ) -> PreflightResult:
        return cast(
            PreflightResult,
            self._transport.json(
                Exchange(
                    method="POST",
                    path=f"/indexes/{path_segment(name)}/search/preflight",
                    body=json_body(body),
                    content_type="application/json",
                    repeatable=True,
                    timeout_ms=timeout_ms,
                    headers=headers,
                    max_response_bytes=max_response_bytes,
                ),
                {200: PreflightResult},
            ),
        )

    def suggest(
        self,
        name: str,
        body: SuggestParams | Mapping[str, Any],
        *,
        timeout_ms: int | None = None,
        headers: Mapping[str, str] | None = None,
        max_response_bytes: int | None = None,
    ) -> SuggestResult:
        return cast(
            SuggestResult,
            self._transport.json(
                Exchange(
                    method="POST",
                    path=f"/indexes/{path_segment(name)}/suggest",
                    body=json_body(body),
                    content_type="application/json",
                    repeatable=True,
                    timeout_ms=timeout_ms,
                    headers=headers,
                    max_response_bytes=max_response_bytes,
                ),
                {200: SuggestResult},
            ),
        )
