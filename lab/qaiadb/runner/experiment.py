"""JOB / CEB 求解与执行。支持断点续跑。"""

from __future__ import annotations

import json
import os
import traceback
from pathlib import Path

import numpy as np

from qaiadb.adapters.postgres import PostgresAdapter, join_relation_sets, leading_matches, leaf_aliases
from qaiadb.dsn import libpq_dsn
from qaiadb.runner.workload import as_arrays, list_query_dirs, load_query
from qaiadb.solvers.classic import dp_left_deep, goo
from qaiadb.solvers.dense import solve_dense
from qaiadb.solvers.qubo_join import left_deep_cost, predicates_from_selectivity

ROOT = Path(__file__).resolve().parents[2]
RESULTS = ROOT / "results"

EMBEDDINGS = ["random", "greedy", "semantic_V", "semantic_PRED", "semantic_SLACK"]
SPARSE_KINDS = ["sa", "simcim"]
DENSE_ALGOS = ["simcim", "bsb", "dsb"]


def _append(path: Path, row: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("a", encoding="utf-8") as handle:
        handle.write(json.dumps(row, ensure_ascii=False) + "\n")


def _done_keys(path: Path) -> set[tuple]:
    keys = set()
    if not path.is_file():
        return keys
    with path.open(encoding="utf-8") as handle:
        for line in handle:
            if not line.strip():
                continue
            row = json.loads(line)
            keys.add((row.get("benchmark"), row.get("query"), row.get("method"), row.get("seed")))
    return keys


def _expected_methods(include_sparse: bool, include_dense: bool, include_classic: bool) -> list[str]:
    names = []
    if include_classic:
        names.extend(["dp", "goo"])
    if include_dense:
        names.extend([f"dense_{algo}" for algo in DENSE_ALGOS])
    if include_sparse:
        for kind in SPARSE_KINDS:
            for embedding in EMBEDDINGS:
                for iterations in (1, 3):
                    names.append(f"qdbo_{kind}_{embedding}_i{iterations}")
    return names


def method_name(family: str, **parts) -> str:
    bits = [family]
    for key in ("kind", "embedding", "iterations", "algorithm"):
        if key in parts and parts[key] is not None:
            bits.append(f"{key[0]}{parts[key]}")
    return "_".join(bits)


def solve_query(benchmark: str, query: dict, *, seed: int, include_sparse: bool, include_dense: bool, include_classic: bool) -> list[dict]:
    card, sel = as_arrays(query)
    pred, pred_sel = predicates_from_selectivity(sel)
    rows = []
    if include_classic:
        started = __import__("time").perf_counter()
        dp = dp_left_deep(card, sel, max_n=18)
        elapsed = (__import__("time").perf_counter() - started) * 1000.0
        if dp is None:
            rows.append(_row(benchmark, query, "dp", seed, error=f"n={query['n']} 超过精确 DP 上限"))
        else:
            order, cost = dp
            rows.append(_row(benchmark, query, "dp", seed, order=order, db_cost=cost, solver_ms=elapsed))
        started = __import__("time").perf_counter()
        order, cost = goo(card, sel)
        elapsed = (__import__("time").perf_counter() - started) * 1000.0
        rows.append(_row(benchmark, query, "goo", seed, order=order, db_cost=cost, solver_ms=elapsed))
    if include_dense:
        for algo in DENSE_ALGOS:
            try:
                solved = solve_dense(
                    card, sel, algorithm=algo, num_reads=64, n_iter=80, seed=seed
                )
                rows.append(
                    _row(
                        benchmark,
                        query,
                        f"dense_{algo}",
                        seed,
                        order=solved["order"],
                        db_cost=solved["db_cost"],
                        solver_ms=solved["solver_ms"],
                        extra={"build_ms": solved["build_ms"], "sample_ms": solved["sample_ms"], "n_vars": solved["n_vars"]},
                    )
                )
            except Exception as exc:
                rows.append(_row(benchmark, query, f"dense_{algo}", seed, error=f"{type(exc).__name__}: {exc}"))
    if include_sparse:
        from qaiadb.runner.qdbo_backend import solve_embedded

        for kind in SPARSE_KINDS:
            for embedding in EMBEDDINGS:
                for iterations in (1, 3):
                    name = f"qdbo_{kind}_{embedding}_i{iterations}"
                    try:
                        solved = solve_embedded(query["path"], embedding, iterations, kind, seed)
                        order = solved["order"]
                        cost = left_deep_cost(order, card, pred, pred_sel)
                        rows.append(
                            _row(
                                benchmark,
                                query,
                                name,
                                seed,
                                order=order,
                                db_cost=cost,
                                solver_ms=solved["solver_ms"],
                                extra={
                                    "qdbo_cost": solved["db_cost"],
                                    "embedding_stats": solved["embedding_stats"],
                                    "iterations_executed": solved["iterations_executed"],
                                },
                            )
                        )
                    except Exception as exc:
                        rows.append(
                            _row(
                                benchmark,
                                query,
                                name,
                                seed,
                                error=f"{type(exc).__name__}: {exc}",
                                extra={"trace": traceback.format_exc(limit=8)},
                            )
                        )
    return rows


def _row(benchmark, query, method, seed, order=None, db_cost=None, solver_ms=None, error="", extra=None):
    item = {
        "benchmark": benchmark,
        "query": query["id"],
        "sql_name": query["sql_name"],
        "n": query["n"],
        "method": method,
        "seed": seed,
        "order": order,
        "db_cost": db_cost,
        "solver_ms": solver_ms,
        "error": error,
    }
    if extra:
        item.update(extra)
    return item


def hinted_sql(adapter: PostgresAdapter, query: dict, order: list[int] | None, rows_hint: bool) -> str:
    if rows_hint:
        pairs = list(zip(query["aliases"], query["card"]))
        hint = adapter.hint_rows(pairs)
        return hint + "\n" + query["sql"]
    if order is None:
        return query["sql"]
    aliases = [query["aliases"][i] for i in order]
    return adapter.hint_leading(aliases) + "\n" + query["sql"]


def measure(adapter: PostgresAdapter, sql: str, timeout_ms: int) -> dict:
    runs = []
    for _ in range(3):
        result = adapter.execute(sql, timeout_ms)
        runs.append(result)
        if result.timed_out or result.error:
            break
    usable = [r for r in runs[1:] if r.exec_ms is not None]
    errors = [r.error for r in runs if r.error]
    timed_out = any(r.timed_out for r in runs)
    if not usable:
        return {
            "exec_ms": None,
            "planning_ms": None,
            "timed_out": timed_out,
            "error": errors[-1] if errors else "no timing",
            "plan_text": runs[-1].plan_text,
            "notices": runs[-1].notices,
        }
    return {
        "exec_ms": float(np.mean([r.exec_ms for r in usable])),
        "planning_ms": float(np.mean([r.planning_ms or 0.0 for r in usable])),
        "timed_out": timed_out,
        "error": "",
        "plan_text": usable[-1].plan_text,
        "notices": usable[-1].notices,
    }


def run_benchmark(
    benchmark: str,
    workload_root: Path,
    dsn: str,
    *,
    limit: int | None = None,
    seed: int = 0,
    timeout_ms: int = 300000,
    include_sparse: bool = True,
    include_dense: bool = True,
    include_classic: bool = True,
    phase: str = "all",
) -> None:
    solve_path = RESULTS / f"{benchmark.lower()}_solve.jsonl"
    exec_path = RESULTS / f"{benchmark.lower()}_exec.jsonl"
    done = _done_keys(solve_path)
    queries = list_query_dirs(workload_root)
    if limit:
        queries = queries[:limit]
    if phase in {"all", "solve"}:
        for directory in queries:
            query = load_query(directory)
            expected = _expected_methods(include_sparse, include_dense, include_classic)
            if all((benchmark, query["id"], name, seed) in done for name in expected):
                continue
            print(f"[solve] {benchmark} {query['id']} n={query['n']}", flush=True)
            rows = solve_query(
                benchmark,
                query,
                seed=seed,
                include_sparse=include_sparse,
                include_dense=include_dense,
                include_classic=include_classic,
            )
            for row in rows:
                key = (row["benchmark"], row["query"], row["method"], row["seed"])
                if key in done:
                    continue
                _append(solve_path, row)
                done.add(key)
                status = "ERR" if row["error"] else f"cost={row['db_cost']:.3g} {row['solver_ms']:.0f}ms"
                print(f"  {row['method']}: {status}", flush=True)
    if phase in {"all", "exec"}:
        _execute_solved(benchmark, workload_root, dsn, exec_path, timeout_ms, limit)


def _execute_solved(benchmark, workload_root, dsn, exec_path, timeout_ms, limit):
    solve_path = RESULTS / f"{benchmark.lower()}_solve.jsonl"
    queries = {p.name: load_query(p) for p in list_query_dirs(workload_root)}
    if limit:
        keep = set(list(queries)[:limit])
        queries = {k: v for k, v in queries.items() if k in keep}
    adapter = PostgresAdapter(dsn)
    seen_exec = set()
    if exec_path.is_file():
        for line in exec_path.read_text(encoding="utf-8").splitlines():
            if line.strip():
                row = json.loads(line)
                seen_exec.add((row["query"], row["plan_key"]))
    # 默认计划与 Rows 注入
    plans: dict[tuple, dict] = {}
    for query in queries.values():
        plans[(query["id"], "default")] = {"sql_mode": "default", "order": None}
        plans[(query["id"], "rows")] = {"sql_mode": "rows", "order": None}
    if solve_path.is_file():
        for line in solve_path.read_text(encoding="utf-8").splitlines():
            if not line.strip():
                continue
            row = json.loads(line)
            if row["benchmark"] != benchmark or row["query"] not in queries or not row.get("order"):
                continue
            key = (row["query"], json.dumps(row["order"]))
            plans.setdefault(key, {"sql_mode": "order", "order": row["order"]})
    try:
        for (query_id, plan_key), spec in plans.items():
            if (query_id, plan_key if isinstance(plan_key, str) else plan_key) in seen_exec:
                continue
            # plan_key for orders is a json string; normalize the seen key
            store_key = plan_key if spec["sql_mode"] != "order" else json.dumps(spec["order"])
            if (query_id, store_key) in seen_exec:
                continue
            query = queries[query_id]
            print(f"[exec] {benchmark} {query_id} {spec['sql_mode']}", flush=True)
            sql = hinted_sql(adapter, query, spec["order"], spec["sql_mode"] == "rows")
            measured = measure(adapter, sql, timeout_ms)
            leaves = leaf_aliases(measured["plan_text"]) if measured["plan_text"] else []
            sets = join_relation_sets(measured["plan_text"]) if measured["plan_text"] else []
            requested = []
            if spec["order"] is not None and len(query["aliases"]) == query["n"]:
                requested = [query["aliases"][i] for i in spec["order"]]
            hint_ok = (not requested) or leading_matches(sets, requested)
            _append(
                exec_path,
                {
                    "benchmark": benchmark,
                    "query": query_id,
                    "plan_key": store_key,
                    "sql_mode": spec["sql_mode"],
                    "order": spec["order"],
                    "exec_ms": measured["exec_ms"],
                    "planning_ms": measured["planning_ms"],
                    "timed_out": measured["timed_out"],
                    "error": measured["error"],
                    "hint_ok": hint_ok,
                    "leaves": leaves,
                    "join_sets": sets,
                    "notices": measured["notices"][:8],
                },
            )
            seen_exec.add((query_id, store_key))
    finally:
        adapter.close()


def dsn_from_env() -> str:
    return os.environ.get("QDBO_DSN", libpq_dsn("imdb"))
