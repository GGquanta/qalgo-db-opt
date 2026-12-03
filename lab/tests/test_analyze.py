import unittest

from analyze import assert_frozen, build_snapshot


class FrozenSnapshotTest(unittest.TestCase):
    def test_participation_totals_match_the_record(self):
        snapshot = build_snapshot()
        assert_frozen(snapshot)
        self.assertEqual(snapshot["job"]["catalog_size"], 113)
        self.assertEqual(snapshot["ceb"]["catalog_size"], 80)
        self.assertAlmostEqual(snapshot["job"]["speedup"], 1.421, places=3)
        self.assertAlmostEqual(snapshot["ceb"]["speedup"], 1.338, places=3)
        self.assertEqual(len(snapshot["frozen_six"]), 6)
        self.assertTrue(snapshot["index"]["same_indexes"])
        self.assertGreater(snapshot["sqlite"]["solver_ms"], snapshot["sqlite"]["qaia_ms"])


if __name__ == "__main__":
    unittest.main()
