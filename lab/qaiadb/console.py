"""驾驶舱里的服务状态和 SQL 执行。语句切分不连接数据库。"""

from __future__ import annotations

import json
import math
import re
import time
from pathlib import Path

import sqlparse

NAME_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*$")
DEFAULT_TIMEOUT_MS = 30_000
MAX_TIMEOUT_MS = 120_000
MIN_TIMEOUT_MS = 1_000
DEFAULT_MAX_ROWS = 200
MAX_MAX_ROWS = 500
MAX_SQL_CHARS = 200_000
MAX_BATCH = 50
MAX_PLANS = 6
MAX_LABEL = 40
PLAN_ID_RE = re.compile(r"^[a-z0-9][a-z0-9_-]{0,39}$")
SETTINGS = (
    "shared_buffers",
    "work_mem",
    "max_parallel_workers",
    "max_parallel_workers_per_gather",
    "shared_preload_libraries",
)
EXTENSIONS = ("pg_hint_plan", "hypopg")


class ConsoleError(ValueError):
    def __init__(self, message: str, status: int = 400):
        super().__init__(message)
        self.status = status


def split_statements(sql: str) -> list[str]:
    statements = []
    for part in sqlparse.split(sql):
        text = part.strip().rstrip(";").strip()
        if text:
            statements.append(text)
    return statements


def connection_session(write: bool) -> dict[str, bool]:
    if write:
        return {"autocommit": False, "readonly": False}
    return {"autocommit": False, "readonly": True}


def _as_int(value: object, default: int, label: str) -> int:
    if value is None or value == "":
        return default
    if isinstance(value, bool) or not isinstance(value, (int, float, str)):
        raise ConsoleError(f"{label}要是数字")
    try:
        return int(value)
    except ValueError as exc:
        raise ConsoleError(f"{label}要是数字") from exc


def prepare_request(payload: dict) -> dict:
    if not isinstance(payload, dict):
        raise ConsoleError("请求体要是对象")
    sql = payload.get("sql", "")
    if not isinstance(sql, str):
        raise ConsoleError("sql 要是字符串")
    if len(sql) > MAX_SQL_CHARS:
        raise ConsoleError("语句太长")
    mode = payload.get("mode")
    if mode not in ("single", "batch"):
        raise ConsoleError("mode 只能是 single 或 batch")
    write = payload.get("write", False)
    if not isinstance(write, bool):
        raise ConsoleError("write 要是布尔值")
    database = payload.get("database", "imdb")
    if not isinstance(database, str) or not NAME_RE.fullmatch(database):
        raise ConsoleError("数据库名不对")
    timeout_ms = _as_int(payload.get("timeout_ms"), DEFAULT_TIMEOUT_MS, "时限")
    max_rows = _as_int(payload.get("max_rows"), DEFAULT_MAX_ROWS, "行数")
    timeout_ms = min(MAX_TIMEOUT_MS, max(MIN_TIMEOUT_MS, timeout_ms))
    max_rows = min(MAX_MAX_ROWS, max(1, max_rows))
    statements = split_statements(sql)
    if not statements:
        raise ConsoleError("没有可执行的语句")
    if mode == "single" and len(statements) != 1:
        raise ConsoleError("单步只接受一条语句")
    if len(statements) > MAX_BATCH:
        raise ConsoleError(f"一次最多 {MAX_BATCH} 条语句")
    return {
        "database": database,
        "statements": statements,
        "write": write,
        "timeout_ms": timeout_ms,
        "max_rows": max_rows,
    }


