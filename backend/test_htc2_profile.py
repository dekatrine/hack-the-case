"""Этап 4: профиль навыков и повторение (E05), упражнения, интервью с респондентом (I04)."""
import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.dirname(__file__))
os.environ.setdefault("DB_PATH", os.path.join(tempfile.mkdtemp(), "profile.db"))
os.environ["HTC2_MODEL_NARRATIVE"] = "0"

from fastapi.testclient import TestClient  # noqa: E402

from app.htc2.exercises import EXERCISES, KINDS, by_id, check  # noqa: E402
from app.htc2.profile import DAY, build, schedule, valid_intervals  # noqa: E402
from app.htc2.worlds import load_worlds  # noqa: E402
from app.main import app  # noqa: E402

client = TestClient(app)
W = load_worlds()


def fake_attempt(case_id, at, scores, hints=0, grade="middle", retries=None, gaps=None):
    criteria = [{"criterion_id": cid, "status": "observed", "score": sc, "weight": 0.2, "gap": (gaps or {}).get(cid, "")} for cid, sc in scores.items()]
    return {"state": {"case_id": case_id, "case_version": 1, "status": "finished", "finished_at": at, "grade": grade, "mode": "interview", "hints": hints},
            "evaluation": {"criteria": criteria, "version": {"rubric": "2.0"}}, "retries": retries or []}


class Exercises(unittest.TestCase):
    def test_bank_covers_all_kinds_and_two_to_five_minutes(self):
        self.assertEqual({e["kind"] for e in EXERCISES}, set(KINDS))
        self.assertTrue(all(2 <= e["minutes"] <= 5 for e in EXERCISES))

    def test_checks(self):
        self.assertEqual(check(by_id("calc-school"), "0,3 × 3 = 0,9 п.п.")["score"], 4)
        self.assertEqual(check(by_id("calc-school"), "3 п.п.")["score"], 0)
        good = check(by_id("resp-school"), "Вспомните, как вы в последний раз записывались на урок? Что происходило после первого урока? Как вы выбирали время?")
        self.assertEqual(good["score"], 4)
        leading = check(by_id("resp-school"), "Правда ли, что было дорого? Ведь неудобно записываться? Вам не понравился преподаватель?")
        self.assertLessEqual(leading["score"], 1)
        self.assertIn("без наводящих вопросов", leading["missing"])
        crit = check(by_id("critique-school"), "Оплата второго урока ещё не известна заранее, это будущее поведение. Нельзя делить по ней, иначе ошибка. Лучше делить по ритму из анкеты до первого урока.")
        self.assertEqual(crit["score"], 4)


class Profile(unittest.TestCase):
    def test_schedule_grows_and_resets(self):
        iv = [1, 3, 7, 14]
        self.assertEqual(schedule([{"score": 2, "at": 0}], iv)["interval_days"], 1)
        self.assertEqual(schedule([{"score": 3, "at": 0}, {"score": 4, "at": 1}], iv)["interval_days"], 3)
        self.assertEqual(schedule([{"score": 4, "at": 0}] * 5, iv)["interval_days"], 14)
        self.assertEqual(schedule([{"score": 4, "at": 0}, {"score": 1, "at": 1}], iv)["interval_days"], 1)

    def test_history_repeats_transfer_and_separation(self):
        t0 = 1_000 * DAY
        attempts = [
            fake_attempt("english-school-retention", t0, {"K5": 1, "K1": 4}, gaps={"K5": "Нет альтернативы"}),
            fake_attempt("english-school-retention", t0 + DAY, {"K5": 2, "K1": 4}, gaps={"K5": "Нет альтернативы"},
                         retries=[{"criterion_id": "K5", "after": {"score": 4}, "rubric_version": "2.0", "remaining": "", "at": t0 + DAY}]),
            fake_attempt("english-school-retention", t0 + 2 * DAY, {"K5": 2}, hints=2, gaps={"K5": "Нет альтернативы"}),
        ]
        p = build(attempts, W, {}, t0 + 10 * DAY)
        k5 = next(s for s in p["skills"] if s["skill"] == "K5")
        self.assertEqual(k5["independent"]["count"], 2)
        self.assertEqual(k5["independent"]["average"], 1.5)
        self.assertEqual(k5["with_help"]["count"], 2)  # исправление и попытка с подсказками отдельно
        self.assertIn("Нет альтернативы", k5["repeated_errors"])
        self.assertEqual(len(k5["trend"]), 2)
        rec = p["recommendation"]
        self.assertEqual(rec["skill"], "K5")
        self.assertIn("Повторяется", rec["why"])
        self.assertTrue(rec["case"] and rec["case"]["industry"] != "Образование")
        self.assertTrue(rec["transfer"])
        self.assertEqual(rec["lesson"], "diagnosis")
        self.assertIn("оффер", p["note"])

    def test_incomparable_scales_are_not_mixed(self):
        t0 = 1_000 * DAY
        attempts = [fake_attempt("english-school-retention", t0, {"K1": 1}, grade="junior"),
                    fake_attempt("english-school-retention", t0 + DAY, {"K1": 4}, grade="senior")]
        k1 = next(s for s in build(attempts, W, {}, t0 + 2 * DAY)["skills"] if s["skill"] == "K1")
        self.assertEqual(len(k1["trend"]), 1)
        self.assertTrue(k1["trend_note"])

    def test_interval_validation(self):
        self.assertIsNone(valid_intervals([1, 3, 7, 14]))
        self.assertTrue(valid_intervals([3, 1]))
        self.assertTrue(valid_intervals([1]))


