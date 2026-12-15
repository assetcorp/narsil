from __future__ import annotations

from collections.abc import Mapping
from typing import Any, cast

from narsil_client._async_transport import AsyncOperationsBase
from narsil_client._exchange import Exchange, json_body, path_segment
from narsil_client.models import (
    BackupListResponse,
    ClusterAllocationResponse,
    ClusterHealth,
    ClusterTopologyResponse,
    CreateBackupBody,
    ReplicationFactorBody,
    ReplicationFactorResponse,
    RestoreBackupBody,
    TaskRecord,
)


class ClusterOperations(AsyncOperationsBase):
    async def get_cluster_topology(
        self,
        *,
        timeout_ms: int | None = None,
        headers: Mapping[str, str] | None = None,
        max_response_bytes: int | None = None,
    ) -> ClusterTopologyResponse:
        return cast(
            ClusterTopologyResponse,
            await self._transport.json(
                Exchange(
                    method="GET",
                    path="/cluster",
                    timeout_ms=timeout_ms,
                    headers=headers,
                    max_response_bytes=max_response_bytes,
                ),
                {200: ClusterTopologyResponse},
            ),
        )

    async def get_cluster_health(
        self,
        *,
        timeout_ms: int | None = None,
        headers: Mapping[str, str] | None = None,
        max_response_bytes: int | None = None,
    ) -> ClusterHealth:
        return cast(
            ClusterHealth,
            await self._transport.json(
                Exchange(
                    method="GET",
                    path="/cluster/health",
                    timeout_ms=timeout_ms,
                    headers=headers,
                    max_response_bytes=max_response_bytes,
                ),
                {200: ClusterHealth},
            ),
        )

    async def get_metrics(
        self,
        *,
        timeout_ms: int | None = None,
        headers: Mapping[str, str] | None = None,
        max_response_bytes: int | None = None,
    ) -> str:
        return await self._transport.text(
            Exchange(
                method="GET",
                path="/metrics",
                timeout_ms=timeout_ms,
                headers=headers,
                max_response_bytes=max_response_bytes,
            ),
        )

    async def get_index_allocation(
        self,
        name: str,
        *,
        timeout_ms: int | None = None,
        headers: Mapping[str, str] | None = None,
        max_response_bytes: int | None = None,
    ) -> ClusterAllocationResponse:
        return cast(
            ClusterAllocationResponse,
            await self._transport.json(
                Exchange(
                    method="GET",
                    path=f"/indexes/{path_segment(name)}/cluster",
                    timeout_ms=timeout_ms,
                    headers=headers,
                    max_response_bytes=max_response_bytes,
                ),
                {200: ClusterAllocationResponse},
            ),
        )

    async def set_replication_factor(
        self,
        name: str,
        body: ReplicationFactorBody | Mapping[str, Any],
        *,
        timeout_ms: int | None = None,
        headers: Mapping[str, str] | None = None,
        max_response_bytes: int | None = None,
    ) -> ReplicationFactorResponse:
        return cast(
            ReplicationFactorResponse,
            await self._transport.json(
                Exchange(
                    method="PUT",
                    path=f"/indexes/{path_segment(name)}/replication-factor",
                    body=json_body(body),
                    content_type="application/json",
                    timeout_ms=timeout_ms,
                    headers=headers,
                    max_response_bytes=max_response_bytes,
                ),
                {200: ReplicationFactorResponse},
            ),
        )

    async def create_backup(
        self,
        name: str,
        body: CreateBackupBody | Mapping[str, Any],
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
                    path=f"/indexes/{path_segment(name)}/backups",
                    body=json_body(body),
                    content_type="application/json",
                    timeout_ms=timeout_ms,
                    headers=headers,
                    max_response_bytes=max_response_bytes,
                ),
                {202: TaskRecord},
            ),
        )

    async def list_backups(
        self,
        *,
        timeout_ms: int | None = None,
        headers: Mapping[str, str] | None = None,
        max_response_bytes: int | None = None,
    ) -> BackupListResponse:
        return cast(
            BackupListResponse,
            await self._transport.json(
                Exchange(
                    method="GET",
                    path="/backups",
                    timeout_ms=timeout_ms,
                    headers=headers,
                    max_response_bytes=max_response_bytes,
                ),
                {200: BackupListResponse},
            ),
        )

    async def restore_backup(
        self,
        backup: str,
        body: RestoreBackupBody | Mapping[str, Any],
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
                    path=f"/backups/{path_segment(backup)}/_restore",
                    body=json_body(body),
                    content_type="application/json",
                    timeout_ms=timeout_ms,
                    headers=headers,
                    max_response_bytes=max_response_bytes,
                ),
                {202: TaskRecord},
            ),
        )

    async def delete_backup(
        self,
        backup: str,
        *,
        timeout_ms: int | None = None,
        headers: Mapping[str, str] | None = None,
        max_response_bytes: int | None = None,
    ) -> TaskRecord:
        return cast(
            TaskRecord,
            await self._transport.json(
                Exchange(
                    method="DELETE",
                    path=f"/backups/{path_segment(backup)}",
                    timeout_ms=timeout_ms,
                    headers=headers,
                    max_response_bytes=max_response_bytes,
                ),
                {202: TaskRecord},
            ),
        )
