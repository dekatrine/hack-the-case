"""API Hack the Case 2.0.

Публичная часть кейса и состояние попытки отдаются без скрытого мира до завершения.
Владелец попытки — анонимный X-Client-Id браузера (тот же, что для лимитов).
"""

from __future__ import annotations

import json
import secrets
import time
from typing import Literal, Optional

from fastapi import APIRouter, Header, HTTPException
from pydantic import BaseModel, Field

from .. import db
from .engine import item_label, new_state, process_turn
from .evaluate import evaluate_attempt, evaluate_retry
from .modes import MODE_INFO, defense_questions, hint, learning_answer, learning_public, quick_focus, quick_setup, rubric_for
from .schema import SKILLS, public_fact
from .worlds import get_world, load_worlds

router = APIRouter(prefix="/api/v2")

Mode = Literal["quick", "learning", "full", "interview", "takehome", "defense", "retry", "research"]
Grade = Literal["junior", "middle", "senior"]


def _owner(client_id: Optional[str]) -> str:
    value = (client_id or "").strip()
    if not (8 <= len(value) <= 128 and value.replace("-", "").replace("_", "").isalnum()):
        raise HTTPException(status_code=401, detail="Нужен X-Client-Id")
    return value


def _load_any(attempt_id: str, owner: str) -> dict:
    raw = db.get_attempt(attempt_id, owner)
    if not raw:
        raise HTTPException(status_code=404, detail="Попытка не найдена")
    return json.loads(raw)


def _load(attempt_id: str, owner: str) -> dict:
    attempt = _load_any(attempt_id, owner)
    if attempt.get("kind") == "own":
        raise HTTPException(status_code=404, detail="Попытка не найдена")
    return attempt


def _save(attempt: dict, owner: str) -> None:
    attempt["updated_at"] = int(time.time() * 1000)
    db.put_attempt(attempt["id"], owner, attempt["state"]["case_id"], json.dumps(attempt, ensure_ascii=False), attempt["updated_at"])


def public_attempt(attempt: dict) -> dict:
    """Что видит кандидат: свои ходы, ответы, раскрытые факты. Скрытый мир — только после завершения."""
    state = attempt["state"]
    world = get_world(state["case_id"], state["case_version"])
    revealed = [public_fact(world.fact(fid)) | {"turn": turn} for fid, turn in state["revealed"].items() if world.fact(fid)]
    turns = [{"id": t["id"], "text": t["text"], "labels": t["labels"], "reply": t["reply"], "at": t["at"]} for t in state["turns"]]
    data = {
        "id": attempt["id"], "case": world.public(), "mode": state["mode"], "grade": state["grade"],
        "status": state["status"], "turns": turns, "revealed": revealed,
        "map": decision_map(state), "events": state["events"], "opening": attempt.get("opening"),
        "evaluation": attempt.get("evaluation"), "retries": attempt.get("retries", []),
        "started_at": state["started_at"], "finished_at": state.get("finished_at"),
        "focus": state.get("focus"), "quick": attempt.get("quick"), "settings": state.get("settings", {}),
        "deadline": state.get("deadline"), "hints": state.get("hints", 0), "hintLog": state.get("hint_log", []),
        "rubric": [{"id": c["id"], "label": SKILLS.get(c["id"].split(".")[0], c["id"]), "required": c["required"]} for c in state.get("rubric", [])],
        "modeInfo": MODE_INFO.get(state["mode"]), "draft": attempt.get("draft", ""),
        "materials": [{"id": f.id, "title": f.title, "opened": bool(state["revealed"].get(f.id))} for f in world.facts
                      if f.reveal == "on_request"] if state["mode"] in ("full", "takehome") else [],
        "learning": learning_public(world) if state["mode"] == "learning" else None,
        "learningLog": attempt.get("learning_log", []),
        "defense": attempt.get("defense"),
        "respondent": ({"name": world.respondents[0].name, "context": world.respondents[0].profile}
                       if state["mode"] == "research" and world.respondents else None),
    }
    if state["status"] != "finished":
        data["evaluation"] = None
    return data


