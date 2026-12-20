import json
import unittest

from fastapi.testclient import TestClient

from app.live_interviewer import NO_DATA, LiveReplyRequest, interviewer_reply


def payload(**extra):
    base = {
        "caseIntro": "Маркетплейс. Новые покупатели реже оформляют первый заказ.",
        "question": "Какую метрику хочет изменить команда?",
        "answer": "Долю новых с первым заказом за 7 дней. Есть ли воронка по шагам?",
        "nextQuestion": "Какое допущение сильнее всего влияет на решение?",
        "dataRoom": [{"id": "variant_read_0", "title": "Воронка", "text": "Корзина 40%, оплата 22%"}],
    }
    base.update(extra)
    return LiveReplyRequest.model_validate(base)


def model(reply):
    return lambda *args, **kwargs: reply if isinstance(reply, str) else json.dumps(reply, ensure_ascii=False)


class LiveInterviewerTests(unittest.TestCase):
    def test_keeps_only_known_unopened_slices(self):
        reply = interviewer_reply(payload(opened=[]), model({
            "reaction": "Метрика понятная.", "answers": ["Да, вот воронка."],
            "reveal": ["variant_read_0", "made_up"], "probe": "", "covered": False,
        }))
        self.assertEqual(reply.reveal, ["variant_read_0"])
        reply = interviewer_reply(payload(opened=["variant_read_0"]), model({"reveal": ["variant_read_0"], "answers": ["Уже у тебя."]}))
        self.assertEqual(reply.reveal, [])

    def test_question_is_never_left_unanswered(self):
        reply = interviewer_reply(payload(), model({"reaction": "Ок.", "answers": [], "reveal": []}))
        self.assertEqual(reply.answers, [NO_DATA])

    def test_model_failure_still_answers_a_question(self):
        def broken(*args, **kwargs):
            raise RuntimeError("down")
        self.assertEqual(interviewer_reply(payload(), broken).answers, [NO_DATA])
        self.assertEqual(interviewer_reply(payload(answer="Беру конверсию в первый заказ."), broken).answers, [])

    def test_garbage_falls_back(self):
        self.assertEqual(interviewer_reply(payload(), model("не json")).answers, [NO_DATA])

    def test_probe_is_a_question_and_final_turn_is_never_skipped(self):
        reply = interviewer_reply(payload(nextQuestion=""), model({"probe": "А какой порог", "covered": True}))
        self.assertEqual(reply.probe, "А какой порог?")
        self.assertFalse(reply.covered)

    def test_endpoint_answers_without_model_key(self):
        from app.main import app
        response = TestClient(app).post("/api/interviews/reply", json=payload().model_dump())
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["answers"], [NO_DATA])


if __name__ == "__main__":
    unittest.main()


class ModelShapeTests(unittest.TestCase):
    def test_single_string_is_one_answer_and_one_slice_per_turn(self):
        room = [{"id": "a", "title": "Воронка", "text": "1"}, {"id": "b", "title": "Тест", "text": "2"}]
        reply = interviewer_reply(payload(dataRoom=room), model({"answers": "Вот воронка.", "reveal": ["a", "b"]}))
        self.assertEqual(reply.answers, ["Вот воронка."])
        self.assertEqual(reply.reveal, ["a"])


class NoiseTests(unittest.TestCase):
    def test_generic_praise_is_dropped_and_substance_kept(self):
        from app.live_interviewer import strip_praise
        self.assertEqual(strip_praise("Хороший план, продолжай."), "")
        self.assertEqual(strip_praise("Интересная мысль, давай проверим."), "")
        self.assertEqual(strip_praise("Хороший выбор, но 30% откуда?"), "Но 30% откуда?")
        self.assertEqual(strip_praise("Хороший план. Но ты не учёл сезонность."), "Но ты не учёл сезонность.")
        self.assertEqual(strip_praise("Ты сравнил группы разного стажа."), "Ты сравнил группы разного стажа.")

    def test_model_questions_become_the_probe_and_no_answers_without_a_question(self):
        statement = payload(answer="Сравню группы с избранным и без за месяц.")
        reply = interviewer_reply(statement, model({"answers": ["Какие метрики возьмёшь?"], "probe": ""}))
        self.assertEqual(reply.answers, [])
        self.assertEqual(reply.probe, "Какие метрики возьмёшь?")
        reply = interviewer_reply(statement, model({"answers": ["Таких данных нет, сделай допущение."]}))
        self.assertEqual(reply.answers, [])


class InventedNumbersTests(unittest.TestCase):
    def test_invented_figures_are_replaced_with_no_data(self):
        case = payload(caseIntro="До изменений 50 счетов в месяц, после 70.", answer="За какие месяцы сравнение?")
        reply = interviewer_reply(case, model({"answers": ["За квартал было 1500 счетов, после 2100."], "newFacts": ["1500 счетов за квартал"]}))
        self.assertEqual(reply.answers, [NO_DATA])
        self.assertEqual(reply.newFacts, [])
        reply = interviewer_reply(case, model({"answers": ["Сравнивали 50 и 70 счетов в месяц, сентябрь и октябрь."]}))
        self.assertEqual(reply.answers, ["Сравнивали 50 и 70 счетов в месяц, сентябрь и октябрь."])
