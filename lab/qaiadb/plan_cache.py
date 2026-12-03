"""计划缓存：只收录提示生效且执行时间不超过默认计划一半的 QAIA 候选。"""

from __future__ import annotations

import json
from pathlib import Path

QAIA_PREFIXES = ("dense_simcim", "dense_bsb", "dense_dsb", "qdbo_simcim")
SPEED_LIMIT = 2.0


def is_qaia(method: str) -> bool:
    return method.startswith(QAIA_PREFIXES)


def admit(hint_ok: bool, default_ms: float | None, candidate_ms: float | None, timed_out: bool) -> bool:
    if not hint_ok or timed_out:
        return False
    if default_ms is None or candidate_ms is None:
        return False
    if candidate_ms <= 0 or default_ms <= 0:
        return False
    if candidate_ms > 300_000:
        return False
    return candidate_ms * SPEED_LIMIT <= default_ms


def reuse_count(solver_ms: float | None, default_ms: float, candidate_ms: float) -> float | None:
    saved = default_ms - candidate_ms
    if solver_ms is None or saved <= 0:
        return None
    return solver_ms / saved


class PlanCache:
    def __init__(self, path: Path):
        self.path = path
        self.rows: list[dict] = []
        if path.is_file():
            for line in path.read_text(encoding="utf-8").splitlines():
                if line.strip():
                    self.rows.append(json.loads(line))

    def key(self, row: dict) -> tuple:
        return (row["benchmark"], row["query"], row["method"], row["seed"], row["stats_version"])

    def lookup(self, benchmark: str, query: str, method: str, seed: int, stats_version: str) -> dict | None:
        want = (benchmark, query, method, seed, stats_version)
        for row in self.rows:
            if self.key(row) == want:
                return row
        return None

    def store(self, row: dict) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self.rows.append(row)
        with self.path.open("a", encoding="utf-8") as handle:
            handle.write(json.dumps(row, ensure_ascii=False) + "\n")