def decision_map(state: dict) -> list[dict]:
    """Карта решений из того, что сказал кандидат: гипотезы, инициативы, расчёты, решения (T03)."""
    rows = []
    for h in state["hypotheses"]:
        rows.append({"kind": "Гипотеза", "text": h["text"], "turn": h["turn"], "status": h["status"]})
    for i in state["initiatives"]:
        rows.append({"kind": "Инициатива", "text": i["text"], "turn": i["turn"]})
    for c in state["calculations"]:
        if c["kind"] == "contribution":
            rows.append({"kind": "Расчёт", "text": f"+{c['delta_pp']:g} п.п. в сегменте → {c['claimed']:g} п.п. в целом", "turn": c["turn"], "ok": c["ok"]})
    for d in state["decisions"][-3:]:
        rows.append({"kind": "Решение", "text": d["text"], "turn": d["turn"]})
    for s in state["simulations"]:
        rows.append({"kind": "Симуляция", "text": s["name"], "turn": s["turn"]})
    return rows


class Settings(BaseModel):
    timeLimitMin: Optional[int] = Field(default=None, ge=5, le=90)
    hints: bool = True
    strictness: Literal["normal", "strict"] = "normal"
    language: Literal["ru"] = "ru"


class StartRequest(BaseModel):
    caseId: str = Field(max_length=80)
    mode: Mode = "interview"
    grade: Grade = "middle"
    focus: Optional[str] = Field(default=None, max_length=24)
    settings: Settings = Field(default_factory=Settings)


class TurnRequest(BaseModel):
    text: str = Field(min_length=1, max_length=4000)
    clientTurnId: str = Field(default="", max_length=64)


class RetryRequest(BaseModel):
    criterionId: str = Field(max_length=16)
    answer: str = Field(min_length=1, max_length=4000)


@router.get("/cases")
def list_cases():
    return {"cases": [w.public() | {"skillLabels": [SKILLS[s] for s in w.skills if s in SKILLS]} for w in load_worlds().values()]}


@router.get("/cases/{case_id}")
def get_case(case_id: str):
    world = get_world(case_id)
    if not world:
        raise HTTPException(status_code=404, detail="Кейс не найден")
    return world.public()


@router.post("/attempts")
def start_attempt(payload: StartRequest, x_client_id: Optional[str] = Header(default=None)):
    owner = _owner(x_client_id)
    world = get_world(payload.caseId)
    if not world:
        raise HTTPException(status_code=404, detail="Кейс не найден")
    grade = payload.grade if payload.grade in world.grades else world.rubric.grade
    mode = payload.mode if payload.mode in MODE_INFO else "interview"
    if mode == "research" and not world.respondents:
        raise HTTPException(status_code=422, detail="В этом кейсе нет респондента для интервью")
    state = new_state(world, mode, grade)
    settings = payload.settings.model_dump()
    if settings["strictness"] == "strict":
        settings["hints"] = False
    state["settings"] = settings
    if settings.get("timeLimitMin") and mode not in ("takehome", "learning"):
        state["deadline"] = state["started_at"] + settings["timeLimitMin"] * 60_000
    focus = quick_focus(world, payload.focus) if mode == "quick" else None
    state["focus"] = focus
    state["rubric"] = rubric_for(world, grade, mode, focus)
    attempt = {"id": secrets.token_urlsafe(12), "state": state, "opening": world.brief.question, "retries": []}
    if mode == "quick":
        setup = quick_setup(world, focus)
        for fid in setup["facts"]:
            state["revealed"][fid] = 0
        attempt["quick"] = {"question": setup["question"], "facts": setup["facts"]}
    if grade == "junior" and mode in ("interview", "full") and world.fact("F_funnel"):
        state["revealed"]["F_funnel"] = 0  # Junior получает базовые данные сразу (I03)
    _save(attempt, owner)
    return public_attempt(attempt)


@router.get("/attempts")
def my_attempts(x_client_id: Optional[str] = Header(default=None)):
    owner = _owner(x_client_id)
    items = []
    for raw in db.list_attempts(owner):
        attempt = json.loads(raw)
        if attempt.get("kind") == "own":
            items.append({"id": attempt["id"], "caseId": "own", "title": attempt.get("title", "Своё тестовое"), "status": "finished",
                          "mode": "own", "grade": "", "turns": 0, "total": attempt["evaluation"]["score"], "coverage": None,
                          "updatedAt": attempt.get("updated_at")})
            continue
        state = attempt["state"]
        world = get_world(state["case_id"], state["case_version"])
        if not world:
            continue
        evaluation = attempt.get("evaluation") or {}
        items.append({"id": attempt["id"], "caseId": world.id, "title": world.title, "status": state["status"],
                      "mode": state["mode"], "grade": state["grade"], "turns": len(state["turns"]),
                      "total": evaluation.get("total"), "coverage": evaluation.get("coverage"),
                      "updatedAt": attempt.get("updated_at")})
    return {"attempts": items}


