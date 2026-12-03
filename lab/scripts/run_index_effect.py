"""索引选择存在性实验：hypopg 代价、三个方法、入选集合真实计时。"""

from __future__ import annotations

import io
import json
import random
import sys
import time
from datetime import date, timedelta
from itertools import combinations
from pathlib import Path

import psycopg2

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from qaiadb.dsn import libpq_dsn
from qaiadb.solvers.index_select import dp_knapsack, solve_interaction_qaia

REPORTS = ROOT / "reports"
ADMIN_DSN = libpq_dsn("postgres")
DB_DSN = libpq_dsn("indexqaia")
SEED = 1
BUDGET = 2
READS = 64
STEPS = 80
QAIA_SEED = 0

CANDIDATES = [
    ("li_ship", "CREATE INDEX li_ship ON lineitem (shipdate)"),
    ("li_ship_part", "CREATE INDEX li_ship_part ON lineitem (shipdate, part)"),
    ("li_part", "CREATE INDEX li_part ON lineitem (part)"),
    ("li_oid", "CREATE INDEX li_oid ON lineitem (o_id)"),
    ("o_date", "CREATE INDEX o_date ON orders (orderdate)"),
    ("o_cid", "CREATE INDEX o_cid ON orders (c_id)"),
    ("o_date_cid", "CREATE INDEX o_date_cid ON orders (orderdate, c_id)"),
    ("c_nation", "CREATE INDEX c_nation ON customer (nation)"),
]

QUERIES = [
    (
        "q1_ship_part",
        "SELECT count(*) FROM lineitem "
        "WHERE shipdate >= DATE '1995-06-01' AND shipdate < DATE '1995-06-08' AND part = 42",
    ),
    (
        "q2_ship_year",
        "SELECT count(*) FROM lineitem "
        "WHERE shipdate >= DATE '1995-01-01' AND shipdate < DATE '1996-01-01'",
    ),
    (
        "q3_order_join",
        "SELECT count(*) FROM orders o JOIN lineitem l ON l.o_id = o.o_id "
        "WHERE o.orderdate >= DATE '1996-01-01' AND o.orderdate < DATE '1996-04-01'",
    ),
    (
        "q4_nation_join",
        "SELECT count(*) FROM customer c JOIN orders o ON o.c_id = c.c_id WHERE c.nation = 7",
    ),
    ("q5_part", "SELECT count(*) FROM lineitem WHERE part = 42"),
    ("q6_customer", "SELECT count(*) FROM orders WHERE c_id = 100"),
]


def connect(dsn):
    conn = psycopg2.connect(dsn)
    conn.autocommit = True
    return conn


def recreate_database():
    conn = connect(ADMIN_DSN)
    with conn.cursor() as cur:
        cur.execute(
            "SELECT pg_terminate_backend(pid) FROM pg_stat_activity "
            "WHERE datname = 'indexqaia' AND pid <> pg_backend_pid()"
        )
        cur.execute("DROP DATABASE IF EXISTS indexqaia")
        cur.execute("CREATE DATABASE indexqaia")
    conn.close()


def load_rows(cur):
    rng = random.Random(SEED)
    n_customer, n_orders, n_line = 20_000, 200_000, 800_000
    base = date(1992, 1, 1)
    cur.execute(
        """
        CREATE TABLE customer (c_id int PRIMARY KEY, nation int NOT NULL);
        CREATE TABLE orders (
            o_id int PRIMARY KEY,
            c_id int NOT NULL,
            orderdate date NOT NULL
        );
        CREATE TABLE lineitem (
            l_id int PRIMARY KEY,
            o_id int NOT NULL,
            part int NOT NULL,
            shipdate date NOT NULL
        );
        """
    )
    customer_buf = io.StringIO()
    for c_id in range(1, n_customer + 1):
        customer_buf.write(f"{c_id}\t{rng.randrange(25)}\n")
    customer_buf.seek(0)
    cur.copy_from(customer_buf, "customer", columns=("c_id", "nation"))
    order_dates = []
    orders_buf = io.StringIO()
    for o_id in range(1, n_orders + 1):
        order_day = base + timedelta(days=rng.randrange(7 * 365))
        order_dates.append(order_day)
        orders_buf.write(f"{o_id}\t{rng.randrange(1, n_customer + 1)}\t{order_day.isoformat()}\n")
    orders_buf.seek(0)
    cur.copy_from(orders_buf, "orders", columns=("o_id", "c_id", "orderdate"))
    line_buf = io.StringIO()
    for l_id in range(1, n_line + 1):
        o_id = rng.randrange(1, n_orders + 1)
        ship = order_dates[o_id - 1] + timedelta(days=rng.randrange(1, 31))
        line_buf.write(f"{l_id}\t{o_id}\t{rng.randrange(10_000)}\t{ship.isoformat()}\n")
    line_buf.seek(0)
    cur.copy_from(line_buf, "lineitem", columns=("l_id", "o_id", "part", "shipdate"))
    cur.execute("ANALYZE customer, orders, lineitem")


