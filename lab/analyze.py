"""从已保存的执行记录重算驾驶舱数字。不连接数据库。"""

from __future__ import annotations

import json
import os
import sys
from pathlib import Path
from statistics import median

ROOT = Path(__file__).resolve().parent
REPORTS = ROOT / "reports"

HOST = {
    "engine": "PostgreSQL 16.15",
    "shared_buffers": "128MB",
    "work_mem": "32MB",
    "parallel": "关闭",
    "sampler": "NumPy 上的 SimCIM、bSB、dSB",
    "reads": 64,
    "steps": 80,
    "seed": 0,
}
RULE = "默认执行不低于 10 毫秒，提示生效，结果签名一致，顺序不同于贪心，速度至少是默认的 80%"
FROZEN_SIX = ("q7", "q27", "q46", "q47", "q24", "q45")
BIN_EDGES = (0.0, 0.5, 0.8, 1.0, 1.25, 2.0, 4.0, 8.0, 1e9)
BIN_LABELS = ("<0.5", "0.5–0.8", "0.8–1", "1–1.25", "1.25–2", "2–4", "4–8", "≥8")


def load_jsonl(path: Path) -> list[dict]:
    rows = []
    for line in path.read_text(encoding="utf-8").splitlines():
        if line.strip():
            rows.append(json.loads(line))
    return rows


def load_json(path: Path) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


def latest(rows: list[dict]) -> dict[tuple[str, str], dict]:
    found: dict[tuple[str, str], dict] = {}
    for row in rows:
        found[(row.get("query"), row.get("method"))] = row
    return found


def as_float(value) -> float | None:
    if value is None or isinstance(value, bool):
        return None
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def query_sort(name: str) -> tuple:
    digits = "".join(ch for ch in name if ch.isdigit())
    return (int(digits) if digits else 10**9, name)


def bins_for(ratios: list[float]) -> list[dict]:
    counts = [0 for _ in BIN_LABELS]
    for ratio in ratios:
        for index, edge in enumerate(BIN_EDGES[1:]):
            if ratio < edge or index == len(BIN_LABELS) - 1:
                counts[index] += 1
                break
    return [{"label": label, "count": count} for label, count in zip(BIN_LABELS, counts)]


def route_workload(rows: list[dict], *, catalog_size: int, name: str) -> dict:
    grouped: dict[str, dict[str, dict]] = {}
    for (query, method), row in latest(rows).items():
        if not isinstance(query, str) or not isinstance(method, str):
            continue
        grouped.setdefault(query, {})[method] = row

    total_default = 0.0
    total_routed = 0.0
    total_strict = 0.0
    queries = []
    ratios = []
    participating_ratios = []
    saved = []
    counts = {"faster": 0, "slower": 0, "short": 0, "out": 0, "participating": 0}

    for query in sorted(grouped, key=query_sort):
        methods = grouped[query]
        default = methods.get("default")
        default_ms = as_float(default.get("exec_ms")) if default else None
        if default is None or default_ms is None or default.get("timed_out") or default_ms <= 0:
            continue
        total_default += default_ms
        candidates = []
        for method, row in methods.items():
            if method == "default" or not row.get("participates"):
                continue
            exec_ms = as_float(row.get("exec_ms"))
            if exec_ms is None or exec_ms <= 0:
                continue
            candidates.append((exec_ms, method, as_float(row.get("speedup")) or default_ms / exec_ms))
        if default_ms < 10:
            bucket = "short"
            routed_ms = default_ms
            method = None
            ratio = 1.0
        elif not candidates:
            bucket = "out"
            routed_ms = default_ms
            method = None
            ratio = 1.0
        else:
            routed_ms, method, ratio = min(candidates)
            bucket = "faster" if routed_ms < default_ms else "slower"
            counts["participating"] += 1
            participating_ratios.append(ratio)
            saved.append(
                {
                    "query": query,
                    "saved_ms": default_ms - routed_ms,
                    "speedup": ratio,
                    "method": method,
                    "default_ms": default_ms,
                    "routed_ms": routed_ms,
                }
            )
        counts[bucket] += 1
        total_routed += routed_ms
        strict = [item for item in candidates if item[0] < default_ms]
        total_strict += min(strict)[0] if strict else default_ms
        ratios.append(ratio if bucket in ("faster", "slower") else 1.0)
        queries.append(
            {
                "query": query,
                "n": default.get("n"),
                "default_ms": default_ms,
                "routed_ms": routed_ms,
                "method": method,
                "speedup": ratio if bucket in ("faster", "slower") else 1.0,
                "bucket": bucket,
            }
        )

    saved.sort(key=lambda item: item["saved_ms"], reverse=True)
    return {
        "name": name,
        "catalog_size": catalog_size,
        "measured": len(queries),
        "default_ms": total_default,
        "routed_ms": total_routed,
        "strict_ms": total_strict,
        "speedup": total_default / total_routed,
        "strict_speedup": total_default / total_strict,
        "saved_ms": total_default - total_routed,
        "strict_saved_ms": total_default - total_strict,
        "median_speedup": float(median(ratios)),
        "counts": counts,
        "bins_all": bins_for(ratios),
        "bins_participating": bins_for(participating_ratios),
        "waterfall": saved[:10],
        "queries": queries,
    }


