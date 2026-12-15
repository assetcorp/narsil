from __future__ import annotations


class NarsilError(Exception):
    code: str
    message: str

    def __init__(self, code: str, message: str) -> None:
        super().__init__(code, message)
        self.code = code
        self.message = message

    def __str__(self) -> str:
        return f"{self.code}: {self.message}"

    def __repr__(self) -> str:
        return f"NarsilError({self.code!r}, {self.message!r})"

    def __reduce__(self) -> tuple[type[NarsilError], tuple[str, str]]:
        return (NarsilError, (self.code, self.message))