def explain_cost(cur) -> float:
    total = 0.0
    for _name, sql in QUERIES:
        cur.execute("EXPLAIN (FORMAT JSON) " + sql)
        plan = cur.fetchone()[0]
        if isinstance(plan, str):
            plan = json.loads(plan)
        total += float(plan[0]["Plan"]["Total Cost"])
    return total


def cost_with(cur, indexes: tuple[int, ...]) -> float:
    cur.execute("SELECT hypopg_reset()")
    for index in indexes:
        cur.execute("SELECT hypopg_create_index(%s)", (CANDIDATES[index][1],))
        cur.fetchone()
    return explain_cost(cur)


def measure_costs(cur):
    empty = cost_with(cur, ())
    singles = []
    for i in range(len(CANDIDATES)):
        singles.append(empty - cost_with(cur, (i,)))
        print(f"single {CANDIDATES[i][0]} profit={singles[-1]:.1f}", flush=True)
    interactions = [[0.0] * len(CANDIDATES) for _ in CANDIDATES]
    for i, j in combinations(range(len(CANDIDATES)), 2):
        both = empty - cost_with(cur, (i, j))
        interactions[i][j] = both - singles[i] - singles[j]
    cur.execute("SELECT hypopg_reset()")
    return empty, singles, interactions


def interaction_insufficient(profits, interactions) -> bool:
    n = len(profits)
    for i, j in combinations(range(n), 2):
        gap = abs(interactions[i][j])
        base = abs(profits[i]) + abs(profits[j])
        if base == 0.0:
            if gap != 0.0:
                return False
        elif gap >= 0.05 * base:
            return False
    return True


def greedy_pair(profits, interactions):
    n = len(profits)
    first = max(range(n), key=lambda i: (profits[i], -i))

    def marginal(j):
        if j == first:
            return -1.0e300
        i, k = (first, j) if first < j else (j, first)
        return profits[j] + interactions[i][k]

    second = max(range(n), key=lambda j: (marginal(j), -j))
    return tuple(sorted((first, second)))


def oracle_pair(profits, interactions):
    best = None
    for i, j in combinations(range(len(profits)), 2):
        savings = profits[i] + profits[j] + interactions[i][j]
        item = (savings, -(i + j), (i, j))
        if best is None or item > best:
            best = item
    return best[2], best[0]


def choose_qaia(profits, interactions):
    weights = [1] * len(profits)
    started = time.perf_counter()
    solved = {}
    for algorithm in ("simcim", "bsb"):
        solved[algorithm] = solve_interaction_qaia(
            profits,
            interactions,
            weights,
            BUDGET,
            algorithm=algorithm,
            num_reads=READS,
            n_iter=STEPS,
            seed=QAIA_SEED,
        )
    solver_s = time.perf_counter() - started
    simcim = solved["simcim"]
    bsb = solved["bsb"]
    winner = "bsb" if bsb["profit"] >= simcim["profit"] else "simcim"
    return solved[winner], winner, solver_s, solved


def names_of(chosen) -> list[str]:
    return [CANDIDATES[i][0] for i in chosen]


def drop_secondary(cur):
    for name, _ddl in CANDIDATES:
        cur.execute(f"DROP INDEX IF EXISTS {name}")


def execute_set(cur, chosen, baseline_counts):
    drop_secondary(cur)
    for index in chosen:
        cur.execute(CANDIDATES[index][1])
    for _name, sql in QUERIES:
        cur.execute(sql)
        cur.fetchone()
    total = 0.0
    counts = []
    for _name, sql in QUERIES:
        started = time.perf_counter()
        cur.execute(sql)
        counts.append(int(cur.fetchone()[0]))
        total += time.perf_counter() - started
    drop_secondary(cur)
    return {
        "indexes": names_of(chosen),
        "ms": total * 1000.0,
        "counts": counts,
        "same_rows": counts == baseline_counts,
    }


def judge(qaia_key, times, solver_s):
    gaps = {}
    for name, elapsed in times.items():
        if name == qaia_key:
            continue
        gaps[name] = (elapsed - times[qaia_key]) / 1000.0
    if not gaps:
        return "no_extra_effect", gaps
    if any(gap <= 0.0 for gap in gaps.values()):
        return "no_extra_effect", gaps
    if any(gap <= solver_s for gap in gaps.values()):
        return "no_extra_effect", gaps
    return "passed", gaps


