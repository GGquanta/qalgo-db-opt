import unittest

import numpy as np

from qaiadb.participation import participates
from qaiadb.solvers.dense import solve_dense


class ParticipationRuleTest(unittest.TestCase):
    def test_short_default_stays_with_postgres(self):
        self.assertFalse(
            participates(9.9, 5.0, hint_ok=True, timed_out=False, same_result=True, same_goo=False)
        )

    def test_eighty_percent_speed_counts(self):
        self.assertTrue(
            participates(100.0, 125.0, hint_ok=True, timed_out=False, same_result=True, same_goo=False)
        )
        self.assertFalse(
            participates(100.0, 125.1, hint_ok=True, timed_out=False, same_result=True, same_goo=False)
        )

    def test_same_order_as_goo_is_not_qaia_participation(self):
        self.assertFalse(
            participates(100.0, 40.0, hint_ok=True, timed_out=False, same_result=True, same_goo=True)
        )


class BatchCostDecodeTest(unittest.TestCase):
    def test_batch_cost_returns_a_permutation_with_all_samples(self):
        card = np.array([1000.0, 50.0, 800.0, 40.0])
        sel = np.ones((4, 4))
        sel[0, 1] = sel[1, 0] = 0.02
        sel[1, 2] = sel[2, 1] = 0.05
        sel[2, 3] = sel[3, 2] = 0.03
        solved = solve_dense(card, sel, algorithm="bsb", num_reads=64, n_iter=80, seed=0, select="batch_cost")
        self.assertEqual(sorted(solved["order"]), [0, 1, 2, 3])
        self.assertEqual(solved["samples_examined"], 64)
        self.assertEqual(solved["select"], "batch_cost")
        energy = solve_dense(card, sel, algorithm="bsb", num_reads=64, n_iter=80, seed=0, select="energy")
        self.assertEqual(energy["samples_examined"], 1)
        self.assertLessEqual(solved["db_cost"], energy["db_cost"] + 1e-6)


if __name__ == "__main__":
    unittest.main()
