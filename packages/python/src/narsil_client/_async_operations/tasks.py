from __future__ import annotations

from collections.abc import Mapping
from typing import cast

from narsil_client._async_transport import AsyncOperationsBase
from narsil_client._exchange import Exchange, path_segment, query_list, query_value
from narsil_client.models import TaskListPage, TaskRecord, TaskStatus, TaskType


class TasksOperations(AsyncOperationsBase):
    async def list_tasks(
        self,
        *,
        index_name: str | None = None,
        type: list[TaskType] | None = None,
        status: list[TaskStatus] | None = None,
        from_: int | float | None = None,
        limit: int | float | None = None,
        timeout_ms: int | None = None,
        headers: Mapping[str, str] | None = None,
        max_response_bytes: int | None = None,
    ) -> TaskListPage:
        return cast(
            TaskListPage,
            await self._transport.json(
                Exchange(
                    method="GET",
                    path="/tasks",
                    query={
                        "indexName": query_value(index_name),
                        "type": query_list(type),
                        "status": query_list(status),
                        "from": query_value(from_),
                        "limit": query_value(limit),
                    },
                    timeout_ms=timeout_ms,
                    headers=headers,
                    max_response_bytes=max_response_bytes,
                ),
                {200: TaskListPage},
            ),
        )

    async def get_task(
        self,
        id: str,
        *,
        timeout_ms: int | None = None,
        headers: Mapping[str, str] | None = None,
        max_response_bytes: int | None = None,
    ) -> TaskRecord:
        return cast(
            TaskRecord,
            await self._transport.json(
                Exchange(
                    method="GET",
                    path=f"/tasks/{path_segment(id)}",
                    timeout_ms=timeout_ms,
                    headers=headers,
                    max_response_bytes=max_response_bytes,
                ),
                {200: TaskRecord},
            ),
        )

    async def cancel_task(
        self,
        id: str,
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
                    path=f"/tasks/{path_segment(id)}/_cancel",
                    timeout_ms=timeout_ms,
                    headers=headers,
                    max_response_bytes=max_response_bytes,
                ),
                {202: TaskRecord},
            ),
        )