def prepare_compare(payload: dict) -> dict:
    if not isinstance(payload, dict):
        raise ConsoleError("请求体要是对象")
    database = payload.get("database", "imdb")
    if not isinstance(database, str) or not NAME_RE.fullmatch(database):
        raise ConsoleError("数据库名不对")
    timeout_ms = _as_int(payload.get("timeout_ms"), MAX_TIMEOUT_MS, "时限")
    timeout_ms = min(MAX_TIMEOUT_MS, max(MIN_TIMEOUT_MS, timeout_ms))
    incoming = payload.get("plans")
    if not isinstance(incoming, list) or not incoming:
        raise ConsoleError("至少要有一条方案")
    if len(incoming) > MAX_PLANS:
        raise ConsoleError(f"一次最多对照 {MAX_PLANS} 条方案")
    plans = []
    seen = set()
    for item in incoming:
        if not isinstance(item, dict):
            raise ConsoleError("方案要是对象")
        ident = item.get("id", "")
        label = item.get("label", "")
        sql = item.get("sql", "")
        if not isinstance(ident, str) or not PLAN_ID_RE.fullmatch(ident):
            raise ConsoleError("方案编号不对")
        if ident in seen:
            raise ConsoleError("方案编号重复")
        seen.add(ident)
        if not isinstance(label, str) or not label.strip() or len(label) > MAX_LABEL:
            raise ConsoleError("方案名称不对")
        if not isinstance(sql, str) or not sql.strip():
            raise ConsoleError("方案里没有语句")
        if len(sql) > MAX_SQL_CHARS:
            raise ConsoleError("语句太长")
        statements = split_statements(sql)
        if len(statements) != 1:
            raise ConsoleError("每条方案只接受一条语句")
        leading = item.get("leading") or []
        if not isinstance(leading, list) or len(leading) > 32:
            raise ConsoleError("连接顺序不对")
        if any(not isinstance(name, str) or not NAME_RE.fullmatch(name) for name in leading):
            raise ConsoleError("别名不对")
        plans.append({"id": ident, "label": label.strip(), "sql": statements[0], "leading": leading})
    return {"database": database, "timeout_ms": timeout_ms, "plans": plans}


def explain_times(payload) -> tuple[float | None, float | None]:
    if isinstance(payload, str):
        try:
            payload = json.loads(payload)
        except json.JSONDecodeError:
            return None, None
    if not isinstance(payload, list) or not payload or not isinstance(payload[0], dict):
        return None, None
    item = payload[0]
    planning = item.get("Planning Time")
    execution = item.get("Execution Time")
    return (
        None if planning is None else float(planning),
        None if execution is None else float(execution),
    )


def run_batch(statements: list[str], execute_one) -> dict:
    rows = []
    stopped = False
    for sql in statements:
        result = execute_one(sql)
        rows.append(result)
        if not result.get("ok"):
            stopped = True
            break
    return {"statements": rows, "stopped": stopped}


def json_cell(value):
    if value is None or isinstance(value, (str, int, bool)):
        if isinstance(value, str) and len(value) > 2000:
            return value[:2000] + "…"
        return value
    if isinstance(value, float):
        return value if math.isfinite(value) else None
    if isinstance(value, (bytes, bytearray, memoryview)):
        return bytes(value).decode("utf-8", "replace")[:2000]
    return str(value)


def _connect(database: str, application_name: str = "qalgo-cockpit"):
    import psycopg2

    from qaiadb.dsn import libpq_dsn

    try:
        return psycopg2.connect(libpq_dsn(database, application_name))
    except psycopg2.OperationalError as exc:
        line = str(exc).strip().splitlines()[0][:500]
        raise ConsoleError(f"数据库没有连上：{line}", 503) from exc


def _empty_statement(sql: str, elapsed_ms: float, error: str) -> dict:
    return {
        "sql": sql,
        "ok": False,
        "elapsed_ms": round(elapsed_ms, 1),
        "command": "",
        "row_count": 0,
        "columns": [],
        "rows": [],
        "truncated": False,
        "error": error,
    }


def _apply_session(conn, write: bool) -> None:
    session = connection_session(write)
    conn.autocommit = session["autocommit"]
    conn.set_session(readonly=session["readonly"], autocommit=False)


def _require_database(database: str) -> None:
    admin = _connect("postgres")
    try:
        admin.autocommit = True
        with admin.cursor() as cur:
            cur.execute(
                "SELECT 1 FROM pg_database WHERE datname = %s AND NOT datistemplate",
                (database,),
            )
            if cur.fetchone() is None:
                raise ConsoleError(f"没有数据库 {database}", 404)
    finally:
        admin.close()


def _apply_locals(cur, pairs: list[tuple[str, str]]) -> None:
    for key, value in pairs:
        cur.execute("SELECT set_config(%s, %s, true)", (key, value))
        cur.fetchone()


def _plan_shape(payload, leading: list[str]) -> dict:
    from qaiadb.adapters.postgres import join_relation_sets, leaf_aliases, leading_matches

    if isinstance(payload, str):
        try:
            payload = json.loads(payload)
        except json.JSONDecodeError:
            return {"leaves": [], "hint_ok": False}
    text = json.dumps(payload, ensure_ascii=False)
    leaves = leaf_aliases(text)
    hint_ok = True if not leading else leading_matches(join_relation_sets(text), leading)
    return {"leaves": leaves, "hint_ok": hint_ok}