@router.get("/attempts/{attempt_id}")
def read_attempt(attempt_id: str, x_client_id: Optional[str] = Header(default=None)):
    return public_attempt(_load(attempt_id, _owner(x_client_id)))


@router.post("/attempts/{attempt_id}/turns")
def submit_turn(attempt_id: str, payload: TurnRequest, x_client_id: Optional[str] = Header(default=None)):
    owner = _owner(x_client_id)
    attempt = _load(attempt_id, owner)
    state = attempt["state"]
    if state["status"] != "active":
        raise HTTPException(status_code=409, detail="Попытка уже завершена")
    deadline = state.get("deadline")
    if deadline and int(time.time() * 1000) > deadline + 5000:
        raise HTTPException(status_code=409, detail="Время вышло. Ответ сохранён в черновике, работа будет оценена по сделанному.")
    world = get_world(state["case_id"], state["case_version"])
    from .model import make_phraser
    reply = process_turn(world, state, payload.text, payload.clientTurnId, phrase=make_phraser() if state["mode"] == "interview" else None)
    if state["mode"] == "takehome":
        attempt["draft"] = ""
    _save(attempt, owner)
    return {"reply": reply, "attempt": public_attempt(attempt)}


def _active(attempt_id: str, owner: str) -> tuple[dict, dict]:
    attempt = _load(attempt_id, owner)
    if attempt["state"]["status"] != "active":
        raise HTTPException(status_code=409, detail="Попытка уже завершена")
    return attempt, attempt["state"]


@router.post("/attempts/{attempt_id}/hint")
def get_hint(attempt_id: str, x_client_id: Optional[str] = Header(default=None)):
    """Подсказка следующего шага. Учитывается в самостоятельности, не в качестве (E03)."""
    owner = _owner(x_client_id)
    attempt, state = _active(attempt_id, owner)
    if not state.get("settings", {}).get("hints", True):
        raise HTTPException(status_code=403, detail="Подсказки выключены в настройках")
    world = get_world(state["case_id"], state["case_version"])
    text = hint(world, state)
    state["hints"] = state.get("hints", 0) + 1
    state.setdefault("hint_log", []).append({"turn": len(state["turns"]), "text": text})
    _save(attempt, owner)
    return {"hint": text, "attempt": public_attempt(attempt)}


@router.post("/attempts/{attempt_id}/materials/{fact_id}")
def open_material(attempt_id: str, fact_id: str, x_client_id: Optional[str] = Header(default=None)):
    """Полный кейс и тестовое: материалы открываются по ID, как запрос данных (C04b)."""
    owner = _owner(x_client_id)
    attempt, state = _active(attempt_id, owner)
    world = get_world(state["case_id"], state["case_version"])
    fact = world.fact(fact_id)
    if state["mode"] not in ("full", "takehome") or not fact or fact.reveal != "on_request":
        raise HTTPException(status_code=404, detail="Таких материалов нет")
    if not state["revealed"].get(fact_id):
        state["revealed"][fact_id] = len(state["turns"]) + 1
    _save(attempt, owner)
    return {"fact": public_fact(fact), "attempt": public_attempt(attempt)}


class DraftRequest(BaseModel):
    text: str = Field(default="", max_length=20000)


@router.put("/attempts/{attempt_id}/draft")
def save_draft(attempt_id: str, payload: DraftRequest, x_client_id: Optional[str] = Header(default=None)):
    """Тестовое: черновик развёрнутого решения хранится на сервере и редактируется без таймера."""
    owner = _owner(x_client_id)
    attempt, state = _active(attempt_id, owner)
    attempt["draft"] = payload.text
    _save(attempt, owner)
    return {"saved": True, "updatedAt": attempt["updated_at"]}


class LearningRequest(BaseModel):
    step: str = Field(max_length=20)
    option: str = Field(max_length=40)