class Api(unittest.TestCase):
    H = {"X-Client-Id": "profile-tester-01"}

    def test_exercise_profile_and_settings(self):
        res = client.post("/api/v2/exercises/calc-school", json={"answer": "0,3 × 3 = 0,9"}, headers=self.H).json()
        self.assertEqual(res["score"], 4)
        prof = client.get("/api/v2/profile", headers=self.H).json()
        self.assertEqual(prof["volume"]["exercises"], 1)
        self.assertEqual(client.put("/api/v2/profile/settings", json={"intervals": [2, 5, 10]}, headers=self.H).json()["intervals"], [2, 5, 10])
        self.assertEqual(client.get("/api/v2/profile", headers=self.H).json()["intervals"], [2, 5, 10])
        self.assertEqual(client.put("/api/v2/profile/settings", json={"intervals": [5, 2]}, headers=self.H).status_code, 422)
        listed = client.get("/api/v2/exercises?skill=K3").json()["exercises"]
        self.assertTrue(listed and all(e["skill"] == "K3" for e in listed))
        self.assertNotIn("answer", listed[0])


class Research(unittest.TestCase):
    H = {"X-Client-Id": "research-tester-1"}

    def _run(self, questions, case_id="english-school-retention"):
        a = client.post("/api/v2/attempts", json={"caseId": case_id, "mode": "research"}, headers=self.H).json()
        self.assertIn("Анна", a["respondent"]["name"]) if case_id == "english-school-retention" else None
        replies = [client.post(f"/api/v2/attempts/{a['id']}/turns", json={"text": q, "clientTurnId": f"r{i}"}, headers=self.H).json()["reply"]
                   for i, q in enumerate(questions)]
        ev = client.post(f"/api/v2/attempts/{a['id']}/finish", headers=self.H).json()["evaluation"]
        return replies, ev

    def test_good_interview(self):
        replies, ev = self._run([
            "Вспомните, как вы в последний раз пытались записаться на следующее занятие?",
            "Что происходило после первого урока?",
            "Как вы узнали про напоминание от школы?",
            "Факт: Анна не нашла вечернее время у своего преподавателя и ушла к репетитору. Интерпретация: это может быть массовой причиной, нужно проверить данными.",
        ])
        self.assertTrue(all(r["items"][0]["kind"] == "respondent" for r in replies[:3]))
        self.assertTrue(all(r["followup"] is None for r in replies))
        k = ev["criteria"][0]
        self.assertEqual(k["criterion_id"], "K3.research")
        self.assertEqual(k["score"], 4)

    def test_leading_questions_capped(self):
        _, ev = self._run(["Правда ли, что вам было дорого?", "Ведь неудобно записываться?"])
        self.assertLessEqual(ev["criteria"][0]["score"], 2)
        self.assertEqual(ev["criteria"][0]["gap"], "Есть наводящие вопросы")

    def test_no_respondent_case_refused(self):
        res = client.post("/api/v2/attempts", json={"caseId": "saas-free-limit", "mode": "research"}, headers=self.H)
        self.assertEqual(res.status_code, 422)

    def test_answers_stay_in_profile(self):
        replies, _ = self._run(["Расскажите, что вы думаете о курсе биткоина?"], case_id="card-first-purchase")
        answer = replies[0]["items"][0]
        self.assertEqual(answer["kind"], "respondent")
        self.assertIn("ящике", answer["text"])


if __name__ == "__main__":
    unittest.main()
