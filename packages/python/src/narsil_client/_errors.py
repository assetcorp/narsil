from __future__ import annotations

import json
from collections.abc import Mapping
from typing import Any, Final


class ClientErrorCodes:
    CLIENT_CONNECTION_FAILED: Final = "CLIENT_CONNECTION_FAILED"
    CLIENT_REQUEST_TIMEOUT: Final = "CLIENT_REQUEST_TIMEOUT"
    CLIENT_INVALID_RESPONSE: Final = "CLIENT_INVALID_RESPONSE"
    CLIENT_TASK_TIMEOUT: Final = "CLIENT_TASK_TIMEOUT"


NODE_NOT_READY: Final = "NODE_NOT_READY"
DOC_NOT_FOUND: Final = "DOC_NOT_FOUND"
TASK_NOT_FOUND: Final = "TASK_NOT_FOUND"
NOT_FOUND: Final = "NOT_FOUND"
CONFIG_INVALID: Final = "CONFIG_INVALID"
CHANGES_INVALID_POSITIONS: Final = "CHANGES_INVALID_POSITIONS"
CHANGES_NOT_ENABLED: Final = "CHANGES_NOT_ENABLED"


class NarsilError(Exception):
    code: str
    message: str
    details: dict[str, Any]

    def __init__(self, code: str, message: str, details: Mapping[str, Any] | None = None) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.details = dict(details or {})

    @property
    def status(self) -> int | None:
        status = self.details.get("status")
        return status if isinstance(status, int) else None

    def __str__(self) -> str:
        return f"{self.code}: {self.message}"

    def __repr__(self) -> str:
        return f"NarsilError(code={self.code!r}, message={self.message!r}, details={self.details!r})"


def invalid_response(message: str, details: Mapping[str, Any]) -> NarsilError:
    return NarsilError(ClientErrorCodes.CLIENT_INVALID_RESPONSE, message, details)


def envelope_of(text: bytes) -> dict[str, Any] | None:
    try:
        payload = json.loads(text)
    except (ValueError, UnicodeDecodeError):
        return None
    if not isinstance(payload, dict):
        return None
    envelope = payload.get("error")
    if not isinstance(envelope, dict):
        return None
    if not isinstance(envelope.get("code"), str) or not isinstance(envelope.get("message"), str):
        return None
    return envelope


def envelope_code(text: bytes) -> str | None:
    envelope = envelope_of(text)
    return None if envelope is None else str(envelope["code"])


def error_from_body(status: int, text: bytes, url: str) -> NarsilError:
    envelope = envelope_of(text)
    if envelope is None:
        return invalid_response(
            f"The server answered HTTP {status} without a Narsil error envelope",
            {"url": url, "status": status},
        )
    details = envelope.get("details")
    merged = {**details} if isinstance(details, dict) else {}
    merged["status"] = status
    return NarsilError(str(envelope["code"]), str(envelope["message"]), merged)
