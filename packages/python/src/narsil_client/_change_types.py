from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Literal, TypeAlias

ChangeType: TypeAlias = Literal["put", "insert", "update", "remove"]
ResyncReason: TypeAlias = Literal["epoch", "history", "ahead"]


@dataclass(frozen=True, slots=True)
class ChangePosition:
    partition_id: int
    seq_no: int

    def to_wire(self) -> dict[str, int]:
        return {"partitionId": self.partition_id, "seqNo": self.seq_no}


@dataclass(frozen=True, slots=True)
class Change:
    seq_no: int
    type: ChangeType
    document_id: str
    document: dict[str, Any] | None
    previous_document: dict[str, Any] | None


@dataclass(frozen=True, slots=True)
class ChangesSubscribed:
    epoch: str
    partition_count: int
    positions: tuple[ChangePosition, ...]
    heads: tuple[ChangePosition, ...]
    bytes_behind: int
    window_bytes: int
    previous_document: bool
    vector_fields: tuple[str, ...]
    type: Literal["subscribed"] = field(default="subscribed", init=False)


@dataclass(frozen=True, slots=True)
class ChangesBatch:
    partition_id: int
    changes: tuple[Change, ...]
    scanned_seq_no: int
    type: Literal["changes"] = field(default="changes", init=False)

    @property
    def position(self) -> ChangePosition:
        return ChangePosition(self.partition_id, self.scanned_seq_no)


@dataclass(frozen=True, slots=True)
class ChangesResync:
    reason: ResyncReason
    type: Literal["resync"] = field(default="resync", init=False)


ChangesEvent: TypeAlias = ChangesSubscribed | ChangesBatch | ChangesResync