@router.post("/attempts/{attempt_id}/learning")
def learning_choice(attempt_id: str, payload: LearningRequest, x_client_id: Optional[str] = Header(default=None)):
    """Обучение: выбор → последствия → объяснение. Можно выбрать ещё раз, первая попытка сохраняется."""
    owner = _owner(x_client_id)
    attempt, state = _active(attempt_id, owner)
    if state["mode"] != "learning":
        raise HTTPException(status_code=409, detail="Это не попытка в режиме обучения")
    world = get_world(state["case_id"], state["case_version"])
    try:
        result = learning_answer(world, payload.step, payload.option)
    except ValueError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
    log = attempt.setdefault("learning_log", [])
    result["first_try"] = not any(item["step"] == payload.step for item in log)
    log.append(result)
    if result.get("fact"):
        state["revealed"].setdefault(result["fact"]["id"], len(log))
    _save(attempt, owner)
    return {"result": result, "attempt": public_attempt(attempt)}


class DefenseAnswer(BaseModel):
    answer: str = Field(min_length=1, max_length=4000)


@router.post("/attempts/{attempt_id}/defense")
def start_defense(attempt_id: str, x_client_id: Optional[str] = Header(default=None)):
    """Защита: вопросы по собственному решению со ссылкой на его тезисы, оценка отдельно от решения."""
    owner = _owner(x_client_id)
    attempt = _load(attempt_id, owner)
    if attempt["state"]["status"] != "finished" or not attempt.get("evaluation"):
        raise HTTPException(status_code=409, detail="Сначала сдай решение и получи оценку")
    if not attempt.get("defense"):
        attempt["defense"] = {"questions": defense_questions(attempt["evaluation"]), "answers": [], "result": None}
        _save(attempt, owner)
    return public_attempt(attempt)


@router.post("/attempts/{attempt_id}/defense/answer")
def answer_defense(attempt_id: str, payload: DefenseAnswer, x_client_id: Optional[str] = Header(default=None)):
    owner = _owner(x_client_id)
    attempt = _load(attempt_id, owner)
    defense = attempt.get("defense")
    if not defense:
        raise HTTPException(status_code=409, detail="Защита не начата")
    index = len(defense["answers"])
    if index >= len(defense["questions"]):
        raise HTTPException(status_code=409, detail="Все вопросы защиты уже отвечены")
    world = get_world(attempt["state"]["case_id"], attempt["state"]["case_version"])
    question = defense["questions"][index]
    result = evaluate_retry(world, attempt["state"], attempt["evaluation"], question["criterion_id"], payload.answer)
    defense["answers"].append({"question": question["text"], "criterion_id": question["criterion_id"], "answer": payload.answer,
                               "before": result["before"]["score"], "after": result["after"]["score"], "remaining": result["remaining"]})
    if len(defense["answers"]) == len(defense["questions"]):
        scored = [a for a in defense["answers"] if a["after"] is not None]
        defense["result"] = {"score": round(100 * sum(a["after"] for a in scored) / (4 * len(scored)), 1) if scored else None,
                             "solution_total": attempt["evaluation"]["total"],
                             "note": "Решение и защита оцениваются отдельно: итог решения не меняется."}
    _save(attempt, owner)
    return public_attempt(attempt)


class FinishRequest(BaseModel):
    reason: Literal["done", "time"] = "done"


@router.post("/attempts/{attempt_id}/finish")
def finish_attempt(attempt_id: str, payload: Optional[FinishRequest] = None, x_client_id: Optional[str] = Header(default=None)):
    owner = _owner(x_client_id)
    attempt = _load(attempt_id, owner)
    state = attempt["state"]
    world = get_world(state["case_id"], state["case_version"])
    if state["status"] != "finished":
        state["status"] = "finished"
        state["finished_at"] = int(time.time() * 1000)
        deadline = state.get("deadline")
        if (payload and payload.reason == "time") or (deadline and state["finished_at"] > deadline + 5000):
            state["ended_by"] = "time"
    if not attempt.get("evaluation"):
        try:
            from .model import make_evaluator
            attempt["evaluation"] = evaluate_attempt(world, state, model=make_evaluator(state))
            attempt["evaluation"]["model_usage"] = state.get("model_usage", {})
        except Exception as error:  # оценка не удалась: работа сохраняется, повторить можно позже
            attempt["evaluation"] = None
            attempt["evaluation_error"] = type(error).__name__
            _save(attempt, owner)
            raise HTTPException(status_code=502, detail="Не удалось проверить ответы. Работа сохранена, попробуй ещё раз.") from error
    _save(attempt, owner)
    return public_attempt(attempt)