def admitted_rows(exec_path: Path, summary: dict) -> list[dict]:
    found = latest(load_jsonl(exec_path))
    rows = []
    for method, info in summary["per_method"].items():
        for query in info.get("admitted_queries", []):
            chosen = found.get((query, method), {})
            default = found.get((query, "default"), {})
            rows.append(
                {
                    "query": query,
                    "method": method,
                    "speedup": as_float(chosen.get("speedup")),
                    "default_ms": as_float(default.get("exec_ms")),
                    "exec_ms": as_float(chosen.get("exec_ms")),
                }
            )
    rows.sort(key=lambda item: (-(item["speedup"] or 0), query_sort(item["query"]), item["method"]))
    return rows


def frozen_six(report: dict) -> list[dict]:
    rows = []
    for row in report["rows"]:
        if row.get("route") != "hit" or row.get("query") not in FROZEN_SIX:
            continue
        rows.append(
            {
                "query": row["query"],
                "label": row.get("label"),
                "method": row.get("method"),
                "speedup": row.get("speedup"),
                "default_ms": row.get("default_ms"),
                "exec_ms": row.get("exec_ms"),
            }
        )
    rows.sort(key=lambda item: query_sort(item["query"]))
    return rows


def literature() -> list[dict]:
    return [
        {
            "id": "zeng-qaia",
            "year": "2024",
            "title": "Performance of quantum annealing inspired algorithms",
            "authors": "Zeng 等",
            "venue": "Communications Physics 7, 249",
            "href": "https://doi.org/10.1038/s42005-024-01705-7",
            "claim": "QAIA 指模拟相干伊辛机和模拟分叉。基准是最大割，不是数据库执行时间。",
            "scope": "求解器",
        },
        {
            "id": "leis-job",
            "year": "2015",
            "title": "How Good Are Query Optimizers, Really?",
            "authors": "Leis 等",
            "venue": "PVLDB 9(3)",
            "href": "https://doi.org/10.14778/2850583.2850594",
            "claim": "JOB：2013 年 IMDb 上的 113 条多表连接，用来暴露优化器选错计划。",
            "scope": "基准",
        },
        {
            "id": "schoenberger-da",
            "year": "2023",
            "title": "Quantum-Inspired Digital Annealing for Join Ordering",
            "authors": "Schönberger、Trummer、Mauerer",
            "venue": "PVLDB 17(3)",
            "href": "https://doi.org/10.14778/3632093.3632112",
            "claim": "富士通数字退火器做连接顺序，规模到大约 50 个关系。这是他们的求解器结果。",
            "scope": "文献",
        },
        {
            "id": "nayak",
            "year": "2024",
            "title": "Quantum Join Ordering by Splitting the Search Space of QUBO Problems",
            "authors": "Nayak 等",
            "venue": "Datenbank-Spektrum",
            "href": "https://doi.org/10.1007/s13222-024-00468-3",
            "claim": "拆开搜索空间后，量子退火大约做到 7 张表。对象仍是 SQL。",
            "scope": "文献",
        },
        {
            "id": "qdbo",
            "year": "2026",
            "title": "QDBO: A Real-time Quantum-augmented Database System Optimizer",
            "authors": "Liu、Kumar、Spedalieri、Sabek",
            "venue": "PVLDB 19:3606",
            "href": "https://github.com/ihanwen99/VLDB26-QDBO",
            "claim": "论文报告 JOB 上 113 条里 62 条执行变好，CEB 执行时间最高约 49.36 倍。那是 D-Wave 采样的论文数字，不是本记录。",
            "scope": "文献",
        },
        {
            "id": "milp",
            "year": "2025",
            "title": "Hybrid Mixed Integer Linear Programming for Large-Scale Join Order Optimisation",
            "authors": "Schönberger、Trummer、Mauerer",
            "venue": "VLDB",
            "href": "https://arxiv.org/abs/2510.20308",
            "claim": "经典混合整数规划已经报到大约 100 张表。QAIA 若要比较，得同时超过这类求解器，并且计划在库里确实更快。",
            "scope": "文献",
        },
    ]


