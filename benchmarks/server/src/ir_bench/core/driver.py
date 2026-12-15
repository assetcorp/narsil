from __future__ import annotations

from typing import Iterable, Protocol, runtime_checkable

from .types import ImportResult, SearchResponse, ServerTimeSource, VectorDoc, VectorIndexParams


@runtime_checkable
class EngineDriver(Protocol):
    name: str
    run_tag: str
    keyword_setup: str
    server_time: ServerTimeSource

    def wait_until_ready(self) -> None: ...

    def drop_index(self, index: str) -> None: ...

    def create_index(self, index: str) -> None: ...

    def import_documents(
        self, index: str, documents: Iterable[tuple[str, str]], batch_size: int, clients: int
    ) -> ImportResult: ...

    def count(self, index: str) -> int: ...

    def search(self, index: str, term: str, limit: int) -> SearchResponse: ...

    def index_stats(self, index: str) -> dict | None: ...

    def build_identity(self) -> dict | None:
        ...

    def close(self) -> None: ...


@runtime_checkable
class VectorDriver(Protocol):
    name: str
    run_tag: str
    vector_setup: str
    hybrid_setup: str

    def create_vector_index(self, index: str, params: VectorIndexParams) -> None: ...

    def import_vectors(
        self, index: str, documents: Iterable[VectorDoc], batch_size: int, clients: int
    ) -> ImportResult: ...

    def build_vectors(self, index: str) -> None: ...

    def vector_search(self, index: str, vector: list[float], limit: int, ef: int | None) -> SearchResponse: ...

    def hybrid_search(
        self, index: str, term: str, vector: list[float], limit: int, ef: int | None
    ) -> SearchResponse: ...
