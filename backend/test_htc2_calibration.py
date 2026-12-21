"""30+ контрольных решений: диапазоны, признаки по критериям, недопустимые замечания, пары, повторяемость."""
import json
import os
import sys
import unittest
from pathlib import Path

sys.path.insert(0, os.path.dirname(__file__))

from app.htc2.calibrate import run_control  # noqa: E402

DATA = json.loads((Path(__file__).parent / "calibration" / "controls.json").read_text(encoding="utf-8"))
CLASSES = {"strong_long", "strong_short", "medium", "weak", "formal_empty", "jargon", "alternative_correct", "arithmetic_error", "contradiction", "correction"}


class Calibration(unittest.TestCase):
    def test_coverage_of_classes(self):
        controls = DATA["controls"]
        self.assertGreaterEqual(len(controls), 30)
        counts = {}
        for c in controls:
            counts[c["class"]] = counts.get(c["class"], 0) + 1
        self.assertEqual(set(counts), CLASSES)
        self.assertTrue(all(n >= 3 for n in counts.values()), counts)

    def test_ranges_signs_forbidden(self):
        for c in DATA["controls"]:
            with self.subTest(control=c["id"]):
                ev = run_control(c)
                total = ev["total"] or 0
                self.assertTrue(c["range"][0] <= total <= c["range"][1], (total, c["range"]))
                by_id = {x["criterion_id"]: x for x in ev["criteria"]}
                for cid, bound in c["signs"].items():
                    score = by_id[cid]["score"] or 0
                    if bound >= 0:
                        self.assertGreaterEqual(score, bound, cid)
                    else:
                        self.assertLessEqual(score, -bound, cid)
                remarks = " ".join(x["gap"] for x in ev["criteria"]) + " " + " ".join(s["text"] for s in ev["strengths"])
                for bad in c["forbidden"]:
                    self.assertNotIn(bad, remarks)

    def test_paraphrase_and_reorder_pairs(self):
        by_id = {c["id"]: c for c in DATA["controls"]}
        for c in DATA["controls"]:
            if c.get("pair_of"):
                a = run_control(c)["total"]
                b = run_control(by_id[c["pair_of"]])["total"]
                self.assertLessEqual(abs(a - b), 10, (c["id"], a, b))

    def test_repeatable(self):
        for c in DATA["controls"][:8]:
            self.assertEqual(run_control(c)["total"], run_control(c)["total"])

    def test_class_order(self):
        def mean(cls):
            xs = [run_control(c)["total"] or 0 for c in DATA["controls"] if c["class"] == cls]
            return sum(xs) / len(xs)
        self.assertGreater(mean("strong_long"), mean("medium"))
        self.assertGreater(mean("strong_short"), mean("formal_empty"))
        self.assertGreater(mean("alternative_correct"), mean("jargon"))
        self.assertGreater(mean("medium"), mean("weak"))


if __name__ == "__main__":
    unittest.main()
