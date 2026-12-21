"""Written-case generation failures (P0 3.4).

Reproduces the reported path: Product Sense → Маркетплейсы → Начальный → Тренировка →
«Подобрать сценарий». The model is mocked; no real key is used.
"""
import re
import unittest
from unittest.mock import patch

from fastapi import HTTPException
from fastapi.testclient import TestClient

from app.main import app, generate_case
from app.schemas import GenerateCaseRequest
from app.variant_cases import READY, parse_story

REPORTED = dict(industry="E-commerce / Маркетплейсы", difficulty="Начальный", mvp=True,
                interviewType="product_sense", variantId="surprise")

GOOD = """TITLE: Покупатели бросают корзину на маркетплейсе
INTRO: Ты продакт в маркетплейсе товаров для дома. За неделю 12 000 человек открыли корзину, а оплатили только 3 100. Команда хочет поднять долю оплат к концу квартала.
OPEN: Назови один шаг между корзиной и оплатой, который проверишь первым.
OPTION1: Воронка шагов оформления
DATA1: Из 12 000 открывших корзину выбор доставки прошли 7 400, до оплаты дошли 4 200, оплатили 3 100.
QUESTION1: Сравни потери на переходах и назови самый крупный.
OPTION2: Записи 30 сессий новых покупателей
DATA2: В 18 из 30 сессий человек дважды менял пункт выдачи, в 9 искал срок доставки в карточке.
QUESTION2: Какую версию о причине ухода поддерживают эти 30 сессий?
TWIST: Финансы урезали бюджет на скидки на доставку вдвое до конца квартала.
FINAL: Выбери одно изменение в оформлении и обоснуй его фактом и ограничением."""
SECRET_MARK = "СЕКРЕТНАЯ-ФРАЗА-МОДЕЛИ"


def broken(kind):
    if kind == "label_space":
        return GOOD.replace("OPTION1", "OPTION 1").replace("DATA1", "DATA 1").replace("QUESTION1", "QUESTION 1")
    if kind == "wrapped":
        return GOOD.replace("DATA1: Из 12 000", "DATA1:\nИз 12 000")
    if kind == "long":
        return GOOD.replace("оплатили 3 100.", "оплатили 3 100. " + "Часть людей возвращается позже. " * 25)
    if kind == "braces":
        return GOOD.replace("FINAL:", "FINAL: {решение}")
    raise KeyError(kind)


class ReproducedFormatSlips(unittest.TestCase):
    """Before the fix each of these answers was rejected and three of them in a row gave 502."""

    def test_common_format_slips_are_parsed(self):
        for kind in ("label_space", "wrapped", "long", "braces"):
            with self.subTest(kind=kind):
                story = parse_story(broken(kind))
                self.assertEqual(story.choices[0].option, "Воронка шагов оформления")
                self.assertLessEqual(len(story.choices[0].evidence), 650)

    def test_reported_path_succeeds_when_model_slips_in_format(self):
        with patch("app.main.call_yandex_gpt", side_effect=[broken("label_space"), broken("wrapped"), broken("long")]) as model:
            result = generate_case(GenerateCaseRequest(**REPORTED))
        self.assertEqual(model.call_count, 1)
        self.assertTrue(result.caseText.strip())
        self.assertTrue(result.caseRoute)


