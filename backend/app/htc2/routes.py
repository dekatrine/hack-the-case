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


def _load(attempt_id: str, owner: str) -> dict:
    raw = db.get_attempt(attempt_id, owner)
    if not raw:
        raise HTTPException(status_code=404, detail="Попытка не найдена")
    return json.loads(raw)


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


class StartRequest(BaseModel):
    caseId: str = Field(max_length=80)
    mode: Mode = "interview"
    grade: Grade = "middle"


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
    attempt = {"id": secrets.token_urlsafe(12), "state": new_state(world, payload.mode, grade),
               "opening": world.brief.question, "retries": []}
    _save(attempt, owner)
    return public_attempt(attempt)


@router.get("/attempts")
def my_attempts(x_client_id: Optional[str] = Header(default=None)):
    owner = _owner(x_client_id)
    items = []
    for raw in db.list_attempts(owner):
        attempt = json.loads(raw)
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
    world = get_world(state["case_id"], state["case_version"])
    reply = process_turn(world, state, payload.text, payload.clientTurnId)
    _save(attempt, owner)
    return {"reply": reply, "attempt": public_attempt(attempt)}


@router.post("/attempts/{attempt_id}/finish")
def finish_attempt(attempt_id: str, x_client_id: Optional[str] = Header(default=None)):
    owner = _owner(x_client_id)
    attempt = _load(attempt_id, owner)
    state = attempt["state"]
    world = get_world(state["case_id"], state["case_version"])
    if state["status"] != "finished":
        state["status"] = "finished"
        state["finished_at"] = int(time.time() * 1000)
    if not attempt.get("evaluation"):
        try:
            attempt["evaluation"] = evaluate_attempt(world, state)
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
