#!/usr/bin/env python3
"""按 10 毫秒和 80% 速度线提高 QAIA 参与比例。

不改一半线，不执行其余嵌入，不加大读数。
"""

from __future__ import annotations

import argparse
import io
import json
import os
import sys
from pathlib import Path

import numpy as np
import psycopg2

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from qaiadb.adapters.postgres import PostgresAdapter, join_relation_sets, leading_matches
from qaiadb.dsn import libpq_dsn
from qaiadb.participation import MIN_DEFAULT_MS, MIN_SPEED, participates, speed_ratio
from qaiadb.runner.experiment import hinted_sql, measure
from qaiadb.runner.workload import as_arrays, list_query_dirs, load_query
from qaiadb.solvers.classic import goo
from qaiadb.solvers.dense import solve_dense

WORKLOAD = Path(os.environ["WORKLOAD_ROOT"]) if os.environ.get("WORKLOAD_ROOT") else (
    ROOT / "third_party" / "VLDB26-QDBO" / "workloads" / "join_ordering"
)
RESULTS = ROOT / "results"
TIMEOUT_MS = 300_000
READS = 64
STEPS = 80
SEED = 0
SAVED = ("dense_bsb", "qdbo_simcim_semantic_SLACK_i1")
BATCH = {
    "dense_bsb_batch": "bsb",
    "dense_simcim_batch": "simcim",
    "dense_dsb_batch": "dsb",
}
IMDB_DSN = libpq_dsn("imdb")
SYNTH_DSN = libpq_dsn("synthjoin")


def load_jsonl(path: Path) -> list[dict]:
    if not path.is_file():
        return []
    rows = []
    for line in path.read_text(encoding="utf-8").splitlines():
        if line.strip():
            rows.append(json.loads(line))
    return rows


