"""SQLite 造库：主键、连接索引、ANALYZE；CROSS JOIN 写回顺序。"""

from __future__ import annotations

import sqlite3
import statistics
import time
from pathlib import Path

import numpy as np

from src.instance import JoinInstance


def _create_schema(conn: sqlite3.Connection) -> None:
    conn.execute("PRAGMA journal_mode = OFF")
    conn.execute("PRAGMA synchronous = OFF")
    conn.execute("PRAGMA temp_store = MEMORY")
    conn.execute("PRAGMA cache_size = -80000")
    conn.execute("CREATE TABLE t0 (id INTEGER PRIMARY KEY, pad INTEGER)")
    conn.execute(
        "CREATE TABLE t1 (id INTEGER PRIMARY KEY, dim_id INTEGER, k INTEGER, "
        "status INTEGER, pad INTEGER)"
    )
    conn.execute("CREATE TABLE t2 (id INTEGER PRIMARY KEY, k INTEGER, pad INTEGER)")
    conn.execute("CREATE TABLE t3 (id INTEGER PRIMARY KEY, fk INTEGER, pad INTEGER)")
    conn.execute("CREATE TABLE t4 (id INTEGER PRIMARY KEY, fk INTEGER, pad INTEGER)")
    conn.execute("CREATE TABLE t5 (id INTEGER PRIMARY KEY, fk INTEGER, pad INTEGER)")


def _create_indexes(conn: sqlite3.Connection) -> None:
    conn.execute("CREATE INDEX idx_t1_dim ON t1(dim_id)")
    conn.execute("CREATE INDEX idx_t1_k ON t1(k)")
    conn.execute("CREATE INDEX idx_t2_k ON t2(k)")
    conn.execute("CREATE INDEX idx_t3_fk ON t3(fk)")
    conn.execute("CREATE INDEX idx_t4_fk ON t4(fk)")
    conn.execute("CREATE INDEX idx_t5_fk ON t5(fk)")


def _insert(conn: sqlite3.Connection, name: str, cols: dict[str, np.ndarray]) -> None:
    keys = [k for k in ("id", "dim_id", "k", "status", "fk", "pad") if k in cols]
    n = len(cols["id"])
    rows = zip(*(cols[k].tolist() for k in keys))
    placeholders = ",".join("?" * len(keys))
    print(f"insert {name} {n}", flush=True)
    conn.executemany(
        f"INSERT INTO {name} ({','.join(keys)}) VALUES ({placeholders})",
        rows,
    )


def load_database(path: Path, inst: JoinInstance, tables: dict[str, dict[str, np.ndarray]]) -> None:
    if path.exists():
        path.unlink()
    path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(path)
    try:
        _create_schema(conn)
        for name in inst.names:
            _insert(conn, name, tables[name])
        _create_indexes(conn)
        print("ANALYZE", flush=True)
        conn.execute("ANALYZE")
        conn.commit()
    finally:
        conn.close()


def join_predicates(inst: JoinInstance) -> str:
    return (
        "t0.id = t1.dim_id AND t1.k = t2.k AND t2.id = t3.fk "
        "AND t3.id = t4.fk AND t4.id = t5.fk AND t1.status = 1"
    )


def build_sql(inst: JoinInstance, order: tuple[int, ...] | None, *, cross: bool) -> str:
    if order is None:
        names = list(inst.names)
    else:
        names = [inst.names[i] for i in order]
    joiner = " CROSS JOIN " if cross else " JOIN "
    frm = joiner.join(names)
    return f"SELECT COUNT(*) FROM {frm} WHERE {join_predicates(inst)}"


def explain_plan(conn: sqlite3.Connection, sql: str) -> str:
    rows = conn.execute("EXPLAIN QUERY PLAN " + sql).fetchall()
    return "\n".join(" | ".join(str(c) for c in row) for row in rows)


def parse_scan_order(plan: str, inst: JoinInstance) -> list[str]:
    found: list[str] = []
    for line in plan.splitlines():
        for name in inst.names:
            token = f" {name}"
            if ("SCAN" in line or "SEARCH" in line) and (token in line or line.endswith(name)):
                if name not in found:
                    found.append(name)
    return found


def median_execute(
    conn: sqlite3.Connection,
    sql: str,
    repeats: int = 3,
    timeout_s: float = 90.0,
) -> tuple[float, int, bool]:
    def _guard() -> int:
        if time.perf_counter() - start > timeout_s:
            return 1
        return 0

    times: list[float] = []
    count = 0
    for i in range(repeats + 1):
        start = time.perf_counter()
        conn.set_progress_handler(_guard, 100_000)
        try:
            row = conn.execute(sql).fetchone()
        except sqlite3.OperationalError as exc:
            conn.set_progress_handler(None, 0)
            if "interrupted" in str(exc).lower() or "cancelled" in str(exc).lower():
                return timeout_s * 1000.0, -1, True
            raise
        finally:
            conn.set_progress_handler(None, 0)
        elapsed = (time.perf_counter() - start) * 1000.0
        if i == 0:
            continue
        count = int(row[0])
        times.append(elapsed)
    return float(statistics.median(times)), count, False


def run_query(
    db_path: Path,
    inst: JoinInstance,
    order: tuple[int, ...] | None,
    *,
    cross: bool,
    repeats: int = 3,
) -> dict:
    sql = build_sql(inst, order, cross=cross)
    conn = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True)
    try:
        plan = explain_plan(conn, sql)
        exec_ms, count, timed_out = median_execute(conn, sql, repeats=repeats)
    finally:
        conn.close()
    return {
        "sql": sql,
        "explain": plan,
        "scan_order": parse_scan_order(plan, inst),
        "exec_ms": exec_ms,
        "count": count,
        "timed_out": timed_out,
    }