def execute_sql(database: str, statements: list[str], *, write: bool, timeout_ms: int, max_rows: int) -> dict:
    import psycopg2

    _require_database(database)
    conn = _connect(database, "qalgo-sql")

    def execute_one(sql: str) -> dict:
        started = None
        try:
            with conn.cursor() as cur:
                cur.execute("SELECT set_config('statement_timeout', %s, true)", (str(timeout_ms),))
                cur.fetchone()
                started = time.perf_counter()
                cur.execute(sql)
                command = cur.statusmessage or ""
                if cur.description:
                    fetched = cur.fetchmany(max_rows + 1)
                    truncated = len(fetched) > max_rows
                    fetched = fetched[:max_rows]
                    columns = [item[0] for item in cur.description]
                    rows = [[json_cell(cell) for cell in row] for row in fetched]
                    row_count = len(rows)
                else:
                    columns = []
                    rows = []
                    truncated = False
                    row_count = cur.rowcount if cur.rowcount and cur.rowcount > 0 else 0
            if write:
                conn.commit()
            else:
                conn.rollback()
            elapsed = (time.perf_counter() - (started or time.perf_counter())) * 1000
            return {
                "sql": sql,
                "ok": True,
                "elapsed_ms": round(elapsed, 1),
                "command": command,
                "row_count": row_count,
                "columns": columns,
                "rows": rows,
                "truncated": truncated,
                "error": "",
            }
        except psycopg2.Error as exc:
            conn.rollback()
            elapsed = 0.0 if started is None else (time.perf_counter() - started) * 1000
            if isinstance(exc, psycopg2.errors.QueryCanceled):
                message = "语句超过时限"
            else:
                message = str(exc).strip().splitlines()[0][:500]
            return _empty_statement(sql, elapsed, message)

    try:
        _apply_session(conn, write)
        return run_batch(statements, execute_one)
    finally:
        conn.close()


def compare_plans(database: str, plans: list[dict], timeout_ms: int) -> dict:
    """用 EXPLAIN ANALYZE 对照几条方案。一条失败不影响其余几条。"""
    import psycopg2

    _require_database(database)
    conn = _connect(database, "qalgo-sql")
    try:
        _apply_session(conn, False)
        hints = _hints_enabled(conn)
        rows = []
        for plan in plans:
            rows.append(_measure_plan(conn, plan, timeout_ms, hints))
        return {"hints": hints, "plans": rows}
    finally:
        conn.close()


def _hints_enabled(conn) -> bool:
    import psycopg2

    try:
        with conn.cursor() as cur:
            _apply_locals(cur, [("pg_hint_plan.enable_hint", "on")])
        conn.rollback()
        return True
    except psycopg2.Error:
        conn.rollback()
        return False


def _measure_plan(conn, plan: dict, timeout_ms: int, hints: bool) -> dict:
    import psycopg2

    sql = plan["sql"]
    leading = plan["leading"]
    started = time.perf_counter()
    pairs = [
        ("statement_timeout", str(timeout_ms)),
        ("geqo_threshold", "18" if leading else "12"),
        ("from_collapse_limit", "64"),
        ("join_collapse_limit", "64"),
        ("client_min_messages", "notice"),
    ]
    if hints:
        pairs = [("pg_hint_plan.enable_hint", "on"), ("pg_hint_plan.message_level", "notice"), *pairs]
    try:
        with conn.cursor() as cur:
            _apply_locals(cur, pairs)
            cur.execute("EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) " + sql)
            fetched = cur.fetchone()
        payload = fetched[0] if fetched else None
        conn.rollback()
        planning_ms, exec_ms = explain_times(payload)
        shape = _plan_shape(payload, leading) if payload is not None else {"leaves": [], "hint_ok": False}
        elapsed = (time.perf_counter() - started) * 1000
        if exec_ms is None:
            return _plan_result(plan, elapsed, False, planning_ms, exec_ms, shape, False, "没有读到执行时间")
        return _plan_result(plan, elapsed, True, planning_ms, exec_ms, shape, False, "")
    except psycopg2.errors.QueryCanceled:
        conn.rollback()
        elapsed = (time.perf_counter() - started) * 1000
        return _plan_result(plan, elapsed, False, None, None, {"leaves": [], "hint_ok": False}, True, "语句超过时限")
    except psycopg2.Error as exc:
        conn.rollback()
        elapsed = (time.perf_counter() - started) * 1000
        message = str(exc).strip().splitlines()[0][:500]
        return _plan_result(plan, elapsed, False, None, None, {"leaves": [], "hint_ok": False}, False, message)


