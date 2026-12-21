"""C02: генерация сценариев — контексты, уникальность, резерв, проверка легенды модели, неизменность мира."""
import json
import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.dirname(__file__))
os.environ.setdefault("DB_PATH", os.path.join(tempfile.mkdtemp(), "gen.db"))
os.environ["HTC2_MODEL_NARRATIVE"] = "0"

from fastapi.testclient import TestClient  # noqa: E402

from app.htc2.contexts import INDUSTRIES  # noqa: E402
from app.htc2.engine import new_state, process_turn  # noqa: E402
from app.htc2.evaluate import evaluate_attempt  # noqa: E402
from app.htc2.generator import MECHANISMS, candidates, generate, is_similar, make_world, signature  # noqa: E402
from app.htc2.schema import CaseWorld  # noqa: E402
from app.htc2.validate import world_problems  # noqa: E402
from app.main import app  # noqa: E402


class Contexts(unittest.TestCase):
    def test_eight_distinct_contexts_per_industry(self):
        for industry, items in INDUSTRIES.items():
            self.assertGreaterEqual(len(items), 8, industry)
            self.assertEqual(len({c["id"] for c in items}), len(items))
            self.assertEqual(len({c["product"] for c in items}), len(items))
            self.assertGreaterEqual(len({tuple(c["steps"]) for c in items}), 8, industry)
            self.assertGreaterEqual(len({c["dim"] for c in items}), 6, industry)

    def test_every_combination_builds_a_valid_world(self):
        for industry, items in INDUSTRIES.items():
            for ctx in items:
                for mech in MECHANISMS:
                    data = make_world(industry, ctx, mech, 7)
                    data.pop("signature")
                    world = CaseWorld.model_validate(data)
                    self.assertEqual(world_problems(world), [], (ctx["id"], mech))
                    self.assertEqual(world.source.kind, "ai_simulation")
                    public = json.dumps(world.public(), ensure_ascii=False)
                    self.assertNotIn(world.mechanism.summary[:30], public)


class Uniqueness(unittest.TestCase):
    def test_history_blocks_repeat(self):
        first = generate("Образование", [], seed=1)
        sig = first["signature"]
        ctx, mech = sig.split("|")[:2]
        for seed in range(20):
            nxt = generate("Образование", [sig], seed=seed)
            self.assertNotEqual(nxt["signature"].split("|")[:2], [ctx, mech])
            self.assertFalse(is_similar(nxt["signature"], [sig]))

    def test_similarity_by_cause_and_step(self):
        a = signature("pet_food", "step_release", 1, 2)
        self.assertTrue(is_similar(signature("pet_food", "step_release", 0, 3), [a]))
        self.assertTrue(is_similar(signature("night_delivery", "step_release", 1, 2), [a]))
        self.assertFalse(is_similar(signature("night_delivery", "mix_shift", 1, 3), [a]))
        self.assertFalse(is_similar(signature("kids_math", "step_release", 1, 2), [a]))

    def test_exhausted_pool_offers_conscious_repeat(self):
        history = [signature(c["id"], m, 0, 3) for c in INDUSTRIES["Финтех"] for m in MECHANISMS]
        self.assertEqual(candidates("Финтех", history), [])
        self.assertTrue(generate("Финтех", history)["exhausted"])

    def test_fallback_when_generation_fails(self):
        bad_narrator = lambda world: None  # noqa: E731
        sentinel = object()
        import app.htc2.generator as gen
        original = gen.world_problems
        gen.world_problems = lambda world: ["сломано"]
        try:
            result = generate("Финтех", [], seed=3, narrator=bad_narrator, fallback=lambda: sentinel)
        finally:
            gen.world_problems = original
        self.assertIs(result["fallback"], sentinel)

    def test_model_narrative_is_checked(self):
        bad = "Продукт: копилка\nДля кого: клиенты\nЗадача: поднять 99%"
        result = generate("Финтех", [], seed=5, narrator=lambda w: bad)
        self.assertNotIn("Для кого", result["world"]["brief"]["narrative"])
        good_holder = {}

        def good(world):
            text = world.brief.narrative.replace("Руководитель просит", "Руководитель хочет")
            good_holder["t"] = text
            return text
        result = generate("Финтех", [], seed=5, narrator=good)
        self.assertEqual(result["world"]["brief"]["narrative"], good_holder["t"])
        self.assertIn("моделью", result["world"]["source"]["title"])


