import os
import unittest

os.environ["SKIP_EXPLAIN"] = "1"

from catalog import assign_gate, build_catalog, build_schema, left_deep_steps
from qaiadb.solvers.qubo_join import left_deep_cost


class CatalogTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.catalog = build_catalog()
        cls.schema = build_schema(cls.catalog["queries"])

    def test_q27_leading_matches_the_replay_order(self):
        query = next(item for item in self.catalog["queries"] if item["benchmark"] == "JOB" and item["id"] == "q27")
        self.assertEqual(query["order"], [4, 0, 1, 6, 3, 2, 5])
        self.assertEqual(query["leading"], "/*+\n    Leading (n1 an1 ci t mc cn rt)\n*/")
        self.assertEqual(query["aliases"], ["an1", "ci", "cn", "mc", "n1", "rt", "t"])

    def test_cout_matches_the_qubo_cost(self):
        query = next(item for item in self.catalog["queries"] if item["benchmark"] == "JOB" and item["id"] == "q27")
        order = query["order"]
        self.assertIsNotNone(order)
        steps = left_deep_steps(order, query["card"], query["predicates"])
        pred = [(item["i"], item["j"]) for item in query["predicates"]]
        pred_sel = [item["sel"] for item in query["predicates"]]
        self.assertAlmostEqual(steps[-1]["cout"], left_deep_cost(order, query["card"], pred, pred_sel))

    def test_gates_partition_each_workload(self):
        job = self.catalog["gates"]["JOB"]
        ceb = self.catalog["gates"]["CEB"]
        keys = ("missing", "short", "hint", "signature", "goo", "slow", "passed")
        self.assertEqual(sum(job[key] for key in keys), job["total"])
        self.assertEqual(job["total"], 113)
        self.assertEqual(job["passed"], 76)
        self.assertEqual(job["short"], 11)
        self.assertEqual(sum(ceb[key] for key in keys), ceb["total"])
        self.assertEqual(ceb["total"], 80)
        self.assertEqual(ceb["passed"], 31)
        self.assertEqual(ceb["missing"], 1)

    def test_schema_rows_are_the_loaded_counts(self):
        title = next(table for table in self.schema["tables"] if table["name"] == "title")
        self.assertEqual(len(self.schema["tables"]), 21)
        self.assertEqual(title["rows"], 2528312)
        self.assertTrue(any(column["primary"] for column in title["columns"]))

    def test_short_default_is_its_own_gate(self):
        self.assertEqual(assign_gate({"default": {"exec_ms": 4.0}}), "short")
        self.assertEqual(assign_gate({}), "missing")


if __name__ == "__main__":
    unittest.main()
