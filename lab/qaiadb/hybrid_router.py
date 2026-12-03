"""JOB 计划缓存混合路由的离线记账。

只读取已经保存的求解与执行记录。不连接数据库，不重新采样。
"""

from __future__ import annotations

import json
from collections import defaultdict
from statistics import median
from typing import Any

from qaiadb.plan_cache import admit, is_qaia

EXPLORE_MIN_MS = 100.0
STATS_VERSION = "imdb-job-20261123"
JOB_COUNT = 113
WARM_REPEATS = 10_000
EXPECTED_HITS = ("q7", "q27", "q46", "q47", "q24", "q45")


def canonical_order(order: Any) -> tuple[int, ...] | None:
    if not isinstance(order, list) or not order:
        return None
    try:
        return tuple(int(item) for item in order)
    except (TypeError, ValueError):
        return None


def _order_from_exec(row: dict) -> tuple[int, ...] | None:
    parsed = canonical_order(row.get("order"))
    if parsed is not None:
        return parsed
    plan_key = row.get("plan_key")
    if not isinstance(plan_key, str) or not plan_key.startswith("["):
        return None
    try:
        return canonical_order(json.loads(plan_key))
    except json.JSONDecodeError:
        return None


def _is_default(row: dict) -> bool:
    return row.get("sql_mode") == "default" or row.get("plan_key") == "default"


def _candidate_method(method: str) -> bool:
    return method == "goo" or is_qaia(method)


def _as_float(value: Any) -> float | None:
    if value is None or isinstance(value, bool):
        return None
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def _table_count(value: Any) -> int | None:
    if value is None or isinstance(value, bool):
        return None
    try:
        count = int(value)
    except (TypeError, ValueError):
        return None
    if count <= 0:
        return None
    return count


def route(solve_rows: list[dict], exec_rows: list[dict]) -> dict:
    """按冻结规则把已有记录分成留在默认、命中和探索未写入。"""
    exec_default: dict[str, dict] = {}
    exec_order: dict[tuple[str, tuple[int, ...]], dict] = {}
    exec_method: dict[tuple[str, str, tuple[int, ...]], dict] = {}
    for row in exec_rows:
        query = row.get("query")
        if not isinstance(query, str):
            continue
        if _is_default(row) and query not in exec_default:
            exec_default[query] = row
            continue
        order = _order_from_exec(row)
        if order is None:
            continue
        if (query, order) not in exec_order:
            exec_order[(query, order)] = row
        method = row.get("method")
        if isinstance(method, str):
            exec_method[(query, method, order)] = row

    n_by_query: dict[str, int | None] = {}
    by_query: dict[str, list[dict]] = defaultdict(list)
    seen_queries: set[str] = set(exec_default) | {key[0] for key in exec_order}
    for row in solve_rows:
        query = row.get("query")
        if not isinstance(query, str):
            continue
        seen_queries.add(query)
        if query not in n_by_query:
            n_by_query[query] = _table_count(row.get("n"))
        elif n_by_query[query] is None:
            n_by_query[query] = _table_count(row.get("n"))
        method = row.get("method")
        order = canonical_order(row.get("order"))
        if row.get("error") or not isinstance(method, str) or order is None:
            continue
        if not _candidate_method(method):
            continue
        by_query[query].append(row)

    decisions: list[dict] = []
    for query in sorted(seen_queries, key=_query_sort):
        decisions.append(
            _decide_query(
                query,
                by_query.get(query, []),
                exec_default.get(query),
                exec_order,
                exec_method,
                n_by_query.get(query),
            )
        )

    hits = [row for row in decisions if row["route"] == "hit"]
    stays = [row for row in decisions if row["route"] == "stay"]
    rejects = [row for row in decisions if row["route"] == "reject"]
    no_order = [row for row in decisions if row["route"] == "no_order_exec"]
    explore = hits + rejects
    hit_names = {row["query"] for row in hits}
    expected = set(EXPECTED_HITS)
    speedups = [float(row["speedup"]) for row in hits if row.get("speedup") is not None]
    # 113 条模型里，命中以外的查询倍数记为 1。命中少于 57 条时，中位数是 1。
    if len(speedups) > JOB_COUNT:
        warm_values = sorted(speedups)
    else:
        warm_values = sorted(speedups) + [1.0] * (JOB_COUNT - len(speedups))

    n_distribution = {"stay": defaultdict(int), "hit": defaultdict(int), "reject": defaultdict(int)}
    missing_n = {"stay": 0, "hit": 0, "reject": 0}
    for row in stays + hits + rejects:
        bucket = row["route"]
        if row.get("n") is None:
            missing_n[bucket] += 1
        else:
            n_distribution[bucket][str(row["n"])] += 1

    precision = None if not explore else len(hits) / len(explore)
    recall = len(hit_names & expected) / len(EXPECTED_HITS)
    return {
        "stats_version": STATS_VERSION,
        "reconstruction_match": hit_names == expected,
        "expected_hits": list(EXPECTED_HITS),
        "actual_hits": [row["query"] for row in hits],
        "missing_from_expected": sorted(expected - hit_names, key=_query_sort),
        "unexpected_hits": sorted(hit_names - expected, key=_query_sort),
        "counts": {
            "stay": len(stays),
            "hit": len(hits),
            "reject": len(rejects),
            "no_order_exec": len(no_order),
        },
        "reject_queries": [row["query"] for row in rejects],
        "precision": precision,
        "recall_vs_named": recall,
        "precision_note": "同一批已执行查询上的描述，不是独立确认",
        "hit_median_speedup": None if not speedups else float(median(speedups)),
        "hits_by_label": {
            "goo": sum(1 for row in hits if row["label"] == "goo"),
            "qaia": sum(1 for row in hits if row["label"] == "qaia"),
        },
        "n_distribution": {key: dict(value) for key, value in n_distribution.items()},
        "missing_n": missing_n,
        "warm": {
            "job_count": JOB_COUNT,
            "hit_count": len(hits),
            "expected_hit_count_in_10000": len(hits) * WARM_REPEATS / JOB_COUNT,
            "median_speedup_over_113": float(median(warm_values)),
            "scope": "JOB 分析语句均匀重复、缓存已暖。不外推到以两三张表为主的事务负载",
            "untested_assumption": "没有连接顺序执行记录的查询，倍数记为 1",
        },
        "cold": [
            {
                "query": row["query"],
                "route": row["route"],
                "solver_ms": row.get("solver_ms"),
                "exec_ms": row.get("exec_ms"),
                "default_ms": row.get("default_ms"),
                "end_to_end_ms": row.get("end_to_end_ms"),
                "included_in_warm_speedup": False,
            }
            for row in explore
        ],
        "rows": decisions,
    }


