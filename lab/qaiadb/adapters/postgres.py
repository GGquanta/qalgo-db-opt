"""PostgreSQL + pg_hint_plan。"""

from __future__ import annotations

import json

import psycopg2
from psycopg2.extras import RealDictCursor

from qaiadb.adapters import EngineAdapter, ExecResult


class PostgresAdapter(EngineAdapter):
    name = "postgresql"

    def __init__(self, dsn: str):
        self.dsn = dsn
        self.conn = psycopg2.connect(dsn)
        self.conn.autocommit = True
        with self.conn.cursor() as cur:
            cur.execute("LOAD 'pg_hint_plan'")
            cur.execute("SET pg_hint_plan.enable_hint = on")
            cur.execute("SET pg_hint_plan.message_level = notice")
            cur.execute("SET pg_hint_plan.debug_print = off")
            cur.execute("SET client_min_messages = notice")
            cur.execute("SET geqo_threshold = 12")
            cur.execute("SET from_collapse_limit = 64")
            cur.execute("SET join_collapse_limit = 64")

    def hint_leading(self, aliases: list[str]) -> str:
        body = " ".join(aliases)
        return f"/*+\n    Leading ({body})\n*/"

    def hint_rows(self, alias_cards: list[tuple[str, float]]) -> str:
        lines = [f"    Rows({alias} #{max(1, int(round(card)))})" for alias, card in alias_cards]
        return "/*+\n" + "\n".join(lines) + "\n*/"

    def _run(self, sql: str, timeout_ms: int, analyze: bool) -> ExecResult:
        notices_before = len(self.conn.notices)
        prefix = "EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) " if analyze else "EXPLAIN (FORMAT JSON) "
        # 表数达到 geqo_threshold 时，pg_hint_plan 不再约束连接顺序。
        # 带 Leading 的语句把阈值抬到 18，保证 JOB 最大 17 表仍走标准搜索。
        geqo_threshold = 18 if "leading" in sql.lower() else 12
        try:
            with self.conn.cursor(cursor_factory=RealDictCursor) as cur:
                cur.execute(f"SET statement_timeout = {int(timeout_ms)}")
                cur.execute(f"SET geqo_threshold = {geqo_threshold}")
                cur.execute(prefix + sql)
                row = cur.fetchone()
                payload = row["QUERY PLAN"]
            text = json.dumps(payload, ensure_ascii=False) if not isinstance(payload, str) else payload
            plan = payload
            if isinstance(payload, str):
                plan = json.loads(payload)
            planning = None
            execution = None
            if analyze and plan:
                item = plan[0]
                planning = float(item.get("Planning Time")) if item.get("Planning Time") is not None else None
                execution = float(item.get("Execution Time")) if item.get("Execution Time") is not None else None
            notices = [n.strip() for n in self.conn.notices[notices_before:]]
            return ExecResult(planning, execution, text, notices)
        except psycopg2.errors.QueryCanceled:
            self.conn.rollback()
            return ExecResult(None, None, "", timed_out=True, error="statement_timeout")
        except psycopg2.Error as exc:
            self.conn.rollback()
            return ExecResult(None, None, "", error=f"{type(exc).__name__}: {exc}")

    def explain(self, sql: str) -> str:
        return self._run(sql, 30000, analyze=False).plan_text

    def execute(self, sql: str, timeout_ms: int) -> ExecResult:
        return self._run(sql, timeout_ms, analyze=True)

    def close(self) -> None:
        self.conn.close()


JOIN_NODES = {"Hash Join", "Merge Join", "Nested Loop"}


def _plan_root(plan_json_text: str):
    try:
        payload = json.loads(plan_json_text)
    except json.JSONDecodeError:
        return None
    if isinstance(payload, list):
        if not payload:
            return None
        return payload[0].get("Plan", payload[0])
    if isinstance(payload, dict):
        return payload.get("Plan", payload)
    return None


def join_relation_sets(plan_json_text: str) -> list[list[str]]:
    """每个二元连接节点覆盖的基表别名。哈希连接的内外表对调不改变集合。"""
    node = _plan_root(plan_json_text)
    if not isinstance(node, dict):
        return []
    found: list[list[str]] = []

    def walk(plan) -> set[str]:
        rels: set[str] = set()
        alias = plan.get("Alias") or plan.get("Relation Name")
        node_type = plan.get("Node Type") or ""
        if alias and "Scan" in node_type:
            rels.add(alias)
        for child in plan.get("Plans") or []:
            rels |= walk(child)
        if node_type in JOIN_NODES and len(rels) >= 2:
            found.append(sorted(rels))
        return rels

    walk(node)
    return found


def leading_matches(sets: list[list[str]], aliases: list[str]) -> bool:
    """flat Leading 只固定连接集合的前缀，不固定每一层的内外方向。"""
    if len(aliases) < 2:
        return True
    present = {frozenset(item) for item in sets}
    return all(frozenset(aliases[:k]) in present for k in range(2, len(aliases) + 1))


def leaf_aliases(plan_json_text: str) -> list[str]:
    """从 EXPLAIN JSON 按左深外层优先读出别名序列。"""
    try:
        payload = json.loads(plan_json_text)
    except json.JSONDecodeError:
        return []
    if isinstance(payload, list):
        node = payload[0].get("Plan", payload[0])
    else:
        node = payload.get("Plan", payload)

    def walk(plan):
        children = plan.get("Plans") or []
        if children and plan.get("Node Type") in {
            "Hash Join",
            "Merge Join",
            "Nested Loop",
        }:
            ordered = []
            for child in children:
                ordered.extend(walk(child))
            return ordered
        alias = plan.get("Alias") or plan.get("Relation Name")
        if alias and not children:
            return [alias]
        ordered = []
        for child in children:
            ordered.extend(walk(child))
        if alias and alias not in ordered:
            ordered.append(alias)
        return ordered

    return walk(node)