def append_row(path: Path, row: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("a", encoding="utf-8") as handle:
        handle.write(json.dumps(row, ensure_ascii=False) + "\n")


def latest_map(rows: list[dict]) -> dict[tuple[str, str], dict]:
    found = {}
    for row in rows:
        found[(row["query"], row["method"])] = row
    return found


def query_sort(name: str) -> tuple:
    digits = "".join(ch for ch in name if ch.isdigit())
    return (int(digits) if digits else 10**9, name)


def result_signature(conn, sql: str) -> tuple[int, str]:
    body = sql.strip().rstrip(";").strip()
    wrapped = (
        "SELECT COUNT(*)::bigint, "
        "COALESCE(SUM(hashtext(row_to_json(t)::text)::numeric), 0)::text "
        f"FROM ({body}) AS t"
    )
    with conn.cursor() as cur:
        cur.execute("SET statement_timeout = %s", (TIMEOUT_MS,))
        cur.execute(wrapped)
        count, checksum = cur.fetchone()
    return int(count), str(checksum)


def solve_orders(path: Path, methods: set[str]) -> dict[tuple[str, str], list[int]]:
    found = {}
    for row in load_jsonl(path):
        if row.get("seed") not in (0, None) or row.get("error") or not row.get("order"):
            continue
        if row.get("method") not in methods:
            continue
        found[(row["query"], row["method"])] = [int(item) for item in row["order"]]
    return found


def goo_orders(path: Path) -> dict[str, list[tuple[int, ...]]]:
    found: dict[str, list[tuple[int, ...]]] = {}
    for row in load_jsonl(path):
        if row.get("method") != "goo" or row.get("error") or not row.get("order"):
            continue
        if row.get("seed") not in (0, None):
            continue
        found.setdefault(row["query"], []).append(tuple(int(item) for item in row["order"]))
    return found


def same_as_goo(order: list[int] | None, goo_list: list[tuple[int, ...]]) -> bool:
    if order is None:
        return False
    key = tuple(order)
    return key in goo_list


def blank_row(benchmark: str, query: dict, method: str, order) -> dict:
    return {
        "benchmark": benchmark,
        "query": query["id"],
        "n": query["n"],
        "method": method,
        "order": order,
        "exec_ms": None,
        "planning_ms": None,
        "timed_out": False,
        "error": "",
        "hint_ok": None,
        "same_result": None,
        "same_goo": False,
        "speedup": None,
        "solver_ms": None,
        "solver_source": None,
        "participates": False,
        "result_rows": None,
        "result_checksum": None,
    }


def store(path: Path, done: dict, row: dict) -> dict:
    append_row(path, row)
    done[(row["query"], row["method"])] = row
    return row


def measure_plan(adapter, query, order) -> dict:
    sql = hinted_sql(adapter, query, order, False)
    measured = measure(adapter, sql, TIMEOUT_MS)
    hint_ok = None
    if order is not None:
        if measured.get("plan_text"):
            requested = [query["aliases"][i] for i in order]
            hint_ok = leading_matches(join_relation_sets(measured["plan_text"]), requested)
        else:
            hint_ok = False
    return {
        "exec_ms": measured["exec_ms"],
        "planning_ms": measured["planning_ms"],
        "timed_out": bool(measured["timed_out"]),
        "error": measured["error"],
        "hint_ok": hint_ok,
    }


def attach_signature(adapter, query, default_row, row) -> None:
    if default_row.get("result_checksum") is None:
        signature = result_signature(adapter.conn, hinted_sql(adapter, query, None, False))
        default_row["result_rows"], default_row["result_checksum"] = signature
    signature = result_signature(adapter.conn, hinted_sql(adapter, query, row["order"], False))
    row["result_rows"], row["result_checksum"] = signature
    row["same_result"] = (
        row["result_rows"] == default_row["result_rows"]
        and row["result_checksum"] == default_row["result_checksum"]
    )


def finish_candidate(adapter, query, default_row, row) -> None:
    ratio = speed_ratio(default_row.get("exec_ms"), row.get("exec_ms"))
    row["speedup"] = ratio
    row["same_goo"] = bool(row.get("same_goo"))
    needs_signature = (
        ratio is not None
        and ratio >= MIN_SPEED
        and row.get("hint_ok")
        and not row.get("timed_out")
        and not row.get("error")
        and not row["same_goo"]
        and default_row.get("exec_ms") is not None
        and default_row["exec_ms"] >= MIN_DEFAULT_MS
    )
    if needs_signature and row.get("same_result") is None:
        try:
            attach_signature(adapter, query, default_row, row)
        except psycopg2.Error as exc:
            adapter.conn.rollback()
            row["error"] = f"{type(exc).__name__}: {exc}"
            row["same_result"] = False
    row["participates"] = participates(
        default_row.get("exec_ms"),
        row.get("exec_ms"),
        hint_ok=bool(row.get("hint_ok")),
        timed_out=bool(row.get("timed_out")),
        same_result=bool(row.get("same_result")),
        same_goo=bool(row.get("same_goo")),
    )


def valid_order(order, n: int) -> bool:
    return isinstance(order, list) and sorted(order) == list(range(n))


def execute_saved(adapter, path, done, benchmark, query, method, order, goo_list, solver_ms) -> dict:
    row = blank_row(benchmark, query, method, order)
    row["solver_ms"] = solver_ms
    row["solver_source"] = "saved_record"
    row["same_goo"] = same_as_goo(order, goo_list)
    if not valid_order(order, query["n"]):
        row["error"] = "顺序与表数不一致"
        row["hint_ok"] = False
        return store(path, done, row)
    print(f"[exec] {benchmark} {query['id']} {method}", flush=True)
    measured = measure_plan(adapter, query, order)
    row.update(measured)
    default_row = done[(query["id"], "default")]
    finish_candidate(adapter, query, default_row, row)
    if default_row.get("result_checksum") is not None:
        store(path, done, default_row)
    return store(path, done, row)


def execute_batch(adapter, path, done, benchmark, query, method, goo_list) -> dict:
    algorithm = BATCH[method]
    card, sel = as_arrays(query)
    print(f"[solve] {benchmark} {query['id']} {method}", flush=True)
    solved = solve_dense(
        card, sel, algorithm=algorithm, num_reads=READS, n_iter=STEPS, seed=SEED, select="batch_cost"
    )
    order = [int(item) for item in solved["order"]]
    cached = None
    for existing in done.values():
        if existing["query"] == query["id"] and existing.get("order") == order and existing.get("exec_ms"):
            cached = existing
            break
    row = blank_row(benchmark, query, method, order)
    row["solver_ms"] = solved["solver_ms"]
    row["solver_source"] = "this_machine"
    row["same_goo"] = same_as_goo(order, goo_list)
    row["db_cost"] = solved["db_cost"]
    row["n_vars"] = solved["n_vars"]
    row["samples_examined"] = solved["samples_examined"]
    if cached is not None:
        for key in ("exec_ms", "planning_ms", "timed_out", "error", "hint_ok", "same_result", "result_rows", "result_checksum"):
            row[key] = cached.get(key)
        print(f"[reuse] {benchmark} {query['id']} {method} order already measured", flush=True)
    else:
        print(f"[exec] {benchmark} {query['id']} {method}", flush=True)
        if not valid_order(order, query["n"]):
            row["error"] = "顺序与表数不一致"
            row["hint_ok"] = False
        else:
            measured = measure_plan(adapter, query, order)
            row.update(measured)
    default_row = done[(query["id"], "default")]
    finish_candidate(adapter, query, default_row, row)
    if default_row.get("result_checksum") is not None:
        store(path, done, default_row)
    return store(path, done, row)


def any_participates(done, query_id: str, methods) -> bool:
    return any(done.get((query_id, method), {}).get("participates") for method in methods)


def run_job(adapter, out: Path, limit: int, names: set[str] | None = None, fresh: bool = False) -> None:
    rows = load_jsonl(out)
    done = latest_map(rows)
    if not fresh:
        seed_prior_machine_rows(out, done)
    orders = solve_orders(RESULTS / "job_solve.jsonl", set(SAVED) | {"goo"})
    goo = goo_orders(RESULTS / "job_solve.jsonl")
    queries = [load_query(path) for path in list_query_dirs(WORKLOAD / "JOB")]
    if names:
        queries = [query for query in queries if query["id"] in names]
    elif limit:
        queries = queries[:limit]
    for query in queries:
        default_row = done.get((query["id"], "default"))
        if default_row is None:
            print(f"[exec] JOB {query['id']} default n={query['n']}", flush=True)
            default_row = blank_row("JOB", query, "default", None)
            measured = measure_plan(adapter, query, None)
            default_row.update(measured)
            default_row["hint_ok"] = None
            store(out, done, default_row)
        if default_row.get("timed_out") or not default_row.get("exec_ms") or default_row["exec_ms"] < MIN_DEFAULT_MS:
            print(f"[stay] JOB {query['id']} default={default_row.get('exec_ms')}", flush=True)
            continue
        goo_list = goo.get(query["id"], [])
        for method in SAVED:
            if (query["id"], method) in done:
                continue
            order = orders.get((query["id"], method))
            if order is None:
                row = blank_row("JOB", query, method, None)
                row["error"] = "求解记录没有可用顺序"
                store(out, done, row)
                continue
            execute_saved(adapter, out, done, "JOB", query, method, order, goo_list, None)
        if not any_participates(done, query["id"], SAVED):
            for method in BATCH:
                if (query["id"], method) in done:
                    continue
                execute_batch(adapter, out, done, "JOB", query, method, goo_list)
        write_summary(out.with_name("job_participation_summary.json"), done, "JOB", 113, False)
    write_summary(out.with_name("job_participation_summary.json"), done, "JOB", 113, limit == 0)


def seed_prior_machine_rows(out: Path, done: dict) -> None:
    prior = ROOT / "reports" / "job_large_unexecuted_exec.jsonl"
    goo = goo_orders(RESULTS / "job_solve.jsonl")
    by_query: dict[str, dict[str, dict]] = {}
    for row in load_jsonl(prior):
        by_query.setdefault(row["query"], {})[row["method"]] = row
    for query_id, methods in by_query.items():
        default = methods.get("default")
        if default is None:
            continue
        if (query_id, "default") not in done:
            copied = blank_row("JOB", {"id": query_id, "n": default.get("n")}, "default", None)
            copied.update(
                {
                    "exec_ms": default.get("exec_ms"),
                    "planning_ms": default.get("planning_ms"),
                    "timed_out": bool(default.get("timed_out")),
                    "error": default.get("error") or "",
                    "solver_source": "prior_this_machine",
                    "result_rows": default.get("result_rows"),
                    "result_checksum": default.get("result_checksum"),
                }
            )
            store(out, done, copied)
        for method in SAVED:
            source = methods.get(method)
            if source is None or (query_id, method) in done:
                continue
            order = source.get("order")
            row = {
                "benchmark": "JOB",
                "query": query_id,
                "n": source.get("n"),
                "method": method,
                "order": order,
                "exec_ms": source.get("exec_ms"),
                "planning_ms": source.get("planning_ms"),
                "timed_out": bool(source.get("timed_out")),
                "error": source.get("error") or "",
                "hint_ok": source.get("hint_ok"),
                "same_result": source.get("same_result"),
                "same_goo": same_as_goo(order, goo.get(query_id, [])),
                "speedup": speed_ratio(default.get("exec_ms"), source.get("exec_ms")),
                "solver_ms": source.get("solver_ms"),
                "solver_source": "saved_record",
                "participates": False,
                "result_rows": source.get("result_rows"),
                "result_checksum": source.get("result_checksum"),
            }
            row["participates"] = participates(
                default.get("exec_ms"),
                row.get("exec_ms"),
                hint_ok=bool(row.get("hint_ok")),
                timed_out=bool(row.get("timed_out")),
                same_result=bool(row.get("same_result")),
                same_goo=bool(row.get("same_goo")),
            )
            store(out, done, row)


def write_summary(path: Path, done: dict, benchmark: str, queries_total: int, complete: bool) -> None:
    by_query: dict[str, dict[str, dict]] = {}
    for (query, _method), row in done.items():
        if row.get("benchmark") not in (None, benchmark):
            continue
        by_query.setdefault(query, {})[row["method"]] = row
    participating = []
    below = 0
    measured_default = 0
    for query, methods in by_query.items():
        default = methods.get("default")
        if default is None or default.get("exec_ms") is None:
            continue
        measured_default += 1
        if default.get("timed_out") or default["exec_ms"] < MIN_DEFAULT_MS:
            below += 1
            continue
        hits = [method for method, row in methods.items() if row.get("participates")]
        if hits:
            participating.append({"query": query, "methods": sorted(hits), "n": default.get("n"), "default_ms": default.get("exec_ms")})
    payload = {
        "benchmark": benchmark,
        "rule": "本机默认执行不低于 10 毫秒，提示生效，结果签名一致，顺序不同于贪心，速度至少是默认的 80%",
        "queries_total": queries_total,
        "defaults_measured": measured_default,
        "below_10ms_or_timeout": below,
        "participating": len(participating),
        "participation_rate": None if queries_total == 0 else len(participating) / queries_total,
        "participating_queries": participating,
        "complete": complete,
        "reads": READS,
        "steps": STEPS,
        "seed": SEED,
    }
    path.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def ensure_synth_database() -> None:
    conn = psycopg2.connect(libpq_dsn("postgres"))
    conn.autocommit = True
    with conn.cursor() as cur:
        cur.execute("SELECT 1 FROM pg_database WHERE datname = 'synthjoin'")
        if cur.fetchone() is None:
            cur.execute("CREATE DATABASE synthjoin")
    conn.close()
    conn = psycopg2.connect(SYNTH_DSN)
    conn.autocommit = True
    with conn.cursor() as cur:
        cur.execute("CREATE EXTENSION IF NOT EXISTS pg_hint_plan")
        cur.execute("CREATE SCHEMA IF NOT EXISTS synth")
    conn.close()


def fill_table(conn, table: str, rows: int, modulus: int) -> None:
    with conn.cursor() as cur:
        cur.execute(f"DROP TABLE IF EXISTS {table}")
        cur.execute(f"CREATE TABLE {table} (k integer, payload integer)")
        buffer = io.StringIO()
        for index in range(rows):
            buffer.write(f"{index % modulus}\t{index}\n")
        buffer.seek(0)
        cur.copy_expert(f"COPY {table} (k, payload) FROM STDIN", buffer)
        cur.execute(f"ANALYZE {table}")


def instance_model(conn, tables: list[str], edges: list[tuple[int, int]]) -> tuple[list[float], list[list[float]]]:
    cards = []
    with conn.cursor() as cur:
        for table in tables:
            cur.execute(f"SELECT COUNT(*) FROM {table}")
            cards.append(float(cur.fetchone()[0]))
        sel = np.ones((len(tables), len(tables)), dtype=float)
        for left, right in edges:
            cur.execute(
                f"SELECT COUNT(*) FROM {tables[left]} a, {tables[right]} b WHERE a.k = b.k"
            )
            joined = float(cur.fetchone()[0])
            value = joined / (cards[left] * cards[right])
            sel[left, right] = sel[right, left] = value
    return cards, sel.tolist()


def build_synth_query(conn, schema: str, n: int, variant: str) -> dict:
    name = f"{schema}{n}_{variant}"
    tables = [f"synth.{name}_{index}" for index in range(n)]
    if variant == "skewed":
        sizes = [100_000] + [4_000] * (n - 1)
        moduli = [200] + [20] * (n - 1)
    else:
        sizes = [4_000] * n
        moduli = [200] * n
    for table, size, modulus in zip(tables, sizes, moduli):
        with conn.cursor() as cur:
            cur.execute("SELECT to_regclass(%s)", (table,))
            exists = cur.fetchone()[0]
        if exists is None:
            print(f"[synth] load {table} rows={size}", flush=True)
            fill_table(conn, table, size, modulus)
    edges = [(0, index) for index in range(1, n)] if schema == "star" else [(index, index + 1) for index in range(n - 1)]
    cards, sel = instance_model(conn, tables, edges)
    aliases = [f"t{index}" for index in range(n)]
    from_clause = ", ".join(f"{table} AS {alias}" for table, alias in zip(tables, aliases))
    predicates = " AND ".join(f"{aliases[left]}.k = {aliases[right]}.k" for left, right in edges)
    return {
        "id": name,
        "n": n,
        "sql": f"SELECT COUNT(*) FROM {from_clause} WHERE {predicates}",
        "aliases": aliases,
        "card": cards,
        "sel": sel,
        "schema": schema,
        "variant": variant,
    }


def run_synth(adapter, out: Path) -> None:
    ensure_synth_database()
    raw = psycopg2.connect(SYNTH_DSN)
    raw.autocommit = True
    rows = load_jsonl(out)
    done = latest_map(rows)
    queries = []
    for schema in ("chain", "star"):
        for n in (8, 12, 16):
            for variant in ("skewed", "uniform"):
                queries.append(build_synth_query(raw, schema, n, variant))
    raw.close()
    for query in queries:
        card, sel = as_arrays(query)
        goo_order, _cost = goo(card, sel)
        goo_list = [tuple(int(item) for item in goo_order)]
        if (query["id"], "default") not in done:
            print(f"[exec] SYN {query['id']} default n={query['n']}", flush=True)
            default_row = blank_row("SYN", query, "default", None)
            measured = measure_plan(adapter, query, None)
            default_row.update(measured)
            store(out, done, default_row)
        default_row = done[(query["id"], "default")]
        if default_row.get("timed_out") or not default_row.get("exec_ms") or default_row["exec_ms"] < MIN_DEFAULT_MS:
            print(f"[stay] SYN {query['id']} default={default_row.get('exec_ms')}", flush=True)
            continue
        for method in BATCH:
            if (query["id"], method) in done:
                continue
            execute_batch(adapter, out, done, "SYN", query, method, goo_list)
    write_summary(out.with_name("synth_participation_summary.json"), done, "SYN", len(queries), True)


def run_ceb_exec(adapter, out: Path, names: set[str] | None = None) -> None:
    """按已保存顺序重跑 CEB；没有顺序时在本机重新采样。"""
    rows = load_jsonl(out)
    done = latest_map(rows)
    source = ROOT / "reports" / "ceb_three_method_exec.jsonl"
    orders = solve_orders(source, set(SAVED) | {"goo"})
    goo = goo_orders(source)
    queries = [load_query(path) for path in list_query_dirs(WORKLOAD / "CEB")]
    if names:
        queries = [query for query in queries if query["id"] in names]
    for query in queries:
        default_row = done.get((query["id"], "default"))
        if default_row is None:
            print(f"[exec] CEB {query['id']} default n={query['n']}", flush=True)
            default_row = blank_row("CEB", query, "default", None)
            measured = measure_plan(adapter, query, None)
            default_row.update(measured)
            default_row["hint_ok"] = None
            store(out, done, default_row)
        if default_row.get("timed_out") or not default_row.get("exec_ms") or default_row["exec_ms"] < MIN_DEFAULT_MS:
            print(f"[stay] CEB {query['id']} default={default_row.get('exec_ms')}", flush=True)
            continue
        goo_list = goo.get(query["id"], [])
        for method in SAVED:
            if (query["id"], method) in done:
                continue
            order = orders.get((query["id"], method))
            if order is None:
                continue
            execute_saved(adapter, out, done, "CEB", query, method, order, goo_list, None)
        if not any_participates(done, query["id"], SAVED):
            for method in BATCH:
                if (query["id"], method) in done:
                    continue
                execute_batch(adapter, out, done, "CEB", query, method, goo_list)
        write_summary(out.with_name("ceb_participation_summary.json"), done, "CEB", 80, False)
    write_summary(out.with_name("ceb_participation_summary.json"), done, "CEB", 80, names is None)


def run_ceb_signatures(adapter, out: Path, names: set[str] | None = None) -> None:
    """给已经在本机执行、速度达到 80% 但还没有签名的 CEB 行补签名。"""
    ceb_rows = load_jsonl(ROOT / "reports" / "ceb_three_method_exec.jsonl")
    by_query: dict[str, dict[str, dict]] = {}
    for row in ceb_rows:
        by_query.setdefault(row["query"], {})[row["method"]] = row
    goo = goo_orders(RESULTS / "ceb_solve.jsonl")
    done = latest_map(load_jsonl(out))
    queries = {path.name: load_query(path) for path in list_query_dirs(WORKLOAD / "CEB")}
    for query_id in sorted(by_query, key=query_sort):
        if names and query_id not in names:
            continue
        methods = by_query[query_id]
        default = methods.get("default")
        if default is None or default.get("timed_out") or not default.get("exec_ms"):
            continue
        if default["exec_ms"] < MIN_DEFAULT_MS:
            continue
        query = queries[query_id]
        default_row = done.get((query_id, "default"))
        if default_row is None:
            default_row = blank_row("CEB", query, "default", None)
            default_row["exec_ms"] = default.get("exec_ms")
            default_row["timed_out"] = False
            default_row["solver_source"] = "prior_this_machine"
            store(out, done, default_row)
        for method in SAVED:
            source = methods.get(method)
            if source is None or source.get("timed_out") or not source.get("hint_ok") or not source.get("exec_ms"):
                continue
            ratio = speed_ratio(default["exec_ms"], source["exec_ms"])
            if ratio is None or ratio < MIN_SPEED:
                continue
            order = source.get("order")
            if (query_id, method) in done and done[(query_id, method)].get("same_result") is not None:
                continue
            row = blank_row("CEB", query, method, order)
            row.update(
                {
                    "exec_ms": source.get("exec_ms"),
                    "planning_ms": source.get("planning_ms"),
                    "timed_out": False,
                    "hint_ok": True,
                    "same_goo": same_as_goo(order, goo.get(query_id, [])),
                    "speedup": ratio,
                    "solver_ms": source.get("solver_ms"),
                    "solver_source": "saved_record",
                    "same_result": source.get("same_result"),
                    "result_rows": source.get("result_rows"),
                    "result_checksum": source.get("result_checksum"),
                }
            )
            print(f"[sign] CEB {query_id} {method} x={ratio:.3f}", flush=True)
            finish_candidate(adapter, query, done[(query_id, "default")], row)
            if done[(query_id, "default")].get("result_checksum") is not None:
                store(out, done, done[(query_id, "default")])
            store(out, done, row)
    write_summary(out.with_name("ceb_participation_summary.json"), done, "CEB", 80, True)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="执行 QAIA 参与比例试验")
    parser.add_argument("--phase", choices=["ceb", "job", "synth", "all"], default="all")
    parser.add_argument("--limit", type=int, default=0)
    parser.add_argument("--queries", default="", help="逗号分隔的查询编号，例如 q7,q27")
    parser.add_argument("--execute", action="store_true", help="CEB 重新执行计划，而不是只补签名")
    parser.add_argument("--fresh", action="store_true", help="不把已保存的大连接记录灌进本次输出")
    parser.add_argument("--out-dir", type=Path, default=ROOT / "reports")
    args = parser.parse_args(argv)
    names = {item.strip() for item in args.queries.split(",") if item.strip()} or None
    args.out_dir.mkdir(parents=True, exist_ok=True)
    try:
        if args.phase in ("ceb", "all"):
            adapter = PostgresAdapter(IMDB_DSN)
            try:
                if args.execute:
                    run_ceb_exec(adapter, args.out_dir / "ceb_participation_exec.jsonl", names)
                else:
                    run_ceb_signatures(adapter, args.out_dir / "ceb_participation_exec.jsonl", names)
            finally:
                adapter.close()
        if args.phase in ("job", "all"):
            adapter = PostgresAdapter(IMDB_DSN)
            try:
                run_job(adapter, args.out_dir / "job_participation_exec.jsonl", args.limit, names, args.fresh)
            finally:
                adapter.close()
        if args.phase in ("synth", "all") and args.limit == 0:
            ensure_synth_database()
            adapter = PostgresAdapter(SYNTH_DSN)
            try:
                run_synth(adapter, args.out_dir / "synth_participation_exec.jsonl")
            finally:
                adapter.close()
    except psycopg2.OperationalError as exc:
        print(f"数据库连接失败：{exc}", file=sys.stderr)
        return 2
    print("PARTICIPATION_EXIT:0", flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
