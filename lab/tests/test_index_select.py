import unittest

import numpy as np

from qaiadb.solvers.index_select import (
    build_interaction_qubo,
    captured_savings,
    decode_selection,
    repair_selection,
)


def quadratic(bqm, i, j):
    return float(bqm.adj[i][j])


class IndexSelectTest(unittest.TestCase):
    def test_decode_stays_inside_budget(self):
        profits = [3.0, 4.0, 5.0]
        bqm, meta = build_interaction_qubo(profits, np.zeros((3, 3)), [1, 1, 1], 2)
        bits = np.zeros(meta["n"] + meta["slack"], dtype=np.int8)
        bits[0] = 1
        bits[2] = 1
        chosen, profit, weight, feasible = decode_selection(bits, meta)
        self.assertEqual(chosen, [0, 2])
        self.assertEqual(weight, 2)
        self.assertTrue(feasible)
        self.assertEqual(profit, 8.0)
        self.assertLessEqual(weight, meta["budget"])
        self.assertEqual(bqm.vartype.name, "BINARY")

    def test_redundant_interaction_raises_pair_energy(self):
        plain, _ = build_interaction_qubo([5.0, 5.0], np.zeros((2, 2)), [1, 1], 2)
        redundant, meta = build_interaction_qubo(
            [5.0, 5.0], np.array([[0.0, -10.0], [-10.0, 0.0]]), [1, 1], 2
        )
        self.assertAlmostEqual(quadratic(redundant, 0, 1), quadratic(plain, 0, 1) + 10.0)
        self.assertAlmostEqual(captured_savings([0, 1], meta), 0.0)

    def test_repair_drops_lowest_unit_profit(self):
        meta = {"weights": [1, 1, 1], "profits": [1.0, 10.0, 3.0], "budget": 1, "n": 3}
        chosen, profit, weight = repair_selection([0, 1, 2], meta)
        self.assertEqual(chosen, [1])
        self.assertEqual(profit, 10.0)
        self.assertEqual(weight, 1)
        self.assertLessEqual(weight, meta["budget"])
