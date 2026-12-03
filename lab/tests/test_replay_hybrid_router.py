"""混合路由决策夹具。不读取 JOB 原始 jsonl，也不连接数据库。"""

from __future__ import annotations

import json
import subprocess
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from qaiadb.hybrid_router import EXPECTED_HITS, route

SCRIPT = ROOT / "scripts" / "replay_hybrid_router.py"


def solve(query: str, method: str, order: list[int], *, seed: int = 0, n=None, solver_ms: float = 10.0) -> dict:
    row = {
        "benchmark": "JOB",
        "query": query,
        "method": method,
        "seed": seed,
        "order": order,
        "solver_ms": solver_ms,
        "error": "",
    }
    if n is not None:
        row["n"] = n
    return row


def executed(query: str, order: list[int] | None, exec_ms: float, *, hint_ok: bool = True, timed_out: bool = False) -> dict:
    if order is None:
        return {
            "query": query,
            "plan_key": "default",
            "sql_mode": "default",
            "order": None,
            "exec_ms": exec_ms,
            "hint_ok": True,
            "timed_out": timed_out,
        }
    return {
        "query": query,
        "plan_key": json.dumps(order),
        "sql_mode": "order",
        "order": order,
        "exec_ms": exec_ms,
        "hint_ok": hint_ok,
        "timed_out": timed_out,
    }


class RouterDecisionTest(unittest.TestCase):
    def test_millisecond_query_stays_on_default(self) -> None:
        report = route(
            [solve("q3", "dense_bsb", [0, 1, 2], n=4)],
            [executed("q3", None, 1.45), executed("q3", [0, 1, 2], 0.22)],
        )
        self.assertEqual(report["counts"]["stay"], 1)
        self.assertEqual(report["counts"]["hit"], 0)
        self.assertEqual(report["actual_hits"], [])
        self.assertEqual(report["rows"][0]["reason"], "below_100ms")

    def test_same_order_is_labeled_goo(self) -> None:
        order = [1, 0, 2]
        report = route(
            [
                solve("q7", "goo", order, n=6, solver_ms=1.0),
                solve("q7", "dense_bsb", order, n=6, solver_ms=12.0),
            ],
            [
                executed("q7", None, 400.0),
                executed("q7", order, 80.0),
            ],
        )
        hit = report["rows"][0]
        self.assertEqual(hit["route"], "hit")
        self.assertEqual(hit["label"], "goo")
        self.assertEqual(hit["method"], "goo")
        self.assertEqual(hit["timing_from"], "winner_exec")
        self.assertEqual(report["hits_by_label"]["goo"], 1)
        self.assertEqual(report["hits_by_label"]["qaia"], 0)
        self.assertEqual(report["warm"]["median_speedup_over_113"], 1.0)

    def test_faster_qaia_with_goo_order_keeps_goo_label(self) -> None:
        order = [1, 0, 2]
        qaia_exec = executed("q47", order, 70.0)
        qaia_exec["method"] = "dense_bsb"
        goo_exec = executed("q47", order, 120.0)
        goo_exec["method"] = "goo"
        report = route(
            [
                solve("q47", "goo", order, n=7, solver_ms=1.0),
                solve("q47", "dense_bsb", order, n=7, solver_ms=11.0),
            ],
            [executed("q47", None, 400.0), goo_exec, qaia_exec],
        )
        hit = report["rows"][0]
        self.assertEqual(hit["label"], "goo")
        self.assertEqual(hit["method"], "dense_bsb")
        self.assertEqual(hit["exec_ms"], 70.0)
        self.assertEqual(hit["timing_from"], "qaia_exec_same_order_as_goo")

    def test_tie_prefers_goo_and_faster_candidate_wins(self) -> None:
        slow = [0, 1, 2]
        fast = [2, 1, 0]
        report = route(
            [
                solve("q24", "dense_simcim", slow, seed=1, n=8),
                solve("q24", "goo", fast, seed=0, n=8),
                solve("q24", "dense_bsb", fast, seed=3, n=8),
            ],
            [
                executed("q24", None, 500.0),
                executed("q24", slow, 200.0),
                executed("q24", fast, 80.0),
            ],
        )
        hit = report["rows"][0]
        self.assertEqual(hit["order"], fast)
        self.assertEqual(hit["method"], "goo")
        self.assertEqual(hit["label"], "goo")

        tied = route(
            [
                solve("q27", "dense_bsb", [0, 1], seed=4, n=5),
                solve("q27", "goo", [1, 0], seed=2, n=5),
            ],
            [
                executed("q27", None, 400.0),
                executed("q27", [0, 1], 100.0),
                executed("q27", [1, 0], 100.0),
            ],
        )
        self.assertEqual(tied["rows"][0]["method"], "goo")

    def test_unexecuted_query_is_outside_precision(self) -> None:
        report = route(
            [
                solve("q46", "qdbo_simcim_semantic_SLACK_i1", [0, 1, 2], n=9),
                solve("q57", "dense_bsb", [2, 0, 1], n=14),
            ],
            [
                executed("q46", None, 400.0),
                executed("q46", [0, 1, 2], 100.0),
            ],
        )
        self.assertEqual(report["counts"]["hit"], 1)
        self.assertEqual(report["counts"]["no_order_exec"], 1)
        self.assertEqual(report["precision"], 1.0)
        self.assertFalse(report["rows"][1]["in_precision_denominator"])
        self.assertEqual(report["rows"][1]["query"], "q57")

    def test_missing_table_count_is_not_imputed(self) -> None:
        report = route(
            [solve("q45", "dense_bsb", [0, 1, 2])],
            [executed("q45", None, 300.0), executed("q45", [0, 1, 2], 100.0)],
        )
        self.assertEqual(report["missing_n"]["hit"], 1)
        self.assertEqual(report["n_distribution"]["hit"], {})
        self.assertIsNone(report["rows"][0]["n"])

    def test_reject_is_listed_and_solver_stays_out_of_warm_speedup(self) -> None:
        report = route(
            [solve("q1", "dense_simcim", [0, 1], n=5, solver_ms=32.0)],
            [executed("q1", None, 200.0), executed("q1", [0, 1], 180.0)],
        )
        self.assertEqual(report["reject_queries"], ["q1"])
        self.assertEqual(report["cold"][0]["solver_ms"], 32.0)
        self.assertFalse(report["cold"][0]["included_in_warm_speedup"])
        self.assertEqual(report["warm"]["median_speedup_over_113"], 1.0)
        self.assertEqual(report["warm"]["expected_hit_count_in_10000"], 0)

    def test_named_six_reconstruct(self) -> None:
        solve_rows = []
        exec_rows = []
        for index, query in enumerate(EXPECTED_HITS):
            order = [index, 0, 1]
            solve_rows.append(solve(query, "qdbo_simcim_semantic_SLACK_i1", order, n=8))
            exec_rows.append(executed(query, None, 400.0))
            exec_rows.append(executed(query, order, 100.0))
        report = route(solve_rows, exec_rows)
        self.assertTrue(report["reconstruction_match"])
        self.assertEqual(report["counts"]["hit"], 6)
        self.assertEqual(report["recall_vs_named"], 1.0)
        self.assertAlmostEqual(report["warm"]["expected_hit_count_in_10000"], 6 * 10000 / 113)


