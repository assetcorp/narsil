from __future__ import annotations

from collections.abc import Mapping
from typing import Any, cast

from narsil_client._async_transport import AsyncOperationsBase
from narsil_client._exchange import Exchange, json_body, path_segment
from narsil_client.models import ChangesSetting, ChangesStatus, OkResponse


class ChangesOperations(AsyncOperationsBase):
    async def get_changes(
        self,
        name: str,
        *,
        timeout_ms: int | None = None,
        headers: Mapping[str, str] | None = None,
        max_response_bytes: int | None = None,
    ) -> ChangesStatus:
        return cast(
            ChangesStatus,
            await self._transport.json(
                Exchange(
                    method="GET",
                    path=f"/indexes/{path_segment(name)}/changes",
                    timeout_ms=timeout_ms,
                    headers=headers,
                    max_response_bytes=max_response_bytes,
                ),
                {200: ChangesStatus},
            ),
        )

    async def update_changes(
        self,
        name: str,
        body: ChangesSetting | Mapping[str, Any],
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
                    path=f"/indexes/{path_segment(name)}/changes",
                    body=json_body(body),
                    content_type="application/json",
                    timeout_ms=timeout_ms,
                    headers=headers,
                    max_response_bytes=max_response_bytes,
                ),
                {200: OkResponse},
            ),
        )
