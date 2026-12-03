"""QAIA 参与比例。不改原来的一半线和 100 毫秒门槛。"""

from __future__ import annotations

MIN_DEFAULT_MS = 10.0
MIN_SPEED = 0.8
MAX_EXEC_MS = 300_000.0


def speed_ratio(default_ms: float | None, exec_ms: float | None) -> float | None:
    if default_ms is None or exec_ms is None or default_ms <= 0 or exec_ms <= 0:
        return None
    return default_ms / exec_ms


def participates(
    default_ms: float | None,
    exec_ms: float | None,
    *,
    hint_ok: bool,
    timed_out: bool,
    same_result: bool,
    same_goo: bool,
) -> bool:
    """默认不低于 10 毫秒，提示和签名成立，顺序不同于贪心，速度至少是默认的 80%。"""
    if timed_out or not hint_ok or not same_result or same_goo:
        return False
    if default_ms is None or exec_ms is None:
        return False
    if default_ms < MIN_DEFAULT_MS or exec_ms <= 0 or exec_ms > MAX_EXEC_MS:
        return False
    ratio = speed_ratio(default_ms, exec_ms)
    return ratio is not None and ratio >= MIN_SPEED
