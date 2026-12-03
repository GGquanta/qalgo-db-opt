#!/usr/bin/env python3
"""离线回放 JOB 混合路由。

缺少 job_solve.jsonl 或 job_exec.jsonl 时退出，不生成执行数字，不连接 PostgreSQL。
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from qaiadb.hybrid_router import route

RESULTS = ROOT / "results"
DEFAULT_SOLVE = RESULTS / "job_solve.jsonl"
DEFAULT_EXEC = RESULTS / "job_exec.jsonl"


def load_jsonl(path: Path) -> list[dict]:
    rows = []
    for line in path.read_text(encoding="utf-8").splitlines():
        if line.strip():
            rows.append(json.loads(line))
    return rows


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="离线回放已保存的 JOB 混合路由")
    parser.add_argument("--solve", type=Path, default=DEFAULT_SOLVE)
    parser.add_argument("--exec", type=Path, default=DEFAULT_EXEC)
    parser.add_argument("--out", type=Path, default=None)
    args = parser.parse_args(argv)
    missing = [path for path in (args.solve, args.exec) if not path.is_file()]
    if missing:
        names = "、".join(str(path) for path in missing)
        print(f"缺少 {names}。混合路由回放未执行，不生成 JOB 数字。", file=sys.stderr)
        return 2
    report = route(load_jsonl(args.solve), load_jsonl(args.exec))
    text = json.dumps(report, ensure_ascii=False, indent=2)
    if args.out is not None:
        args.out.parent.mkdir(parents=True, exist_ok=True)
        args.out.write_text(text + "\n", encoding="utf-8")
    counts = report["counts"]
    print(
        "reconstruction_match={match} hit={hit} stay={stay} reject={reject} no_order_exec={no_order}".format(
            match=str(report["reconstruction_match"]).lower(),
            hit=counts["hit"],
            stay=counts["stay"],
            reject=counts["reject"],
            no_order=counts["no_order_exec"],
        )
    )
    if not report["reconstruction_match"]:
        print(
            "复原集合与 q7、q27、q46、q47、q24、q45 不一致。"
            f"缺少 {report['missing_from_expected']}，多出 {report['unexpected_hits']}。不改门槛。",
            file=sys.stderr,
        )
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