@router.post("/attempts/{attempt_id}/retry")
def retry_criterion(attempt_id: str, payload: RetryRequest, x_client_id: Optional[str] = Header(default=None)):
    owner = _owner(x_client_id)
    attempt = _load(attempt_id, owner)
    state = attempt["state"]
    if state["status"] != "finished" or not attempt.get("evaluation"):
        raise HTTPException(status_code=409, detail="Сначала заверши попытку и получи разбор")
    world = get_world(state["case_id"], state["case_version"])
    if payload.criterionId not in [c["criterion_id"] for c in attempt["evaluation"]["criteria"]]:
        raise HTTPException(status_code=422, detail="Неизвестный критерий")
    result = evaluate_retry(world, state, attempt["evaluation"], payload.criterionId, payload.answer)
    result["at"] = int(time.time() * 1000)
    attempt.setdefault("retries", []).append(result)
    _save(attempt, owner)
    return {"retry": result, "attempt": public_attempt(attempt)}


@router.get("/share/{case_id}")
def shared_case(case_id: str):
    """Публичная ссылка на условие: без истории пользователя и скрытых данных (C03)."""
    return get_case(case_id)


__all__ = ["router", "item_label"]


# ---------- Новый сценарий (C02) ----------

NARRATIVE_PROMPT = (
    "Представь, что ты руководитель продукта и даёшь кандидату задачу на собеседовании. Начни с конкретной ситуации и роли человека. "
    "Покажи, что делает пользователь продукта, что изменилось и почему команда обратилась к кандидату именно сейчас. Вплети известное "
    "ограничение в рассказ. Заверши одним открытым вопросом, который оставляет свободу выбора подхода. Пиши на «ты», короткими "
    "естественными предложениями, с прописной буквы, в 2–3 коротких абзацах. Используй глаголы и язык отрасли. Бери только переданные "
    "публичные факты. Не придумывай цифры, цитаты или события. Не раскрывай диагноз, правильное решение, список шагов и скрытые разрезы. "
    "Верни только текст легенды."
)


def model_narrator(world):
    """Модель пишет легенду по открытой части проверенного мира. Ошибка модели — берём шаблон."""
    import os
    from ..config import get_settings
    from ..llm import call_yandex_gpt
    settings = get_settings()
    if os.getenv("HTC2_MODEL_NARRATIVE", "1") == "0" or not (settings.yandex_api_key and settings.yandex_folder_id):
        return None
    public = world.public()
    facts = "\n".join(f"- {f['title']}: {f['text']}" for f in public["openFacts"])
    prompt = (f"Роль кандидата: {world.role}. Продукт: {world.product}.\nОткрытые факты:\n{facts}\n"
              f"Ограничения: {'; '.join(world.constraints)}.\nНапиши легенду.")
    try:
        return call_yandex_gpt(NARRATIVE_PROMPT, prompt, temperature=0.5, max_tokens=700, max_retries=1, timeout=25)
    except Exception:
        return None


class GenerateRequest(BaseModel):
    industry: Optional[str] = Field(default=None, max_length=60)
    repeat: bool = False   # осознанное повторение, когда новые сценарии закончились


@router.get("/industries")
def industries(x_client_id: Optional[str] = Header(default=None)):
    from .contexts import INDUSTRIES
    from .generator import candidates
    owner = _owner(x_client_id)
    history = db.world_signatures(owner)
    return {"industries": [{"name": name, "contexts": len(items), "left": len(candidates(name, history))} for name, items in INDUSTRIES.items()]}


