"""核对 cardinalities.json 与 PostgreSQL 估计、真实基数的关系。"""

from __future__ import annotations

import json
from pathlib import Path

import numpy as np
import psycopg2

from qaiadb.runner.workload import list_query_dirs, load_query

ROOT = Path(__file__).resolve().parents[2]


def scan_estimates(plan) -> dict[str, float]:
    found = {}

    def walk(node):
        alias = node.get("Alias") or node.get("Relation Name")
        if alias and "Relation Name" in node:
            found[alias] = float(node.get("Plan Rows", -1))
        for child in node.get("Plans") or []:
            walk(child)

    if isinstance(plan, list):
        walk(plan[0]["Plan"])
    else:
        walk(plan["Plan"])
    return found


def true_table_sizes(dsn: str) -> dict[str, int]:
    conn = psycopg2.connect(dsn)
    conn.autocommit = True
    sizes = {}
    with conn.cursor() as cur:
        cur.execute(
            """
            SELECT c.relname, c.reltuples::bigint
            FROM pg_class c
            JOIN pg_namespace n ON n.oid = c.relnamespace
            WHERE n.nspname = 'public' AND c.relkind = 'r'
            """
        )
        for name, rows in cur.fetchall():
            sizes[name] = int(rows)
    conn.close()
    return sizes


def audit(workload_root: Path, dsn: str, benchmark: str, out: Path) -> dict:
    conn = psycopg2.connect(dsn)
    conn.autocommit = True
    tables = true_table_sizes(dsn)
    rows = []
    sel_gt1 = 0
    sel_count = 0
    alias_mismatch = 0
    for directory in list_query_dirs(workload_root):
        query = load_query(directory)
        sel = np.asarray(query["sel"], dtype=np.float64)
        off = sel[np.triu_indices(sel.shape[0], 1)]
        sel_count += int(off.size)
        sel_gt1 += int(np.sum(off > 1.0 + 1e-9))
        if len(query["aliases"]) != query["n"]:
            alias_mismatch += 1
        estimates = {}
        error = ""
        try:
            with conn.cursor() as cur:
                cur.execute("EXPLAIN (FORMAT JSON) " + query["sql"])
                payload = cur.fetchone()[0]
                if isinstance(payload, str):
                    payload = json.loads(payload)
                estimates = scan_estimates(payload)
        except Exception as exc:
            error = f"{type(exc).__name__}: {exc}"
            conn.rollback()
        card_vs_est = []
        if len(query["aliases"]) == query["n"]:
            for alias, card in zip(query["aliases"], query["card"]):
                est = estimates.get(alias)
                card_vs_est.append(
                    {
                        "alias": alias,
                        "json_card": card,
                        "explain_rows": est,
                        "ratio": (None if not est else float(card) / est),
                    }
                )
        rows.append(
            {
                "query": query["id"],
                "n": query["n"],
                "aliases": query["aliases"],
                "error": error,
                "pairs": card_vs_est,
            }
        )
    conn.close()
    ratios = [
        p["ratio"]
        for row in rows
        for p in row["pairs"]
        if p["ratio"] is not None and p["ratio"] > 0
    ]
    summary = {
        "benchmark": benchmark,
        "queries": len(rows),
        "alias_count_mismatch": alias_mismatch,
        "selectivity_pairs": sel_count,
        "selectivity_gt_1": sel_gt1,
        "selectivity_gt_1_fraction": (sel_gt1 / sel_count) if sel_count else None,
        "card_over_explain_median": float(np.median(ratios)) if ratios else None,
        "card_over_explain_p10": float(np.percentile(ratios, 10)) if ratios else None,
        "card_over_explain_p90": float(np.percentile(ratios, 90)) if ratios else None,
        "base_tables": tables,
        "rows": rows,
    }
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(summary, ensure_ascii=False, indent=2), encoding="utf-8")
    return summary


def main() -> None:
    from qaiadb.runner.experiment import dsn_from_env

    repo = ROOT / "third_party" / "VLDB26-QDBO" / "workloads" / "join_ordering"
    dsn = dsn_from_env()
    for name in ("JOB", "CEB"):
        summary = audit(repo / name, dsn, name, ROOT / "results" / f"card_audit_{name.lower()}.json")
        print(
            name,
            "queries",
            summary["queries"],
            "sel>1",
            round(summary["selectivity_gt_1_fraction"] or 0, 4),
            "card/explain median",
            summary["card_over_explain_median"],
            flush=True,
        )


if __name__ == "__main__":
    main()
