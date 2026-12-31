import unittest

from functional_profile import PLAN, revoked, score


class ProfileTest(unittest.TestCase):
    def test_absent_is_not_failure_or_success(self):
        result = score({})
        self.assertEqual((result["passed"], result["failed"], result["missing"]), (0, 0, 22))

    def test_partial_preserves_denominator(self):
        result = score({"P1": (True, False), "P9": (None, True)})
        self.assertEqual(result["passed_percent"], 9.09)
        self.assertEqual(result["failed"], 1)
        self.assertEqual(result["missing"], 19)

    def test_no_grade_from_perfect_local_checks(self):
        self.assertEqual(len(PLAN), 11)
        result = score({f"P{i}": (True, True) for i in range(1, 12)})
        self.assertEqual(result["passed_percent"], 100)
        self.assertNotIn("grade", result)
        self.assertTrue(all(row["open_question"] for row in result["properties"].values()))

    def test_invalid_observation(self):
        with self.assertRaises(ValueError):
            score({"P1": (1, "true")})

    def test_revocation_needs_evidence(self):
        for state in ("failed", "unknown"):
            self.assertTrue(revoked("confirmed", state, "contradicted", False))
            self.assertFalse(revoked("confirmed", state, "supported", False))
            self.assertFalse(revoked("confirmed", state, "contradicted", True))
        self.assertFalse(revoked("confirmed", "confirmed", "contradicted", False))


if __name__ == "__main__":
    unittest.main()
