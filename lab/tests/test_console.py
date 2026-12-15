import unittest

from qaiadb.console import (
    MAX_BATCH,
    MAX_MAX_ROWS,
    MAX_PLANS,
    MAX_TIMEOUT_MS,
    MIN_TIMEOUT_MS,
    ConsoleError,
    connection_session,
    explain_times,
    prepare_compare,
    prepare_request,
    run_batch,
    split_statements,
)


class ConsolePrepareTest(unittest.TestCase):
    def test_split_drops_empty_pieces(self):
        self.assertEqual(split_statements("select 1; ; select 2;"), ["select 1", "select 2"])

    def test_split_keeps_a_comment_before_the_statement(self):
        self.assertEqual(split_statements("-- hi\nselect 1;"), ["-- hi\nselect 1"])

    def test_split_keeps_a_leading_hint(self):
        sql = "/*+\n    Leading (t mk)\n*/\nSELECT 1"
        self.assertEqual(split_statements(sql), [sql])

    def test_single_rejects_two_statements(self):
        with self.assertRaises(ConsoleError) as caught:
            prepare_request({"sql": "select 1; select 2", "mode": "single"})
        self.assertIn("单步", str(caught.exception))

    def test_batch_keeps_both_statements_and_stays_readonly(self):
        prepared = prepare_request({"sql": "select 1; select 2", "mode": "batch"})
        self.assertEqual(prepared["statements"], ["select 1", "select 2"])
        self.assertFalse(prepared["write"])
        self.assertEqual(prepared["database"], "imdb")

    def test_write_must_be_explicit_bool(self):
        self.assertTrue(prepare_request({"sql": "select 1", "mode": "single", "write": True})["write"])
        with self.assertRaises(ConsoleError):
            prepare_request({"sql": "select 1", "mode": "single", "write": "yes"})

    def test_timeout_and_rows_are_clamped(self):
        high = prepare_request({"sql": "select 1", "mode": "single", "timeout_ms": 999_999, "max_rows": 9_000})
        self.assertEqual(high["timeout_ms"], MAX_TIMEOUT_MS)
        self.assertEqual(high["max_rows"], MAX_MAX_ROWS)
        low = prepare_request({"sql": "select 1", "mode": "single", "timeout_ms": 1, "max_rows": 0})
        self.assertEqual(low["timeout_ms"], MIN_TIMEOUT_MS)
        self.assertEqual(low["max_rows"], 1)

    def test_sql_too_long_and_bad_database_name(self):
        with self.assertRaises(ConsoleError):
            prepare_request({"sql": "select 1 " + ("x" * 200_000), "mode": "single"})
        with self.assertRaises(ConsoleError):
            prepare_request({"sql": "select 1", "mode": "single", "database": "imdb;drop"})

    def test_batch_cap(self):
        sql = "; ".join(["select 1"] * (MAX_BATCH + 1))
        with self.assertRaises(ConsoleError):
            prepare_request({"sql": sql, "mode": "batch"})

    def test_readonly_session_is_the_default_shape(self):
        self.assertEqual(connection_session(False), {"autocommit": False, "readonly": True})
        self.assertFalse(connection_session(True)["readonly"])

    def test_batch_stops_on_the_first_error_and_keeps_earlier_rows(self):
        def execute_one(sql: str) -> dict:
            if sql == "bad":
                return {"ok": False, "sql": sql}
            return {"ok": True, "sql": sql}

        out = run_batch(["ok1", "bad", "ok2"], execute_one)
        self.assertTrue(out["stopped"])
        self.assertEqual([item["sql"] for item in out["statements"]], ["ok1", "bad"])

    def test_compare_keeps_one_hinted_statement_and_clamps_timeout(self):
        sql = "/*+\n    Leading (t mk)\n*/\nSELECT 1"
        prepared = prepare_compare(
            {
                "plans": [{"id": "default", "label": "默认", "sql": "SELECT 1"}, {"id": "goo", "label": "贪心", "sql": sql, "leading": ["t", "mk"]}],
                "timeout_ms": 9_000_000,
            }
        )
        self.assertEqual(prepared["timeout_ms"], MAX_TIMEOUT_MS)
        self.assertEqual(prepared["plans"][1]["sql"], sql)
        self.assertEqual(prepared["plans"][1]["leading"], ["t", "mk"])

    def test_compare_rejects_two_statements_and_a_seventh_plan(self):
        with self.assertRaises(ConsoleError):
            prepare_compare({"plans": [{"id": "default", "label": "默认", "sql": "SELECT 1; SELECT 2"}]})
        plans = [{"id": f"p{index}", "label": f"方案{index}", "sql": "SELECT 1"} for index in range(MAX_PLANS + 1)]
        with self.assertRaises(ConsoleError):
            prepare_compare({"plans": plans})

    def test_compare_rejects_a_bad_alias(self):
        with self.assertRaises(ConsoleError):
            prepare_compare({"plans": [{"id": "goo", "label": "贪心", "sql": "SELECT 1", "leading": ["t;drop"]}]})

    def test_explain_times_reads_execution_time(self):
        planning, execution = explain_times([{"Planning Time": 1.25, "Execution Time": 8.5, "Plan": {}}])
        self.assertEqual(planning, 1.25)
        self.assertEqual(execution, 8.5)
        self.assertEqual(explain_times({}), (None, None))


if __name__ == "__main__":
    unittest.main()
