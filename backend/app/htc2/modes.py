"""Режимы практики (I01) и грейды (I03).

Режим меняет поведение интервьюера и состав оценки, но не мир кейса:
- interview — свободный диалог, один следующий вопрос за ход;
- full — самостоятельная проработка с материалами, без наводящих вопросов;
- quick — один навык: вопрос, ответ, разбор, исправление;
- learning — выбор или текст, последствия, объяснение, ещё одна попытка;
- takehome — развёрнутое решение без таймера, сохранение черновика, затем защита;
- defense — вопросы по собственному решению со ссылкой на его тезисы.

Грейд адаптирует рубрику заранее: Junior не теряет баллы за требования Senior.
"""

from __future__ import annotations

from typing import Optional

from .schema import CaseWorld, Criterion

MODE_INFO = {
    "quick": {"label": "Быстрая практика", "minutes": "3–7 мин", "result": "Балл одного навыка и исправление"},
    "learning": {"label": "Обучение", "minutes": "10–20 мин", "result": "Объяснение каждого выбора и ещё одна попытка"},
    "full": {"label": "Полный кейс", "minutes": "20–40 мин", "result": "Разбор по всем навыкам кейса"},
    "interview": {"label": "Собеседование", "minutes": "20–45 мин", "result": "Подробный разбор с цитатами"},
    "takehome": {"label": "Тестовое", "minutes": "Без таймера", "result": "Оценка решения, затем защита"},
    "research": {"label": "Интервью с пользователем", "minutes": "10–15 мин", "result": "Оценка вопросов респонденту"},
}

# Требования, которые оцениваются только с определённого грейда
SENIOR_ONLY = {"K10", "K11", "K15"}
MIDDLE_PLUS = {"K4.data_quality", "K13"}
SENIOR_ADD = [("K13", 0.10, "Решение с учётом конфликта целей и условия пересмотра"), ("K10", 0.10, "Экономика эффекта и затрат")]


def rubric_for(world: CaseWorld, grade: str, mode: str = "interview", focus: Optional[str] = None) -> list[dict]:
    """Рубрика попытки: [{id, weight, expected, required}]. Веса обязательных критериев дают 1."""
    criteria = [{"id": c.id, "weight": c.weight, "expected": c.expected, "required": True} for c in world.rubric.criteria]
    if mode == "research":
        return [{"id": "K3.research", "weight": 1.0, "expected": ["Открытые вопросы о прошлом поведении, без наведения, факты отдельно от интерпретаций"], "required": True}]
    if mode == "quick" and focus:
        return [c | {"weight": 1.0 if c["id"] == focus else 0.0, "required": c["id"] == focus} for c in criteria]
    if grade == "junior":
        for c in criteria:
            if c["id"].split(".")[0] in SENIOR_ONLY or c["id"] in MIDDLE_PLUS:
                c["required"] = False
    elif grade == "senior":
        present = {c["id"].split(".")[0] for c in criteria}
        for cid, weight, expected in SENIOR_ADD:
            if cid not in present:
                for c in criteria:
                    c["weight"] *= (1 - weight)
                criteria.append({"id": cid, "weight": weight, "expected": [expected], "required": True})
    required = [c for c in criteria if c["required"]]
    if len(required) < 3:  # слишком мало для честного итога: оставляем рубрику кейса
        for c in criteria:
            c["required"] = True
        required = criteria
    total = sum(c["weight"] for c in required)
    for c in criteria:
        c["weight"] = round(c["weight"] / total, 6) if c["required"] else 0.0
    return criteria


QUICK = {
    "K1": ("Сформулируй задачу: какой показатель, какой разрыв до цели и что нельзя ухудшить?", []),
    "K2": ("Из каких частей складывается показатель и с какой части ты начнёшь?", ["F_funnel"]),
    "K3": ("Каких пользователей проблема касается сильнее всего и по какому признаку их можно выделить заранее?", ["F_funnel", "segment"]),
    "K4": ("Посмотри на данные. Где именно теряются пользователи и что из этого следует?", ["F_funnel", "segment"]),
    "K5": ("Какая у тебя версия причины, какая альтернатива и какой факт их различит?", ["F_funnel", "segment", "F_releases"]),
    "K6": ("Опиши решение: для кого, в какой момент оно срабатывает и какая минимальная версия проверит идею?", ["F_funnel", "segment", "F_releases"]),
    "K7": ("Какой вариант выберешь первым и почему не другие? Назови условие, при котором поменяешь приоритет.", ["F_funnel", "segment", "options"]),
    "K8": ("По какой метрике и при каком пороге решишь, что изменение удачное, и что не должно ухудшиться?", ["options"]),
    "K9": ("Как проверишь первое изменение: кто попадёт в тест, какое правило решения и что может исказить результат?", ["options"]),
    "K10": ("Посчитай экономику: сколько стоит изменение и какой эффект в деньгах оно даст?", ["money", "options"]),
    "K11": ("Какое направление выбираешь и от чего ради него откажешься?", ["segment", "options"]),
    "K12": ("Что может пойти не так после запуска и по какому сигналу ты это заметишь?", ["options"]),
    "K13": ("Какое решение принимаешь сейчас и при каком условии его пересмотришь?", ["F_funnel", "segment", "options"]),
    "K14": ("Подведи итог для руководителя в трёх предложениях: что делаем, почему и какой следующий шаг?", ["F_funnel", "segment", "F_releases"]),
    "K15": ("Пока ты работал, бюджет урезали вдвое. Что сохранишь из плана и что поменяешь?", ["options"]),
}
MONEY_FACTS = ("F_price", "F_margin", "F_fee", "F_ads", "F_delivery_cost", "F_check")


