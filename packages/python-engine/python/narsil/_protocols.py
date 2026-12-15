from __future__ import annotations

from collections.abc import Iterable, Sequence
from typing import Literal, Protocol, runtime_checkable

EmbeddingPurpose = Literal["document", "query"]


@runtime_checkable
class EmbeddingAdapter(Protocol):
    @property
    def dimensions(self) -> int: ...

    def embed(self, text: str, purpose: EmbeddingPurpose) -> Sequence[float]: ...


@runtime_checkable
class RerankAdapter(Protocol):
    def score(self, query: str, documents: Sequence[str]) -> Sequence[float]: ...


@runtime_checkable
class Tokenizer(Protocol):
    def tokenize(self, text: str) -> Iterable[tuple[str, int] | dict[str, str | int]]: ...


@runtime_checkable
class BinaryWriter(Protocol):
    def write(self, data: bytes, /) -> object: ...


@runtime_checkable
class BinaryReader(Protocol):
    def read(self, size: int, /) -> bytes: ...


@runtime_checkable
class PersistenceAdapter(Protocol):
    def save(self, key: str, data: bytes) -> None: ...

    def load(self, key: str) -> bytes | None: ...

    def delete(self, key: str) -> None: ...

    def list(self, prefix: str) -> Sequence[str]: ...
