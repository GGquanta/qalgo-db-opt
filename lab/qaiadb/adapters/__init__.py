"""数据库适配器：只负责 hint 方言、计划读取和执行计时。"""

from __future__ import annotations

from dataclasses import dataclass, field


@dataclass
class ExecResult:
    planning_ms: float | None
    exec_ms: float | None
    plan_text: str
    notices: list[str] = field(default_factory=list)
    timed_out: bool = False
    error: str = ""


class EngineAdapter:
    name = "base"

    def hint_leading(self, aliases: list[str]) -> str:
        raise NotImplementedError

    def hint_rows(self, alias_cards: list[tuple[str, float]]) -> str:
        raise NotImplementedError

    def explain(self, sql: str) -> str:
        raise NotImplementedError

    def execute(self, sql: str, timeout_ms: int) -> ExecResult:
        raise NotImplementedError

    def close(self) -> None:
        return None