def quick_focus(world: CaseWorld, preferred: Optional[str] = None) -> str:
    ids = [c.id for c in world.rubric.criteria]
    if preferred:
        match = next((i for i in ids if i == preferred or i.split(".")[0] == preferred), None)
        if match:
            return match
    return max(world.rubric.criteria, key=lambda c: c.weight).id


def quick_setup(world: CaseWorld, focus: str) -> dict:
    """Вопрос и данные для быстрой практики. Данные выдаются по ID из того же мира."""
    question, needs = QUICK.get(focus.split(".")[0], QUICK["K4"])
    facts: list[str] = []
    for need in needs:
        if need == "segment" and world.segment_fact:
            facts.append(world.segment_fact)
        elif need == "money":
            facts.extend(f for f in MONEY_FACTS if world.fact(f))
        elif need.startswith("F_") and world.fact(need):
            facts.append(need)
    options = None
    if "options" in needs:
        options = [i.name for i in world.initiatives]
        question = question + " Варианты команды: " + "; ".join(options) + "."
    return {"question": question, "facts": facts, "options": options}


def hint(world: CaseWorld, state: dict) -> str:
    """Подсказка следующего шага без готового ответа. Счётчик подсказок идёт в самостоятельность (E03)."""
    revealed = {k for k, v in state["revealed"].items() if v}
    if "F_funnel" in [f.id for f in world.facts] and "F_funnel" not in revealed:
        return "Начни с пути пользователя: на каком шаге теряется больше всего?"
    if world.segment_fact and world.segment_fact not in revealed:
        table = world.fact(world.segment_fact)
        return f"Посмотри разрез «{table.title.lower()}»: одинаково ли изменился показатель в группах?"
    if not state["hypotheses"]:
        return "Сформулируй версию: что изменилось, у кого и когда?"
    if not state["flags"].get("alternative"):
        return "Какая другая причина могла дать такое же падение и какой факт её отличит?"
    if not state["initiatives"]:
        return "Что ответит прямо на причину, которую ты нашёл?"
    if not state["flags"].get("metric"):
        return "Как поймёшь, что изменение сработало, и что не должно ухудшиться?"
    return "Подведи итог: что делаем, почему и какой следующий шаг?"


def learning_steps(world: CaseWorld) -> list[dict]:
    """Три шага обучения: какие данные взять, какая версия верна, что делать. Правильный ответ хранится на сервере."""
    steps = []
    data_options = []
    key = world.segment_fact or "F_funnel"
    for fid in [key, "F_funnel"] + [a.distinguish_by[0] for a in world.alternatives if a.distinguish_by]:
        fact = world.fact(fid)
        if fact and fid not in [o["id"] for o in data_options]:
            data_options.append({"id": fid, "text": fact.title})
    unknown = world.unknown[0] if world.unknown else None
    if unknown:
        data_options.append({"id": "unknown", "text": unknown[0].upper() + unknown[1:]})
    steps.append({"id": "data", "question": "Какие данные запросишь первыми?", "options": data_options[:4], "correct": [key, "F_funnel"]})
    claims = [{"id": "mechanism", "text": world.mechanism.summary.split(". ")[0].rstrip(".") + "."}]
    claims += [{"id": a.id, "text": a.claim + "."} for a in world.alternatives]
    steps.append({"id": "cause", "question": "Какая версия лучше объясняет данные?", "options": claims, "correct": ["mechanism"]})
    best = max((i for i in world.initiatives if not i.simulation.breaches_guardrail), key=lambda i: i.simulation.metric_delta_pp)
    steps.append({"id": "action", "question": "Что сделаешь первым?", "options": [{"id": i.id, "text": i.name} for i in world.initiatives], "correct": [best.id]})
    return steps