class FailureClassification(unittest.TestCase):
    def failure(self, side_effect, **extra):
        with patch("app.main.call_yandex_gpt", side_effect=side_effect) as model, \
                self.assertRaises(HTTPException) as error:
            generate_case(GenerateCaseRequest(**REPORTED, **extra))
        return model, error.exception

    def test_invalid_format_three_times_is_retryable_with_ready_fallback(self):
        with self.assertLogs("app.variant_cases", level="WARNING") as logs:
            model, error = self.failure([f"Ответ без меток {SECRET_MARK}"] * 5)
        self.assertEqual(model.call_count, 3)
        self.assertEqual(error.status_code, 502)
        self.assertEqual(error.detail["code"], "format")
        self.assertTrue(error.detail["retryable"])
        self.assertTrue(error.detail["fallback"])
        joined = "\n".join(logs.output)
        self.assertIn("rejected", joined)
        self.assertIn("fields:", joined)
        self.assertNotIn(SECRET_MARK, joined)

    def test_timeouts_are_retried_once_then_reported(self):
        model, error = self.failure(RuntimeError("Не удалось получить ответ от YandexGPT: таймаут запроса"))
        self.assertEqual(model.call_count, 2)
        self.assertEqual(error.status_code, 503)
        self.assertEqual(error.detail["code"], "model_unavailable")
        self.assertTrue(error.detail["retryable"])

    def test_timeout_then_good_answer_succeeds(self):
        with patch("app.main.call_yandex_gpt", side_effect=[RuntimeError("HTTP 503: busy"), GOOD]) as model:
            result = generate_case(GenerateCaseRequest(**REPORTED))
        self.assertEqual(model.call_count, 2)
        self.assertIn("корзину", result.caseText)

    def test_configuration_error_is_not_retried(self):
        model, error = self.failure(RuntimeError("YANDEX_API_KEY and YANDEX_FOLDER_ID are required"))
        self.assertEqual(model.call_count, 1)
        self.assertEqual(error.status_code, 503)
        self.assertEqual(error.detail["code"], "model_config")
        self.assertFalse(error.detail["retryable"])
        self.assertTrue(error.detail["fallback"])
        self.assertNotIn("YANDEX", error.detail["message"])

    def test_model_calls_are_bounded(self):
        with patch("app.main.call_yandex_gpt", side_effect=RuntimeError("timed out")) as model:
            with self.assertRaises(HTTPException):
                generate_case(GenerateCaseRequest(**REPORTED))
        _, kwargs = model.call_args
        self.assertLessEqual(kwargs["max_retries"] * kwargs["timeout"], 70)


class ReadyCases(unittest.TestCase):
    def test_every_direction_and_level_has_a_valid_ready_case(self):
        for direction, cases in READY["cases"].items():
            for level in READY["levels"]:
                with self.subTest(direction=direction, level=level), \
                        patch("app.main.call_yandex_gpt") as model:
                    result = generate_case(GenerateCaseRequest(**{**REPORTED, "interviewType": direction,
                                                                  "difficulty": level, "readyCase": True}))
                    model.assert_not_called()
                    self.assertEqual(result.variantId, "ready")
                    self.assertTrue(result.caseRoute)
                    self.assertGreaterEqual(len(set(re.findall(r"\d+", result.caseIntro))), 2)
            self.assertGreaterEqual(len(cases), 2)
            for case in cases:
                for level in READY["levels"].values():
                    self.assertLessEqual(len(case["finalQuestion"] + level["final"]), 220, case["id"])
                    self.assertLessEqual(len(case["twist"] + level["twist"]), 500, case["id"])

    def test_ready_cases_do_not_repeat_and_run_out_honestly(self):
        seen = []
        for _ in range(2):
            result = generate_case(GenerateCaseRequest(**REPORTED, readyCase=True, seenFingerprints=seen))
            seen += result.fingerprints
        with self.assertRaises(HTTPException) as error:
            generate_case(GenerateCaseRequest(**REPORTED, readyCase=True, seenFingerprints=seen))
        self.assertEqual(error.exception.detail["code"], "exhausted")
        self.assertFalse(error.exception.detail["fallback"])


class DuplicateProtection(unittest.TestCase):
    def test_same_request_id_returns_one_case_and_one_model_call(self):
        client = TestClient(app)
        body = {**REPORTED, "requestId": "attempt-12345678"}
        headers = {"X-Client-Id": "test-client-dup"}
        with patch("app.main.call_yandex_gpt", return_value=GOOD) as model:
            first = client.post("/api/cases/generate", json=body, headers=headers)
            second = client.post("/api/cases/generate", json=body, headers=headers)
        self.assertEqual(first.status_code, 200)
        self.assertEqual(first.json(), second.json())
        self.assertEqual(model.call_count, 1)

    def test_error_body_is_structured_for_the_client(self):
        client = TestClient(app)
        with patch("app.main.call_yandex_gpt", return_value="мусор"):
            response = client.post("/api/cases/generate", json=REPORTED, headers={"X-Client-Id": "test-client-err"})
        self.assertEqual(response.status_code, 502)
        self.assertEqual(set(response.json()["detail"]), {"code", "message", "retryable", "fallback"})


if __name__ == "__main__":
    unittest.main()