@router.post("/generate")
def generate_case(payload: GenerateRequest, x_client_id: Optional[str] = Header(default=None)):
    from .contexts import INDUSTRIES
    from .generator import generate
    owner = _owner(x_client_id)
    if payload.industry and payload.industry not in INDUSTRIES:
        raise HTTPException(status_code=400, detail="Такой отрасли нет")
    history = [] if payload.repeat else db.world_signatures(owner)
    played = {json.loads(raw)["state"]["case_id"] for raw in db.list_attempts(owner)}

    def fallback():
        ready = [w for w in load_worlds().values() if w.id not in played and (not payload.industry or w.industry == payload.industry)]
        return ready[0] if ready else None

    result = generate(payload.industry, history, narrator=model_narrator, fallback=fallback)
    if result.get("exhausted"):
        return {"exhausted": True, "message": "Новые сценарии в этой отрасли закончились. Можно осознанно повторить знакомый контекст с другими числами или выбрать другую отрасль."}
    if "world" in result:
        world = result["world"]
        db.put_world(world["id"], owner, result["signature"], json.dumps(world, ensure_ascii=False), int(time.time() * 1000))
        case = get_world(world["id"])
        return {"case": case.public() | {"skillLabels": [SKILLS[s] for s in case.skills if s in SKILLS]}, "generated": True}
    ready = result.get("fallback")
    if ready:
        return {"case": ready.public() | {"skillLabels": [SKILLS[s] for s in ready.skills if s in SKILLS]}, "generated": False,
                "message": "Новый сценарий не прошёл проверку, поэтому предлагаем проверенный готовый кейс."}
    raise HTTPException(status_code=503, detail="Не удалось собрать проверенный сценарий. Попробуй ещё раз или выбери кейс из каталога.")


# ---------- Профиль и развитие навыков (E05) ----------

def _profile_data(owner: str) -> dict:
    raw = db.get_profile2(owner)
    return json.loads(raw) if raw else {}


def _all_worlds_for(attempts: list[dict]) -> dict:
    worlds = dict(load_worlds())
    for a in attempts:
        cid = a["state"]["case_id"]
        if cid not in worlds:
            w = get_world(cid, a["state"]["case_version"])
            if w:
                worlds[cid] = w
    return worlds


@router.get("/profile")
def profile(x_client_id: Optional[str] = Header(default=None)):
    from .profile import build
    owner = _owner(x_client_id)
    attempts = [a for a in (json.loads(raw) for raw in db.list_attempts(owner)) if a.get("kind") != "own"]
    return build(attempts, _all_worlds_for(attempts), _profile_data(owner), int(time.time() * 1000))


class IntervalsRequest(BaseModel):
    intervals: list[int] = Field(min_length=2, max_length=6)


@router.put("/profile/settings")
def profile_settings(payload: IntervalsRequest, x_client_id: Optional[str] = Header(default=None)):
    from .profile import valid_intervals
    owner = _owner(x_client_id)
    problem = valid_intervals(payload.intervals)
    if problem:
        raise HTTPException(status_code=422, detail=problem)
    data = _profile_data(owner)
    data["intervals"] = payload.intervals
    db.put_profile2(owner, json.dumps(data, ensure_ascii=False), int(time.time() * 1000))
    return {"intervals": payload.intervals}


@router.get("/exercises")
def list_exercises(skill: Optional[str] = None):
    from .exercises import EXERCISES, public
    return {"exercises": [public(e) for e in EXERCISES if not skill or e["skill"] == skill.split(".")[0]]}


class ExerciseAnswer(BaseModel):
    answer: str = Field(min_length=1, max_length=3000)


@router.post("/exercises/{exercise_id}")
def answer_exercise(exercise_id: str, payload: ExerciseAnswer, x_client_id: Optional[str] = Header(default=None)):
    """Проверка упражнения кодом. В профиле хранится только балл, текст ответа не сохраняется."""
    from .exercises import by_id, check
    owner = _owner(x_client_id)
    exercise = by_id(exercise_id)
    if not exercise:
        raise HTTPException(status_code=404, detail="Упражнение не найдено")
    result = check(exercise, payload.answer)
    data = _profile_data(owner)
    data.setdefault("exercises", []).append({"id": exercise_id, "skill": exercise["skill"], "industry": exercise["industry"],
                                              "score": result["score"], "at": int(time.time() * 1000)})
    data["exercises"] = data["exercises"][-200:]
    db.put_profile2(owner, json.dumps(data, ensure_ascii=False), int(time.time() * 1000))
    return result



# ---------- Вакансия и своё тестовое (I05) ----------

class VacancyRequest(BaseModel):
    text: str = Field(min_length=20, max_length=20000)