def learning_public(world: CaseWorld) -> list[dict]:
    return [{"id": s["id"], "question": s["question"], "options": s["options"]} for s in learning_steps(world)]


def learning_answer(world: CaseWorld, step_id: str, option_id: str) -> dict:
    step = next((s for s in learning_steps(world) if s["id"] == step_id), None)
    if not step or option_id not in [o["id"] for o in step["options"]]:
        raise ValueError("Нет такого шага или варианта")
    correct = option_id in step["correct"]
    result: dict = {"step": step_id, "option": option_id, "correct": correct}
    if step_id == "data":
        if option_id == "unknown":
            result["consequence"] = "Таких данных у команды нет. Время ушло, а картина не прояснилась."
        else:
            fact = world.fact(option_id)
            result["fact"] = {"id": fact.id, "title": fact.title, "text": fact.text, "columns": fact.columns, "rows": fact.rows}
            result["consequence"] = "Ты получил эти данные."
        result["explanation"] = ("Разрез и путь пользователя сразу показывают, где и у кого потеря: от этого зависят все следующие шаги."
                                 if correct else "Эти данные полезны, но позже: сначала нужно понять, на каком шаге и в какой группе потеря.")
    elif step_id == "cause":
        if correct:
            result["consequence"] = "Версия подтверждается: " + ", ".join(world.fact(f).title.lower() for f in world.mechanism.confirming_facts[:2] if world.fact(f)) + "."
            result["explanation"] = "Эта версия объясняет, почему потеря именно на этом шаге и в этой группе, а альтернативы опровергаются данными."
        else:
            alt = next(a for a in world.alternatives if a.id == option_id)
            fact = world.fact(alt.distinguish_by[0]) if alt.distinguish_by else None
            result["consequence"] = alt.verdict + (f" Это видно из данных «{fact.title}»." if fact else "")
            result["explanation"] = "Версия правдоподобна, но факт, который её отличает, говорит против неё."
    else:
        initiative = next(i for i in world.initiatives if i.id == option_id)
        sim = initiative.simulation
        guard = "; ".join(f"{k}: {v}" for k, v in sim.guardrails.items())
        result["consequence"] = f"Результат симуляции, а не наблюдение: +{sim.metric_delta_pp:g} п.п. {guard}."
        result["explanation"] = (f"Связь с причиной: {initiative.mechanism_fit.lower()}."
                                 + (" Защитная метрика нарушена — такой запуск придётся откатить." if sim.breaches_guardrail else ""))
    return result


DEFENSE_QUESTIONS = {
    "K1": "Как из этого следует, что цель достижима в срок и ничего важного не ухудшится?",
    "K3": "Почему именно эта группа и как ты выделишь её до события, а не после?",
    "K4": "Какие данные подтверждают этот вывод и что в них сравнивается?",
    "K5": "Какая другая причина могла дать тот же результат и чем ты её исключил?",
    "K6": "Как это будет работать для пользователя в первый день и какая минимальная версия?",
    "K7": "Почему это, а не другой вариант? При каком результате поменяешь приоритет?",
    "K8": "Какой порог успеха и какая защитная метрика?",
    "K9": "Что может исказить результат проверки и как ты это учтёшь?",
    "K10": "Сколько это стоит и при каком эффекте не окупится?",
    "K11": "От чего ты отказываешься ради этого выбора и что будет делать конкурент?",
    "K12": "Что пойдёт не так первым и по какому сигналу ты это заметишь?",
    "K13": "При каком условии ты пересмотришь это решение?",
    "K14": "Как ты объяснишь это руководителю в двух предложениях?",
    "K15": "Что изменится в плане, если ресурсов станет вдвое меньше?",
}


def defense_questions(evaluation: dict, limit: int = 3) -> list[dict]:
    """Вопросы по своему решению: каждый ссылается на конкретный тезис кандидата (I05)."""
    ranked = sorted((c for c in evaluation["criteria"] if c["status"] == "observed" and c["weight"] > 0),
                    key=lambda c: (c["score"] if c["score"] is not None else 5, -c["weight"]))
    questions = []
    for c in ranked:
        quote = c["evidence_quotes"][0] if c["evidence_quotes"] else None
        text = DEFENSE_QUESTIONS.get(c["criterion_id"].split(".")[0])
        if not text or not quote:
            continue
        questions.append({"criterion_id": c["criterion_id"], "quote": quote, "text": f"Ты пишешь: «{quote['quote']}». {text}"})
        if len(questions) >= limit:
            break
    return questions