def participation_gates(reports: Path = REPORTS) -> dict | None:
    lab = Path(__file__).resolve().parent
    if str(lab) not in sys.path:
        sys.path.insert(0, str(lab))
    import catalog

    try:
        root = catalog.workload_root()
    except FileNotFoundError:
        return None
    job_methods = catalog.latest_methods(reports / "job_participation_exec.jsonl")
    ceb_methods = catalog.latest_methods(reports / "ceb_participation_exec.jsonl")
    job_ids = [path.name for path in catalog.list_query_dirs(root / "JOB")]
    ceb_ids = [path.name for path in catalog.list_query_dirs(root / "CEB")]
    return {
        "JOB": catalog.gate_counts(job_methods, job_ids),
        "CEB": catalog.gate_counts(ceb_methods, ceb_ids),
    }


def build_snapshot(reports: Path = REPORTS) -> dict:
    job = route_workload(load_jsonl(reports / "job_participation_exec.jsonl"), catalog_size=113, name="JOB")
    ceb = route_workload(load_jsonl(reports / "ceb_participation_exec.jsonl"), catalog_size=80, name="CEB")
    replay = load_json(reports / "hybrid_router_replay.json")
    six = frozen_six(replay)
    six_median = float(median([row["speedup"] for row in six]))
    ceb_three = load_json(reports / "ceb_three_method_summary.json")
    large = load_json(reports / "job_large_unexecuted_summary.json")
    correlation = load_json(reports / "filter_correlation.json")
    index = load_json(reports / "index_effect_summary.json")
    sqlite = load_json(ROOT / "sqlite" / "results" / "summary.json")
    synth = load_json(reports / "synth_participation_summary.json")
    corr = correlation["correlated"]["methods"]
    without_q80 = None
    q80 = next((item for item in ceb["waterfall"] if item["query"] == "q80"), None)
    if q80 is not None:
        default_wo = ceb["default_ms"] - q80["default_ms"]
        routed_wo = ceb["routed_ms"] - q80["routed_ms"]
        without_q80 = default_wo / routed_wo
    simcim = next(row for row in sqlite["rows"] if row["method"] == "qaia_simcim")
    sqlite_default = next(row for row in sqlite["rows"] if row["method"] == "sqlite_default")
    return {
        "host": HOST,
        "rule": RULE,
        "job": job,
        "ceb": ceb,
        "ceb_without_q80": without_q80,
        "frozen_six": six,
        "frozen_six_median": six_median,
        "frozen_six_note": "q7 的顺序与贪心相同，记在贪心名下。",
        "pathways": [
            {
                "id": "A",
                "title": "JOB 回放",
                "status": "命中",
                "text": f"冻结六条的倍数中位数是 {six_median:.3f}。回放另有贪心查询 q21。",
                "rows": six,
            },
            {
                "id": "B",
                "title": "CEB 三方法",
                "status": "部分过半",
                "text": "去掉总代价门控后，贪心过半 8 条，SLACK 5 条，稠密 bSB 2 条。两种 QAIA 配置都没有到 8 条。",
                "rows": admitted_rows(reports / "ceb_three_method_exec.jsonl", ceb_three),
            },
            {
                "id": "C",
                "title": "20 条大连接",
                "status": "部分过半",
                "text": "表数不少于 12、原先没有连接顺序执行的 20 条。提示全部生效。QAIA 整数顺序与贪心不同。",
                "rows": admitted_rows(reports / "job_large_unexecuted_exec.jsonl", large),
            },
            {
                "id": "D",
                "title": "过滤列相关",
                "status": "未通过",
                "text": "真值左深动态规划写回更快。同一矩阵上的 SimCIM 没有把它解出来。",
            },
            {
                "id": "E",
                "title": "参与率",
                "status": "总时间",
                "text": "门槛改到 10 毫秒和默认速度的 80%。总时间比上升，中位数仍停在 1。",
            },
            {
                "id": "S",
                "title": "链与星",
                "status": "无执行",
                "text": f"合成查询 {synth['queries_total']} 条。记录里没有默认执行时间，参与条数是 0。",
            },
        ],
        "correlation": {
            "accepted": correlation["accepted"],
            "simcim_true": corr["simcim_true"]["speedup"],
            "dp_true": corr["dp_true"]["speedup"],
            "control_dp": correlation["control"]["methods"]["dp_true"]["speedup"],
        },
        "index": {
            "status": index["status"],
            "solver_s": index["solver_s"],
            "empty_ms": index["ms"]["empty"],
            "qaia_ms": index["ms"]["qaia"],
            "greedy_ms": index["ms"]["greedy"],
            "dp_ms": index["ms"]["additive_dp"],
            "gap_s": index["gaps_s"]["additive_dp"],
            "same_indexes": index["indexes"]["qaia"] == index["indexes"]["greedy"],
            "indexes": index["indexes"]["qaia"],
        },
        "sqlite": {
            "default_ms": float(sqlite_default["exec_ms"]),
            "qaia_ms": float(simcim["exec_ms"]),
            "solver_ms": float(simcim["solver_ms"]),
            "e2e_ms": float(simcim["e2e_ms"]),
            "speedup": float(simcim["speedup_vs_sqlite"]),
            "order": simcim["order"],
        },
        "gates": participation_gates(reports),
        "literature": literature(),
        "datasets": [
            {
                "id": "JOB",
                "title": "Join Order Benchmark",
                "count": "113 条",
                "source": "Leis 等，PVLDB 2015",
                "body": "2013 年 IMDb，21 张表。查询来自 QDBO 工件里的 join-ordering/JOB，每条带基数和选择率。",
            },
            {
                "id": "CEB",
                "title": "Cardinality Estimation Benchmark",
                "count": "80 条",
                "source": "QDBO 工件中的 CEB 子集",
                "body": "同一份 IMDb 上更偏基数估计的查询。可比较的是 79 条，q50 的默认计划超时，不进入总时间。",
            },
            {
                "id": "IMDB",
                "title": "IMDb 2013",
                "count": "约 3.7 GB CSV",
                "source": "event.cwi.nl/da/job/imdb.tgz",
                "body": "只用于查询优化器的科研复现。原始表不进页面，进镜像里的 imdb 库。",
            },
        ],
    }