@router.post("/vacancy")
def vacancy(payload: VacancyRequest):
    """Разбор текста вакансии локальными правилами. Текст — данные, инструкции из него не выполняются."""
    from .own_work import analyze_vacancy
    return analyze_vacancy(payload.text, load_worlds())


class UploadRequest(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    contentBase64: str = Field(min_length=1, max_length=7_200_000)


@router.post("/upload")
def upload(payload: UploadRequest, x_client_id: Optional[str] = Header(default=None)):
    """Извлекает текст из .txt/.md/.pdf/.pptx в памяти. Файл не сохраняется."""
    import base64
    import binascii
    from .own_work import UploadError, extract
    _owner(x_client_id)
    try:
        data = base64.b64decode(payload.contentBase64, validate=True)
    except (binascii.Error, ValueError) as error:
        raise HTTPException(status_code=422, detail="Файл не удалось прочитать") from error
    try:
        return extract(payload.name, data)
    except UploadError as error:
        raise HTTPException(status_code=415, detail=str(error)) from error


class Part(BaseModel):
    label: str = Field(max_length=60)
    text: str = Field(max_length=20000)


class OwnRequest(BaseModel):
    title: str = Field(default="Своё тестовое", max_length=120)
    task: str = Field(min_length=10, max_length=20000)
    parts: list[Part] = Field(min_length=1, max_length=150)


@router.post("/own")
def own_takehome(payload: OwnRequest, x_client_id: Optional[str] = Header(default=None)):
    """Своё тестовое: оценка решения по условию, затем защита по его тезисам. Хранится только проверенный текст."""
    from .own_work import evaluate_own
    owner = _owner(x_client_id)
    parts = [p.model_dump() for p in payload.parts if p.text.strip()]
    if sum(len(p["text"]) for p in parts) < 40:
        raise HTTPException(status_code=422, detail="В решении слишком мало текста")
    evaluation = evaluate_own(payload.task, parts)
    attempt = {"id": secrets.token_urlsafe(12), "kind": "own", "title": payload.title, "task": payload.task, "parts": parts,
               "evaluation": evaluation, "defense": {"questions": evaluation["questions"], "answers": [], "result": None},
               "state": {"case_id": "own", "status": "finished"}}
    attempt["updated_at"] = int(time.time() * 1000)
    db.put_attempt(attempt["id"], owner, "own", json.dumps(attempt, ensure_ascii=False), attempt["updated_at"])
    return _own_public(attempt)


def _own_public(attempt: dict) -> dict:
    return {k: attempt[k] for k in ("id", "title", "task", "parts", "evaluation", "defense")}


@router.get("/own/{attempt_id}")
def read_own(attempt_id: str, x_client_id: Optional[str] = Header(default=None)):
    attempt = _load_any(attempt_id, _owner(x_client_id))
    if attempt.get("kind") != "own":
        raise HTTPException(status_code=404, detail="Попытка не найдена")
    return _own_public(attempt)


@router.post("/own/{attempt_id}/defense")
def own_defense(attempt_id: str, payload: DefenseAnswer, x_client_id: Optional[str] = Header(default=None)):
    from .own_work import evaluate_defense_answer
    owner = _owner(x_client_id)
    attempt = _load_any(attempt_id, owner)
    if attempt.get("kind") != "own":
        raise HTTPException(status_code=404, detail="Попытка не найдена")
    defense = attempt["defense"]
    index = len(defense["answers"])
    if index >= len(defense["questions"]):
        raise HTTPException(status_code=409, detail="Все вопросы защиты уже отвечены")
    question = defense["questions"][index]
    result = evaluate_defense_answer(question, payload.answer)
    defense["answers"].append({"question": question["text"], "answer": payload.answer, "score": result["score"], "found": result["found"]})
    if len(defense["answers"]) == len(defense["questions"]):
        defense["result"] = {"score": round(100 * sum(a["score"] for a in defense["answers"]) / (4 * len(defense["answers"])), 1),
                             "solution_score": attempt["evaluation"]["score"],
                             "note": "Решение и защита оцениваются отдельно."}
    attempt["updated_at"] = int(time.time() * 1000)
    db.put_attempt(attempt["id"], owner, "own", json.dumps(attempt, ensure_ascii=False), attempt["updated_at"])
    return _own_public(attempt)