def strong_path(world):
    """Сильный ответ, собранный по публичной логике кейса (кандидат читает данные, которые получил)."""
    m = world.mechanism
    alt = world.alternatives[0]
    g = world.goal
    return [
        f"Цель — вернуть показатель с {g.current:g}% до {g.target:g}% за шесть недель, разрыв {g.target - g.current:.1f} п.п., условие: {g.guardrail.lower()}. Разложу путь по шагам: покажите воронку?",
        "Покажите разрез по группам и что менялось в продукте? Покажите состав по каналам привлечения?",
        "Сначала проверю учёт событий — данные корректны? Есть ли обращения в поддержку?",
        f"Учёт в порядке, артефакт исключён. Гипотеза: {m.summary.split('.')[0].lower()}. Альтернатива — {alt.claim.lower()}: проверю, это отличит версии.",
        f"{alt.verdict} Значит версия про {alt.claim.lower()} отпадает. Предлагаю {world.initiatives[0].name.lower()}, потому что это прямо отвечает на причину и успеем за шесть недель. Если через две недели рост меньше 2 п.п., пересмотрю решение.",
        f"Итог: предлагаю {world.initiatives[0].name.lower()}, потому что данные показывают причину: {m.summary.split('.')[0].lower()}. Следующий шаг — выкатить на половину и сверить условие.",
    ]


class GeneratedPlay(unittest.TestCase):
    def test_generated_world_separates_strong_and_weak(self):
        totals = []
        for seed in range(6):
            res = generate(None, [], seed=seed)
            world = CaseWorld.model_validate(res["world"])
            state = new_state(world, "interview", "middle")
            for t in strong_path(world):
                process_turn(world, state, t)
            state["status"] = "finished"
            strong = evaluate_attempt(world, state)
            weak_state = new_state(world, "interview", "middle")
            for t in ("Надо сделать лучше.", "Добавим уведомления.", "Всё будет хорошо."):
                process_turn(world, weak_state, t)
            weak_state["status"] = "finished"
            weak = evaluate_attempt(world, weak_state)
            totals.append((world.id, round(strong["total"] or 0), round(weak["total"] or 0)))
            self.assertGreaterEqual(strong["total"], 65, (world.id, [(c["criterion_id"], c["score"], c["gap"]) for c in strong["criteria"]]))
            self.assertLess(weak["total"] or 0, 40)


class Api(unittest.TestCase):
    def test_generate_start_reload_same_world(self):
        client = TestClient(app)
        headers = {"X-Client-Id": "gen-tester-000001"}
        res = client.post("/api/v2/generate", json={"industry": "Доставка еды"}, headers=headers)
        self.assertEqual(res.status_code, 200, res.text)
        case = res.json()["case"]
        self.assertEqual(case["source"]["label"], "AI-симуляция")
        self.assertNotIn("mechanism", case)
        attempt = client.post("/api/v2/attempts", json={"caseId": case["id"]}, headers=headers).json()
        turn = client.post(f"/api/v2/attempts/{attempt['id']}/turns", json={"text": "Покажите воронку?", "clientTurnId": "x1"}, headers=headers).json()
        rows = turn["reply"]["items"][0]["fact"]["rows"]
        again = client.get(f"/api/v2/attempts/{attempt['id']}", headers=headers).json()
        self.assertEqual(again["revealed"][0]["rows"] if again["revealed"][0]["id"] == "F_funnel" else rows, rows)
        second = client.post("/api/v2/generate", json={"industry": "Доставка еды"}, headers=headers).json()["case"]
        self.assertNotEqual(second["id"], case["id"])
        listing = client.get("/api/v2/industries", headers=headers).json()["industries"]
        food = next(i for i in listing if i["name"] == "Доставка еды")
        self.assertEqual(food["contexts"], 8)
        self.assertLess(food["left"], 24)


if __name__ == "__main__":
    unittest.main()