def assert_frozen(snapshot: dict) -> None:
    job = snapshot["job"]
    ceb = snapshot["ceb"]
    checks = [
        (abs(job["speedup"] - 1.421) < 0.005, "JOB 总时间比"),
        (abs(job["default_ms"] / 1000 - 227.669) < 0.05, "JOB 默认总时间"),
        (abs(job["saved_ms"] / 1000 - 67.465) < 0.05, "JOB 少花时间"),
        (job["counts"]["participating"] == 76, "JOB 参与条数"),
        (job["counts"]["faster"] == 57, "JOB 严格更快"),
        (job["counts"]["slower"] == 19, "JOB 放宽后变慢"),
        (job["counts"]["short"] == 11, "JOB 短查询"),
        (abs(job["median_speedup"] - 1.0) < 0.01, "JOB 中位数"),
        (abs(job["strict_speedup"] - 1.443) < 0.005, "JOB 严格切换"),
        (abs(ceb["speedup"] - 1.338) < 0.005, "CEB 总时间比"),
        (ceb["counts"]["participating"] == 31, "CEB 参与条数"),
        (ceb["measured"] == 79, "CEB 可比较条数"),
        (abs(ceb["saved_ms"] / 1000 - 122.310) < 0.05, "CEB 少花时间"),
        (abs(snapshot["ceb_without_q80"] - 1.07) < 0.015, "去掉 q80"),
        (abs(snapshot["frozen_six_median"] - 4.176) < 0.002, "六条中位数"),
        (abs(snapshot["correlation"]["dp_true"] - 5.352) < 0.01, "动态规划"),
        (abs(snapshot["correlation"]["simcim_true"] - 0.995) < 0.002, "SimCIM"),
        (snapshot["index"]["status"] == "no_extra_effect", "索引选择"),
        (snapshot["sqlite"]["qaia_ms"] == 9.30, "SQLite 执行"),
    ]
    gates = snapshot.get("gates") or {}
    for name, passed, total in (("JOB", 76, 113), ("CEB", 31, 80)):
        block = gates.get(name)
        if not block:
            checks.append((False, f"{name} 分闸"))
            continue
        pieces = [block[key] for key in ("missing", "short", "hint", "signature", "goo", "slow", "passed")]
        checks.append((sum(pieces) == block["total"] == total, f"{name} 分闸之和"))
        checks.append((block["passed"] == passed, f"{name} 通过闸"))
    failed = [name for ok, name in checks if not ok]
    if failed:
        raise SystemExit("冻结数字对不上：" + "、".join(failed))


def write_snapshot(snapshot: dict, path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(snapshot, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def main() -> int:
    snapshot = build_snapshot()
    assert_frozen(snapshot)
    out = Path(os.environ.get("COCKPIT_DATA", str(Path(__file__).resolve().parents[1] / "cockpit" / "public" / "data"))) / "snapshot.json"
    write_snapshot(snapshot, out)
    lab = Path(__file__).resolve().parent
    if str(lab) not in sys.path:
        sys.path.insert(0, str(lab))
    import catalog

    catalog.write_catalog()
    job = snapshot["job"]
    ceb = snapshot["ceb"]
    print(
        f"JOB {job['speedup']:.4f}  CEB {ceb['speedup']:.4f}  "
        f"median {job['median_speedup']:.4f}  six {snapshot['frozen_six_median']:.4f}"
    )
    print(out)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
