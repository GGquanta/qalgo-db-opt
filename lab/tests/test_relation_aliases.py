import unittest

from qaiadb.runner.workload import from_aliases as relation_aliases


GROUPED = """
SELECT t.title, n.name, cn.name, COUNT(*)
FROM title as t,
movie_keyword as mk,
keyword as k
WHERE t.id = mk.movie_id
GROUP BY t.title, n.name, cn.name
ORDER BY COUNT(*) DESC
"""

COUNT = """
SELECT COUNT(*) FROM title as t, kind_type as kt
WHERE t.kind_id = kt.id
"""


class RelationAliasTest(unittest.TestCase):
    def test_grouped_query_stops_before_group_by(self):
        self.assertEqual(relation_aliases(GROUPED), ["t", "mk", "k"])

    def test_count_query_uses_from_aliases(self):
        self.assertEqual(relation_aliases(COUNT), ["t", "kt"])


if __name__ == "__main__":
    unittest.main()
