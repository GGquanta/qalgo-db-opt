"""SQLite + QAIA 连接顺序实验入口。"""

from __future__ import annotations

import argparse
import csv
import json
import sys
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from src.cost import CardEngine, is_connected_order, plan_cost
from src.encode import build_qubo
from src.instance import default_instance, generate_tables
from src.sqlite_run import load_database, run_query
from src.solvers import OrderResult, solve_dp, solve_neal, solve_qaia


def _order_names(inst, order: tuple[int, ...] | None) -> str:
    if order is None:
        return ",".join(inst.names)
    return ",".join(inst.names[i] for i in order)


def run(outdir: Path, repeats: int = 3, prefer: str = "auto") -> dict[str, Any]:
    inst = default_instance()
    outdir.mkdir(parents=True, exist_ok=True)
    db_path = outdir / "chain.db"

    print(f"generate {inst.row_counts} rows → {db_path}", flush=True)
    tables = generate_tables(inst)
    load_database(db_path, inst, tables)
    print("database ready", flush=True)

    engine = CardEngine(tables, inst)
    h, Q, meta = build_qubo(inst, engine)
    dp = solve_dp(engine)
    qaia = solve_qaia(inst, engine, h, Q, prefer=prefer)
    neal = solve_neal(inst, engine, h, Q)

    print(
        f"orders dp={dp.order} qaia={qaia.order} neal={neal.order} "
        f"qaia_gap={qaia.cost - dp.cost:.3f} start_t1={engine.start_card[1]:.0f} "
        f"backend={qaia.extra.get('backend')} legal={qaia.extra.get('n_legal')}/{qaia.extra.get('n_seen')}",
        flush=True,
    )

    from_order = tuple(range(inst.n))
    from_res = OrderResult(
        "from_order",
        from_order,
        0.0,
        False,
        True,
        plan_cost(from_order, engine),
        {"connected": is_connected_order(from_order)},
    )

    methods: list[tuple[OrderResult, tuple[int, ...] | None, bool]] = [
        (from_res, from_order, True),
        (OrderResult("sqlite_default", from_order, 0.0, False, True, from_res.cost, {}), None, False),
        (qaia, qaia.order, True),
        (neal, neal.order, True),
        (dp, dp.order, True),
    ]

    rows: list[dict[str, Any]] = []
    explains: dict[str, str] = {}
    baseline_exec: float | None = None

    for result, order, cross in methods:
        connected_run = True if order is None else is_connected_order(order)
        if order is not None and not connected_run:
            names = [inst.names[i] for i in order]
            q = {
                "sql": "",
                "explain": "skipped: left-deep prefix not connected, cartesian",
                "scan_order": names,
                "exec_ms": 90_000.0,
                "count": -1,
                "timed_out": True,
            }
            print(f"skip {result.method} cartesian {names}", flush=True)
        else:
            print(f"exec {result.method} ...", flush=True)
            q = run_query(db_path, inst, order, cross=cross, repeats=repeats)
        if result.method == "sqlite_default":
            baseline_exec = q["exec_ms"]
            scan = q["scan_order"]
            name_to_i = {name: i for i, name in enumerate(inst.names)}
            if len(scan) == inst.n and all(n in name_to_i for n in scan):
                parsed = tuple(name_to_i[n] for n in scan)
                result = OrderResult(
                    "sqlite_default",
                    parsed,
                    0.0,
                    False,
                    True,
                    plan_cost(parsed, engine),
                    {"connected": is_connected_order(parsed)},
                )
        explains[result.method] = q["explain"]
        e2e = result.solver_ms + q["exec_ms"] if result.solver_ms > 0 else q["exec_ms"]
        gap = result.cost - dp.cost
        connected = result.extra.get("connected", is_connected_order(result.order))
        exec_ms = float(q["exec_ms"])
        rows.append({
            "method": result.method,
            "order": _order_names(inst, result.order),
            "forced_order": _order_names(inst, order) if cross else "",
            "scan_order": ",".join(q["scan_order"]),
            "projected": int(result.projected),
            "legal_raw": int(result.legal_raw),
            "connected": int(bool(connected)),
            "cost_model": f"{result.cost:.4f}",
            "cost_gap_vs_dp": f"{gap:.4f}",
            "exec_ms_raw": exec_ms,
            "exec_ms": f"{exec_ms:.2f}",
            "solver_ms": f"{result.solver_ms:.2f}",
            "e2e_ms": f"{e2e:.2f}",
            "count": q["count"],
            "timed_out": int(q["timed_out"]),
            "backend": result.extra.get("backend", ""),
        })

    assert baseline_exec is not None
    for row in rows:
        denom = max(float(row.pop("exec_ms_raw")), 1e-6)
        row["speedup_vs_sqlite"] = f"{baseline_exec / denom:.3f}"

    csv_path = outdir / "metrics.csv"
    fields = [
        "method", "order", "forced_order", "scan_order", "projected", "legal_raw",
        "connected", "cost_model", "cost_gap_vs_dp", "exec_ms", "solver_ms", "e2e_ms",
        "speedup_vs_sqlite", "count", "timed_out", "backend",
    ]
    with csv_path.open("w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=fields)
        w.writeheader()
        w.writerows(rows)

    for method, text in explains.items():
        (outdir / f"explain_{method}.txt").write_text(text + "\n", encoding="utf-8")

    summary = {
        "n_tables": inst.n,
        "row_counts": list(inst.row_counts),
        "n_keys": inst.n_keys,
        "n_status1": inst.n_status1,
        "n_vars": meta["n_vars"],
        "start_card": engine.start_card,
        "db": str(db_path),
        "metrics_csv": str(csv_path),
        "rows": rows,
    }
    (outdir / "summary.json").write_text(
        json.dumps(summary, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    return summary


def main() -> None:
    p = argparse.ArgumentParser(description="SQLite + QAIA 连接顺序实验")
    p.add_argument("--outdir", type=Path, default=ROOT / "results")
    p.add_argument("--repeats", type=int, default=3)
    p.add_argument("--prefer", default="auto", help="auto | gpu | cpu | numpy")
    args = p.parse_args()
    summary = run(args.outdir, repeats=args.repeats, prefer=args.prefer)
    print(json.dumps(summary["rows"], ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
