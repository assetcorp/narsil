from __future__ import annotations

import math
from dataclasses import dataclass

import numpy as np

KEYWORD = "keyword"
VECTOR = "vector"
HYBRID = "hybrid"
TRACKS = (KEYWORD, VECTOR, HYBRID)

EQUAL_PRECISION = "equal-precision"
BEST_CONFIG = "best-config"
VECTOR_PROFILES = (EQUAL_PRECISION, BEST_CONFIG)
FULL_FLOAT = "full float"

GRAPH_BUILD_TIMEOUT_SECONDS = 4 * 60 * 60

FLOATING_MS = "floating-millisecond"
INTEGER_MS = "integer-millisecond"
NOT_AVAILABLE = "not-available"
SERVER_TIME_RESOLUTIONS = (FLOATING_MS, INTEGER_MS, NOT_AVAILABLE)


class EngineError(RuntimeError):
    def __init__(self, message: str, status_code: int | None = None) -> None:
        super().__init__(message)
        self.status_code = status_code


@dataclass(frozen=True)
class ServerTimeSource:
    source: str
    resolution: str


SERVER_TIME_UNAVAILABLE = ServerTimeSource(source="client round-trip only", resolution=NOT_AVAILABLE)


def coerce_server_ms(value: object, scale: float = 1.0) -> float | None:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    millis = float(value) * scale
    if not math.isfinite(millis) or millis < 0.0:
        return None
    return millis


@dataclass(frozen=True)
class Hit:
    doc_id: str
    score: float


@dataclass(frozen=True)
class SearchResponse:
    hits: list[Hit]
    count: int
    server_elapsed_ms: float | None


@dataclass(frozen=True)
class ImportResult:
    submitted: int
    indexed: int


@dataclass(frozen=True)
class VectorIndexParams:
    dims: int
    metric: str
    m: int
    ef_construction: int
    profile: str = EQUAL_PRECISION


@dataclass(frozen=True)
class VectorDoc:
    doc_id: str
    text: str
    vector: np.ndarray