def _plan_result(plan, elapsed, ok, planning_ms, exec_ms, shape, timed_out, error) -> dict:
    def millis(value):
        return None if value is None else round(float(value), 1)

    return {
        "id": plan["id"],
        "label": plan["label"],
        "ok": ok,
        "planning_ms": millis(planning_ms),
        "exec_ms": millis(exec_ms),
        "elapsed_ms": round(elapsed, 1),
        "timed_out": timed_out,
        "hint_ok": bool(shape.get("hint_ok")),
        "leaves": shape.get("leaves") or [],
        "error": error,
    }


def cancel_backend(pid: int) -> bool:
    if pid <= 0:
        raise ConsoleError("会话编号不对")
    conn = _connect("postgres")
    try:
        conn.autocommit = True
        with conn.cursor() as cur:
            cur.execute("SELECT pg_cancel_backend(%s)", (pid,))
            row = cur.fetchone()
            return bool(row and row[0])
    finally:
        conn.close()


def _extensions(databases: list[str]) -> list[dict]:
    import psycopg2

    found = {name: None for name in EXTENSIONS}
    for database in databases:
        if all(found.values()):
            break
        try:
            conn = _connect(database)
        except ConsoleError:
            continue
        try:
            conn.autocommit = True
            with conn.cursor() as cur:
                cur.execute("SELECT extname FROM pg_extension WHERE extname = ANY(%s)", (list(EXTENSIONS),))
                for (name,) in cur.fetchall():
                    if name in found and found[name] is None:
                        found[name] = database
        except psycopg2.Error:
            continue
        finally:
            conn.close()
    return [{"name": name, "installed": database is not None, "database": database} for name, database in found.items()]


def service_status(live_path: Path) -> dict:
    import psycopg2

    live = {"present": live_path.is_file()}
    try:
        conn = _connect("postgres")
    except ConsoleError as exc:
        return {"postgres": {"ok": False, "error": str(exc)}, "live": live}
    try:
        conn.autocommit = True
        with conn.cursor() as cur:
            cur.execute("SHOW server_version")
            version = cur.fetchone()[0]
            cur.execute("SELECT EXTRACT(EPOCH FROM (now() - pg_postmaster_start_time()))")
            uptime = float(cur.fetchone()[0])
            cur.execute(
                "SELECT name, current_setting(name) FROM pg_settings WHERE name = ANY(%s)",
                (list(SETTINGS),),
            )
            settings = {name: value for name, value in cur.fetchall()}
            cur.execute(
                """
                SELECT datname, pg_database_size(datname)
                FROM pg_database
                WHERE NOT datistemplate
                ORDER BY datname
                """
            )
            databases = [{"name": name, "bytes": int(size)} for name, size in cur.fetchall()]
            cur.execute(
                """
                SELECT pid,
                       COALESCE(state, ''),
                       LEFT(COALESCE(query, ''), 400),
                       EXTRACT(EPOCH FROM (now() - COALESCE(query_start, state_change, backend_start)))
                FROM pg_stat_activity
                WHERE pid <> pg_backend_pid()
                  AND backend_type = 'client backend'
                  AND application_name <> 'qalgo-cockpit'
                ORDER BY pid
                """
            )
            sessions = []
            for pid, state, query, duration in cur.fetchall():
                sessions.append(
                    {
                        "pid": int(pid),
                        "state": state,
                        "query": query,
                        "duration_s": None if duration is None else round(float(duration), 1),
                    }
                )
        extensions = _extensions([item["name"] for item in databases])
        return {
            "postgres": {
                "ok": True,
                "version": version,
                "uptime_s": round(uptime, 1),
                "settings": settings,
                "extensions": extensions,
                "databases": databases,
                "sessions": sessions,
            },
            "live": live,
        }
    except psycopg2.Error as exc:
        line = str(exc).strip().splitlines()[0][:500]
        return {"postgres": {"ok": False, "error": line}, "live": live}
    finally:
        conn.close()
