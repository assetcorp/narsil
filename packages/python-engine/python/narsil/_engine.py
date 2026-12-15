from __future__ import annotations

import atexit
import threading
import traceback
import weakref
from typing import Any

from narsil import _native

_live_engines: weakref.WeakSet[Narsil] = weakref.WeakSet()
_live_engines_lock = threading.Lock()


class Narsil(_native.Narsil):
    __slots__ = ()

    def __init__(self, config: Any = None) -> None:
        with _live_engines_lock:
            _live_engines.add(self)


def _shut_down_live_engines() -> None:
    with _live_engines_lock:
        engines = list(_live_engines)
    for engine in engines:
        try:
            engine.shutdown()
        except Exception as error:
            traceback.print_exception(error)


atexit.register(_shut_down_live_engines)
