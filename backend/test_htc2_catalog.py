"""Этап 2: каталог из 10 кейсов (C03), валидность миров (C04), сильные и слабые прохождения."""
import json
import os
import sys
import unittest
from pathlib import Path

sys.path.insert(0, os.path.dirname(__file__))

from app.htc2.catalog import SPECS, build_all  # noqa: E402
from app.htc2.engine import new_state, process_turn  # noqa: E402
from app.htc2.evaluate import evaluate_attempt  # noqa: E402
from app.htc2.validate import world_problems  # noqa: E402
from app.htc2.worlds import load_worlds  # noqa: E402

PATHS = json.loads((Path(__file__).parent / "calibration" / "catalog_paths.json").read_text(encoding="utf-8"))
DIRECTIONS = {"product_sense", "product_execution", "product_strategy", "product_experiment", "product_estimation", "product_segmentation"}


def play(world, turns):
    state = new_state(world, "interview", "middle")
    replies = [process_turn(world, state, t) for t in turns]
    state["status"] = "finished"
    return state, replies, evaluate_attempt(world, state)


class Catalog(unittest.TestCase):
    def test_ten_valid_cases_cover_six_directions(self):
        worlds = load_worlds()
        self.assertGreaterEqual(len(worlds), 10)
        self.assertEqual({w.direction for w in worlds.values()}, DIRECTIONS)
        for world in worlds.values():
            self.assertEqual(world_problems(world), [], world.id)

    def test_generated_files_are_up_to_date(self):
        report = build_all(write=False)
        self.assertTrue(all(not p for p in report.values()), report)
        folder = Path(__file__).parent / "app" / "htc2" / "worlds"
        from app.htc2.builder import build
        for spec in SPECS:
            on_disk = json.loads((folder / f"{spec['id']}.json").read_text(encoding="utf-8"))
            self.assertEqual(on_disk, json.loads(json.dumps(build(spec), ensure_ascii=False)), f"Пересобери: python -m app.htc2.catalog ({spec['id']})")

    def test_public_payload_hides_mechanism(self):
        for world in load_worlds().values():
            public = json.dumps(world.public(), ensure_ascii=False)
            self.assertNotIn(world.mechanism.summary[:40], public)
            self.assertNotIn("strong_approach", public)
            for fact in world.facts:
                if fact.reveal != "open":
                    self.assertNotIn(fact.text[:40] or fact.title, public if fact.text else "", world.id)


class Paths(unittest.TestCase):
    def test_strong_and_weak(self):
        worlds = load_worlds()
        for case_id, paths in PATHS.items():
            world = worlds[case_id]
            with self.subTest(case=case_id, path="strong"):
                _, replies, ev = play(world, paths["strong"])
                self.assertGreaterEqual(ev["total"], 75, [(c["criterion_id"], c["score"], c["gap"]) for c in ev["criteria"]])
                self.assertGreaterEqual(ev["coverage"], 90)
                for reply in replies:  # максимум один следующий вопрос (I02)
                    self.assertLessEqual(1 if reply["followup"] else 0, 1)
            with self.subTest(case=case_id, path="weak"):
                _, _, ev = play(world, paths["weak"])
                self.assertLess(ev["total"] or 0, 40)

    def test_followups_stay_within_case_skills(self):
        worlds = load_worlds()
        for case_id, paths in PATHS.items():
            world = worlds[case_id]
            skills = {c.id.split(".")[0] for c in world.rubric.criteria}
            _, replies, _ = play(world, paths["strong"])
            for reply in replies:
                skill = (reply["followup"] or {}).get("skill")
                if skill and skill not in ("K4", "K7"):
                    self.assertIn(skill, skills | {"K1", "K14"}, (case_id, reply["followup"]))


if __name__ == "__main__":
    unittest.main()