def _decide_query(
    query: str,
    solve_rows: list[dict],
    default_row: dict | None,
    exec_order: dict[tuple[str, tuple[int, ...]], dict],
    exec_method: dict[tuple[str, str, tuple[int, ...]], dict],
    table_count: int | None,
) -> dict:
    base = {
        "query": query,
        "n": table_count,
        "label": None,
        "method": None,
        "seed": None,
        "order": None,
        "default_ms": None,
        "exec_ms": None,
        "solver_ms": None,
        "speedup": None,
        "end_to_end_ms": None,
        "timing_from": None,
        "in_precision_denominator": False,
    }
    if default_row is None or default_row.get("timed_out"):
        base["route"] = "no_order_exec"
        base["reason"] = "no_default" if default_row is None else "default_timeout"
        return base
    default_ms = _as_float(default_row.get("exec_ms"))
    if default_ms is None or default_ms <= 0:
        base["route"] = "no_order_exec"
        base["reason"] = "no_default_ms"
        return base
    base["default_ms"] = default_ms

    executed: list[dict] = []
    goo_orders: list[tuple[int, ...]] = []
    for solved in solve_rows:
        order = canonical_order(solved.get("order"))
        if order is None:
            continue
        if solved.get("method") == "goo":
            goo_orders.append(order)
        method = solved.get("method")
        exec_row = None
        if isinstance(method, str):
            exec_row = exec_method.get((query, method, order))
        if exec_row is None:
            exec_row = exec_order.get((query, order))
        if exec_row is None:
            continue
        executed.append({"solved": solved, "exec": exec_row, "order": order})
    if not executed:
        base["route"] = "no_order_exec"
        base["reason"] = "no_order_exec"
        return base

    base["in_precision_denominator"] = True
    if default_ms < EXPLORE_MIN_MS:
        base["route"] = "stay"
        base["reason"] = "below_100ms"
        return base

    eligible = []
    for item in executed:
        exec_row = item["exec"]
        timed_out = bool(exec_row.get("timed_out") or default_row.get("timed_out"))
        if not admit(bool(exec_row.get("hint_ok")), default_ms, exec_row.get("exec_ms"), timed_out):
            continue
        exec_ms = _as_float(exec_row.get("exec_ms"))
        if exec_ms is None:
            continue
        solved = item["solved"]
        eligible.append(
            {
                "method": solved["method"],
                "seed": int(solved.get("seed") or 0),
                "order": item["order"],
                "exec_ms": exec_ms,
                "solver_ms": _as_float(solved.get("solver_ms")),
            }
        )
    if not eligible:
        observed = []
        for item in executed:
            exec_ms = _as_float(item["exec"].get("exec_ms"))
            if exec_ms is None:
                continue
            observed.append((exec_ms, item))
        base["route"] = "reject"
        base["reason"] = "explored_not_admitted"
        if observed:
            exec_ms, item = min(observed, key=lambda pair: pair[0])
            solver_ms = _as_float(item["solved"].get("solver_ms"))
            base["method"] = item["solved"].get("method")
            base["exec_ms"] = exec_ms
            base["solver_ms"] = solver_ms
            base["end_to_end_ms"] = None if solver_ms is None else solver_ms + exec_ms
        return base

    winner = min(eligible, key=_winner_key)
    label = "goo" if winner["method"] == "goo" else "qaia"
    timing_from = "winner_exec"
    # 同一整数序通常只有一行执行时间，并列时上面的排序已经先取 goo。
    # 若执行记录按方法拆开且 QAIA 那一行更快，仍把标签改到 goo。
    if label == "qaia" and winner["order"] in goo_orders:
        label = "goo"
        timing_from = "qaia_exec_same_order_as_goo"
    solver_ms = winner["solver_ms"]
    end_to_end = None if solver_ms is None else solver_ms + winner["exec_ms"]
    base.update(
        {
            "route": "hit",
            "reason": "admitted",
            "label": label,
            "method": winner["method"],
            "seed": winner["seed"],
            "order": list(winner["order"]),
            "exec_ms": winner["exec_ms"],
            "solver_ms": solver_ms,
            "speedup": default_ms / winner["exec_ms"],
            "end_to_end_ms": end_to_end,
            "timing_from": timing_from,
        }
    )
    return base


def _winner_key(candidate: dict) -> tuple:
    return (
        candidate["exec_ms"],
        0 if candidate["method"] == "goo" else 1,
        candidate["method"],
        candidate["seed"],
    )


def _query_sort(name: str) -> tuple:
    if len(name) > 1 and name[0] == "q" and name[1:].isdigit():
        return (0, int(name[1:]))
    return (1, name)