def write_reports(summary, rows):
    REPORTS.mkdir(parents=True, exist_ok=True)
    jsonl = REPORTS / "index_effect.jsonl"
    with jsonl.open("w", encoding="utf-8") as handle:
        for row in rows:
            handle.write(json.dumps(row, ensure_ascii=False) + "\n")
    (REPORTS / "index_effect_summary.json").write_text(
        json.dumps(summary, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    print(json.dumps({"status": summary["status"], "jsonl": str(jsonl)}, ensure_ascii=False), flush=True)


def main():
    recreate_database()
    conn = connect(DB_DSN)
    rows = []
    with conn.cursor() as cur:
        cur.execute("CREATE EXTENSION IF NOT EXISTS hypopg")
        print("loading", flush=True)
        load_rows(cur)
        print("hypopg", flush=True)
        empty_cost, profits, interactions = measure_costs(cur)
        cost_row = {
            "stage": "cost",
            "empty_cost": empty_cost,
            "profits": profits,
            "interactions": interactions,
        }
        rows.append(cost_row)
        if interaction_insufficient(profits, interactions):
            summary = {
                "status": "interaction_insufficient",
                "empty_cost": empty_cost,
                "profits": profits,
                "seed": SEED,
                "budget": BUDGET,
            }
            write_reports(summary, rows)
            return
        greedy = greedy_pair(profits, interactions)
        additive, additive_profit, additive_weight = dp_knapsack(profits, [1] * len(profits), BUDGET)
        additive = tuple(sorted(additive))
        qaia, winner, solver_s, solved = choose_qaia(profits, interactions)
        qaia_chosen = tuple(sorted(qaia["chosen"]))
        oracle, oracle_savings = oracle_pair(profits, interactions)
        methods = {
            "greedy": greedy,
            "additive_dp": additive,
            "qaia": qaia_chosen,
        }
        for name, chosen in methods.items():
            rows.append(
                {
                    "stage": "method",
                    "method": name,
                    "indexes": names_of(chosen),
                    "chosen": list(chosen),
                }
            )
        rows.append(
            {
                "stage": "qaia_samples",
                "winner": winner,
                "solver_s": solver_s,
                "simcim_profit": solved["simcim"]["profit"],
                "bsb_profit": solved["bsb"]["profit"],
                "oracle_indexes": names_of(oracle),
                "oracle_savings": oracle_savings,
                "matches_oracle": list(qaia_chosen) == list(oracle),
                "additive_profit": additive_profit,
                "additive_weight": additive_weight,
            }
        )
        print("execute", names_of(greedy), names_of(additive), names_of(qaia_chosen), flush=True)
        drop_secondary(cur)
        for _name, sql in QUERIES:
            cur.execute(sql)
            cur.fetchone()
        baseline_counts = []
        baseline_ms = 0.0
        for _name, sql in QUERIES:
            started = time.perf_counter()
            cur.execute(sql)
            baseline_counts.append(int(cur.fetchone()[0]))
            baseline_ms += time.perf_counter() - started
        times = {}
        same = {"empty": True}
        seen = {}
        timed = {"empty": baseline_ms * 1000.0}
        rows.append({"stage": "exec", "method": "empty", "indexes": [], "ms": timed["empty"], "counts": baseline_counts, "same_rows": True})
        for name, chosen in methods.items():
            key = tuple(chosen)
            if key not in seen:
                seen[key] = execute_set(cur, chosen, baseline_counts)
            result = seen[key]
            times[name] = result["ms"]
            same[name] = result["same_rows"]
            rows.append({"stage": "exec", "method": name, **result})
        if not all(same[name] for name in methods):
            status, gaps = "count_mismatch", {}
        elif methods["qaia"] == methods["greedy"] and methods["qaia"] == methods["additive_dp"]:
            status, gaps = "no_extra_effect", {}
        else:
            comparable = {"qaia": times["qaia"]}
            for name in ("greedy", "additive_dp"):
                if methods[name] != methods["qaia"]:
                    comparable[name] = times[name]
            status, gaps = judge("qaia", comparable, solver_s)
        summary = {
            "status": status,
            "seed": SEED,
            "budget": BUDGET,
            "reads": READS,
            "steps": STEPS,
            "qaia_seed": QAIA_SEED,
            "qaia_algorithm": winner,
            "solver_s": solver_s,
            "indexes": {name: names_of(chosen) for name, chosen in methods.items()},
            "oracle_indexes": names_of(oracle),
            "matches_oracle": list(qaia_chosen) == list(oracle),
            "ms": {"empty": timed["empty"], **times},
            "same_rows": same,
            "gaps_s": gaps,
            "profits": profits,
        }
        write_reports(summary, rows)
    conn.close()


if __name__ == "__main__":
    main()