class ReplayScriptTest(unittest.TestCase):
    def test_missing_files_exit_without_numbers(self) -> None:
        proc = subprocess.run(
            [sys.executable, str(SCRIPT), "--solve", "/tmp/qaia-missing-solve.jsonl", "--exec", "/tmp/qaia-missing-exec.jsonl"],
            check=False,
            capture_output=True,
            text=True,
        )
        self.assertEqual(proc.returncode, 2)
        self.assertIn("缺少", proc.stderr)
        self.assertNotIn("reconstruction_match", proc.stdout)

    def test_mismatch_exits_one_and_writes_report(self) -> None:
        import tempfile

        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            solve_path = folder / "job_solve.jsonl"
            exec_path = folder / "job_exec.jsonl"
            out_path = folder / "audit.json"
            solve_path.write_text(json.dumps(solve("q3", "dense_bsb", [0, 1], n=4)) + "\n", encoding="utf-8")
            exec_path.write_text(
                "\n".join(
                    [
                        json.dumps(executed("q3", None, 1.45)),
                        json.dumps(executed("q3", [0, 1], 0.22)),
                    ]
                )
                + "\n",
                encoding="utf-8",
            )
            proc = subprocess.run(
                [
                    sys.executable,
                    str(SCRIPT),
                    "--solve",
                    str(solve_path),
                    "--exec",
                    str(exec_path),
                    "--out",
                    str(out_path),
                ],
                check=False,
                capture_output=True,
                text=True,
            )
            self.assertEqual(proc.returncode, 1)
            saved = json.loads(out_path.read_text(encoding="utf-8"))
            self.assertFalse(saved["reconstruction_match"])
            self.assertEqual(saved["counts"]["stay"], 1)
            self.assertEqual(saved["actual_hits"], [])


if __name__ == "__main__":
    unittest.main()
