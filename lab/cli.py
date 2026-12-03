"""镜像里的分析与复现入口。"""

from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from analyze import as_float, assert_frozen, build_snapshot, latest, load_jsonl, query_sort, write_snapshot


def live_dir() -> Path:
    return Path(os.environ.get("LIVE_DIR", "/var/qalgo/live"))


def cmd_analyze(args: argparse.Namespace) -> int:
    snapshot = build_snapshot()
    assert_frozen(snapshot)
    if args.out:
        write_snapshot(snapshot, Path(args.out))
        print(args.out)
    job = snapshot["job"]
    ceb = snapshot["ceb"]
    print(
        f"JOB {job['speedup']:.4f}×  CEB {ceb['speedup']:.4f}×  "
        f"中位数 {job['median_speedup']:.4f}  六条 {snapshot['frozen_six_median']:.4f}"
    )
    return 0


def cmd_reproduce(args: argparse.Namespace) -> int:
    out = Path(args.out_dir) if args.out_dir else live_dir() / "run"
    out.mkdir(parents=True, exist_ok=True)
    phases = ["job", "ceb"] if args.full else [args.benchmark]
    queries = args.queries or ""
    script = ROOT / "scripts" / "run_participation.py"
    for phase in phases:
        command = [
            sys.executable,
            str(script),
            "--phase",
            phase,
            "--out-dir",
            str(out),
            "--execute",
            "--fresh",
        ]
        if queries:
            command.extend(["--queries", queries])
        completed = subprocess.run(command, check=False)
        if completed.returncode != 0:
            return completed.returncode
    wanted = {item.strip() for item in queries.split(",") if item.strip()}
    measured = []
    for path in sorted(out.glob("*_exec.jsonl")):
        for (query, method), row in latest(load_jsonl(path)).items():
            if row.get("solver_source") == "prior_this_machine":
                continue
            if wanted and query not in wanted:
                continue
            measured.append(
                {
                    "benchmark": row.get("benchmark") or path.name.split("_", 1)[0].upper(),
                    "query": query,
                    "method": method,
                    "exec_ms": as_float(row.get("exec_ms")),
                    "speedup": as_float(row.get("speedup")),
                    "hint_ok": row.get("hint_ok"),
                    "participates": bool(row.get("participates")),
                    "error": row.get("error") or "",
                }
            )
    measured.sort(key=lambda item: (item["benchmark"], query_sort(item["query"] or ""), item["method"] or ""))
    summary = {
        "source": "this-machine",
        "phases": phases,
        "queries": sorted(wanted, key=query_sort),
        "rows": measured,
    }
    target = live_dir() / "live.json"
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(json.dumps(summary, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(target)
    return 0


def cmd_sqlite(_args: argparse.Namespace) -> int:
    out = live_dir() / "sqlite"
    out.mkdir(parents=True, exist_ok=True)
    env = os.environ.copy()
    env["PYTHONPATH"] = str(ROOT / "sqlite") + os.pathsep + env.get("PYTHONPATH", "")
    completed = subprocess.run(
        [sys.executable, str(ROOT / "sqlite" / "src" / "run.py"), "--outdir", str(out)],
        check=False,
        cwd=str(ROOT / "sqlite"),
        env=env,
    )
    return completed.returncode


def cmd_index(_args: argparse.Namespace) -> int:
    completed = subprocess.run(
        [sys.executable, str(ROOT / "scripts" / "run_index_effect.py")],
        check=False,
    )
    return completed.returncode


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="QAIA 查询优化复现")
    sub = parser.add_subparsers(dest="command", required=True)

    analyze = sub.add_parser("analyze")
    analyze.add_argument("--out", default="")
    analyze.set_defaults(func=cmd_analyze)

    reproduce = sub.add_parser("reproduce")
    reproduce.add_argument("--benchmark", choices=["job", "ceb"], default="job")
    reproduce.add_argument("--queries", default="")
    reproduce.add_argument("--full", action="store_true")
    reproduce.add_argument("--out-dir", default="")
    reproduce.set_defaults(func=cmd_reproduce)

    sqlite = sub.add_parser("sqlite")
    sqlite.set_defaults(func=cmd_sqlite)

    index = sub.add_parser("index")
    index.set_defaults(func=cmd_index)

    args = parser.parse_args(argv)
    return args.func(args)


if __name__ == "__main__":
    raise SystemExit(main())
