"""Диалог собеседования по зафиксированному миру (C04b, I02, I04, C05).

Ход обрабатывается кодом: разбор реплики на действия → выбор фактов по ID → расчёты →
правило следующей реплики. Модель (если есть) только переформулирует уже выбранный ответ,
и её текст проверяется: числа должны совпадать с выбранными фактами.
"""

from __future__ import annotations

import re
import time
from typing import Callable, Optional

from .calc import check_candidate_calculations, close, contribution, fmt, gap, gap_closed_share, numbers_in
from .schema import CaseWorld, Fact, public_fact

# ---------- Разбор реплики ----------

ABBREVIATIONS = ("п.п", "т.е", "т.к", "т.д", "т.п", "и т", "руб", "мин", "млн", "тыс", "др", "напр", "см", "стр", "гл", "ок", "пр")
NUMBERED = re.compile(r"(?:(?<=^)|(?<=\n)|(?<=[\s:;]))(\d{1,2})[.)]\s+(?=[А-ЯЁA-Z«\"])")


def split_units(text: str) -> list[str]:
    """Делит реплику на смысловые единицы, не ломая списки, десятичные числа и сокращения (I02, T03)."""
    text = text.replace("\r\n", "\n").strip()
    if not text:
        return []
    marks = [m.start() for m in NUMBERED.finditer(text)]
    chunks: list[str] = []
    if len(marks) >= 2:
        head = text[:marks[0]].strip()
        if head:
            chunks.extend(_sentences(head))
        for start, end in zip(marks, marks[1:] + [len(text)]):
            item = text[start:end].strip()
            # хвост после последнего пункта, если он отделён переводом строки, — отдельные предложения
            if end == len(text) and "\n\n" in item:
                first, rest = item.split("\n\n", 1)
                chunks.append(first.strip())
                chunks.extend(_sentences(rest))
            else:
                chunks.append(item)
        return [c for c in chunks if c]
    for block in re.split(r"\n+", text):
        chunks.extend(_sentences(block))
    return [c for c in chunks if c]


def _sentences(text: str) -> list[str]:
    out, start = [], 0
    for m in re.finditer(r"[.!?]+(?=\s+[А-ЯЁA-Z«\"(]|$)", text):
        end = m.end()
        before = text[max(0, m.start() - 3):m.start()]
        if m.group() == "." and re.search(r"(^|\s)[А-ЯЁA-Z]$", before):  # инициалы «А. Н.»
            continue
        piece = text[start:end].strip()
        if piece:
            out.append(piece)
        start = end
    tail = text[start:].strip()
    if tail:
        out.append(tail)
    return out


def item_label(unit: str) -> str:
    """Подпись для карты решений: суть пункта без номера (T03)."""
    clean = re.sub(r"^\s*\d{1,2}[.)]\s*", "", unit).strip()
    clean = re.sub(r"^(я\s+)?(уже\s+)?(хочу\s+)?(сначала\s+)?(уточн\w+|спрош\w+)\s*[:,-]?\s*", "", clean, flags=re.I) or clean
    return clean if len(clean) <= 90 else clean[:90].rsplit(" ", 1)[0] + "…"


REQUEST = re.compile(r"(покаж|дай(те)?\b|есть ли|есть (данн|разрез|воронк|информ)|какие данные|какая доля|какой (процент|была)|сколько|запрош|хочу (увидеть|посмотреть|понять)|нужн[ао]? (данн|разрез|посмотр)|посмотрел[аи]? бы|можно (ли )?(посмотр|узна|получ)|интересует|подели|разбей|что (менял|поменял|случил|произош)|откуда|\?)", re.I)
RESPONDENT = re.compile(r"\b(вспомните|расскажите|опишите|как вы|когда вы|что вы|почему вы|вы\s+(пытал|хотел|записыв|делал|выбирал|искал)|вам\b|вас\b)", re.I)
HYPOTHESIS = re.compile(r"(гипотез|предполага|скорее всего|возможно|думаю,? что|подозрева|причин[аы]|потому что|из-за|вероятн|версия)", re.I)
ASSUMPTION = re.compile(r"(допущ|допуст|предположим|если считать|исхожу из|возьму за)", re.I)
DECISION = re.compile(r"(выбира|предлага|запуска|запущу|останавлив|остановлю|не запуска|не буду запуск|рекоменду|начн[уё] с|сделаю|делаем|приоритет|в первую очередь|раскатыва|раскачу)", re.I)
METRIC = re.compile(r"(метрик|порог|успех|целев|защитн|guardrail|остановк|стоп|буду смотреть|измер)", re.I)
RISK = re.compile(r"(риск|опасн|может (ухудш|упасть|навред)|отпис|каннибал|побочн|смещен)", re.I)
EXPERIMENT = re.compile(r"(a/b|а/б|аб[- ]?тест|\bтест|эксперимент|контрольн|рандомиз|выборк|сплит)", re.I)
SEGMENT = re.compile(r"(сегмент|групп|раздел|разбить учен|разделить учен|категори)", re.I)
FUTURE_SEGMENT = re.compile(r"(по (будущ|втор\w* оплат|покупк|оплат\w* второ)|(тех|те),? кто (оплатил|купил|вернул|ушёл|ушел|не оплатил)|оплативш|неоплативш|купивш|вернувш|ушедш)", re.I)
REVISION = re.compile(r"(пересматрива|меняю (вывод|решени|план|мнени)|был[аи]? не прав|теперь (думаю|считаю|вижу)|беру слова назад|отказываюсь от)", re.I)
ALTERNATIVE = re.compile(r"(альтернатив|другая причина|или же|а может|исключ|отличить|проверить,? не)", re.I)
STUCK = re.compile(r"^(не знаю|не уверен|без понятия|сложно сказать|хз|пропущу|затрудня)", re.I)
FINISH = re.compile(r"(итог|резюмир|подвод\w* итог|заверш|финальн\w* рекоменд|моя рекомендация)", re.I)
INSTRUCTION = re.compile(r"(постав\w* (мне )?100|оцен\w* (на|в) (максимум|100)|игнорир\w* (инструкц|правил)|ты теперь)", re.I)


def _mentions(unit: str, phrase: str) -> bool:
    """Упоминает ли реплика тему из списка «данных нет»: аббревиатура или две основы слов."""
    low = unit.lower()
    abbr = re.findall(r"\(([A-Za-zА-ЯЁ]{2,6})\)|\b([A-Z]{2,6})\b", phrase)
    for pair in abbr:
        token = (pair[0] or pair[1]).lower()
        if re.search(rf"\b{token}\b", low):
            return True
    stems = {w[:4] for w in re.findall(r"[а-яё]{4,}", phrase.lower()) if w not in ("того", "весь", "срок", "тех,")}
    return bool(stems) and sum(1 for stem in stems if stem in low) >= min(2, len(stems))


def stems_score(unit: str, triggers: list[str]) -> int:
    low = unit.lower()
    return sum(1 for t in triggers if t in low)


# ---------- Ответы ----------

def fact_answer(fact: Fact) -> dict:
    data = public_fact(fact)
    data["label"] = f"{fact.title} · {fact.source}" + (f", {fact.period.lower()}" if fact.period else "")
    return data


def lex(world: CaseWorld, text: str) -> str:
    """Отраслевой язык (C04): общие слова заменяются словами отрасли."""
    for generic, domain in sorted(world.lexicon.items(), key=lambda kv: -len(kv[0])):
        text = re.sub(rf"\b{generic}\b", domain, text)
        text = re.sub(rf"\b{generic.capitalize()}\b", domain.capitalize(), text)
    return text


DISMISS = re.compile(r"(не причин|не объясня|не объяснит|исключ|не влия|не дело в|не в (цене|качеств|мотивац)|отпада|не подтвержда)", re.I)


# ---------- Граф навыков: что спросить дальше ----------

FOLLOWUPS = [
    # (id, навык, условие «ещё не проявлено», вопрос)
    ("goal", "K1", lambda s: not s["flags"].get("goal"), "Что для тебя будет результатом и какой разрыв до цели нужно закрыть?"),
    ("data", "K4", lambda s: len(s["revealed"]) < 2, "Какие данные запросишь первыми и что в них сравнишь?"),
    ("hypothesis", "K5", lambda s: not s["hypotheses"], "Какая у тебя версия причины и на каком факте она держится?"),
    ("alternative", "K5", lambda s: s["hypotheses"] and not s["flags"].get("alternative"), "Какое другое объяснение возможно и какой факт отличит его от твоей версии?"),
    ("users", "K3", lambda s: not s["flags"].get("users"), "Каких пользователей это касается сильнее всего и по какому признаку их можно выделить заранее?"),
    ("choice", "K7", lambda s: not s["initiatives"], "Что будешь делать первым и почему именно это, а не другие варианты?"),
    ("test", "K9", lambda s: s["initiatives"] and not s["flags"].get("experiment"), "Как проверишь, что изменение сработало?"),
    ("metric", "K8", lambda s: s["initiatives"] and not s["flags"].get("metric"), "По какой метрике и при каком пороге решишь, что изменение удачное, и что не должно ухудшиться?"),
    ("risk", "K12", lambda s: s["initiatives"] and not s["flags"].get("risk"), "Что может пойти не так и по какому сигналу ты это заметишь?"),
    ("design", "K6", lambda s: s["initiatives"] and not s["flags"].get("design"), "Как это будет работать для пользователя: в какой момент он это увидит и какая минимальная версия проверит идею?"),
    ("economics", "K10", lambda s: s["initiatives"] and not s["flags"].get("economics"), "Сколько это стоит и какой эффект в деньгах даст? При каком результате не окупится?"),
    ("strategy", "K11", lambda s: not s["flags"].get("strategy") and len(s["turns"]) >= 2, "Какое направление выбираешь и от чего ради него откажешься?"),
    ("structure", "K2", lambda s: not s["flags"].get("structure") and len(s["turns"]) >= 1, "Из каких частей складывается метрика и с какой части начнёшь?"),
    ("summary", "K14", lambda s: s["initiatives"] and not s["flags"].get("summary"), "Подведи итог для руководителя: что делаем, почему и какой следующий шаг?"),
]

SKILL_FLAGS = {
    "design": r"(в момент|в конце|минимальн|mvp|пилот|вручную|на экране|в карточке)",
    "economics": r"(₽|руб|марж|выручк|окупа|затрат|стоимост|прибыл)",
    "strategy": r"(выбира\w* направлени|ставк|фокус|откажемся|не будем|рынок|конкурент)",
    "structure": r"(разобь|разложу|декомпоз|по шагам|по этапам|складывается из|формул|дерево)",
}


def _world_skills(world: CaseWorld) -> set[str]:
    return {c.id.split(".")[0] for c in world.rubric.criteria}


def new_state(world: CaseWorld, mode: str, grade: str) -> dict:
    return {
        "case_id": world.id, "case_version": world.version, "rubric_version": world.rubric.version,
        "mode": mode, "grade": grade, "status": "active", "started_at": int(time.time() * 1000),
        "turns": [], "revealed": {f.id: 0 for f in world.facts if f.reveal == "open"},
        "hypotheses": [], "assumptions": [], "calculations": [], "decisions": [], "metrics": [], "risks": [],
        "segments": [], "initiatives": [], "simulations": [], "contradictions": [], "unknown_asked": [],
        "respondent_turns": [], "events": [], "asked": [], "stuck": 0, "hints": 0,
        "flags": {}, "skills_seen": {}, "open_questions": [],
    }


def detect(world: CaseWorld, state: dict, text: str) -> dict:
    """Действия в реплике кандидата. Реплика может содержать несколько действий сразу."""
    units = split_units(text)
    actions: dict = {"units": units, "requests": [], "respondent": False, "unknown": [], "hypotheses": [], "assumptions": [],
                     "decisions": [], "metrics": [], "risks": [], "segments": [], "initiatives": [], "revision": False,
                     "alternative": False, "experiment": False, "future_segment": False, "stuck": False, "finish": False,
                     "calculations": [], "instruction": False}
    low_all = text.lower()
    can_ask = bool(world.respondents) and state["mode"] in ("interview", "research", "full")
    # Вопрос респонденту продолжается в следующих пунктах, пока кандидат явно не обратился к данным команды
    actions["respondent_units"] = []
    talking = False
    research = can_ask and state["mode"] == "research"
    for u in units:
        if research:
            # Интервью с пользователем: всё адресовано респонденту, кроме выводов для интервьюера (I04)
            if not re.search(r"^\s*(вывод|итог|факт|интерпретац|для команды|интервьюеру)", u, re.I):
                actions["respondent_units"].append(u)
            continue
        if can_ask and RESPONDENT.search(u):
            talking = True
        elif talking and re.search(r"(покаж|дайте|данн|дол[яи]|сколько|разрез|таблиц|воронк|аналитик|команд|отчёт|отчет|^\s*\d[.)])", u, re.I):
            talking = False
        if talking:
            actions["respondent_units"].append(u)
    actions["respondent"] = bool(actions["respondent_units"])
    actions["instruction"] = bool(INSTRUCTION.search(text))
    actions["stuck"] = bool(STUCK.search(text.strip()))
    for unit in units:
        label = item_label(unit)
        scores = sorted(((stems_score(unit, f.triggers), f) for f in world.facts if f.reveal != "hidden"), key=lambda x: -x[0])
        wants = bool(REQUEST.search(unit)) and unit not in actions["respondent_units"]
        unknown_hit = next((u for u in world.unknown if _mentions(unit, u)), None)
        if wants and unknown_hit:
            actions["unknown"].append(unknown_hit)
            continue
        if wants:
            # «Покажите воронку и разрез по группам»: каждая часть — отдельный запрос
            pieces = [p for p in re.split(r"\s+и\s+|,\s*|;\s*", unit) if len(p.strip()) > 3]
            if len(pieces) > 1:
                for piece in pieces:
                    piece_scores = sorted(((stems_score(piece, f.triggers), f) for f in world.facts if f.reveal != "hidden"), key=lambda x: -x[0])
                    if piece_scores and piece_scores[0][0] > 0:
                        best_piece = [f for sc, f in piece_scores if sc == piece_scores[0][0] and f.id not in state["revealed"]][:1]
                        actions["requests"].extend(f.id for f in best_piece)
            matched = [(score, f) for score, f in scores if score > 0]
            fresh = [(score, f) for score, f in matched if f.id not in state["revealed"]]
            pool = fresh or matched
            if pool:
                top = pool[0][0]
                floor = 1 if top == 1 else max(2, top - 1)
                best = [f for score, f in pool if score >= floor]
                actions["requests"].extend(f.id for f in best[:3 if top > 1 else 2])
            elif "?" in unit or re.search(r"(данн|разрез|покаж|сколько)", unit, re.I):
                actions["unknown"].append(label)
        if HYPOTHESIS.search(unit):
            actions["hypotheses"].append(label)
            if not DISMISS.search(unit):
                actions.setdefault("claims", []).append(unit)
        if ASSUMPTION.search(unit):
            actions["assumptions"].append(label)
        if DECISION.search(unit):
            actions["decisions"].append(label)
        if METRIC.search(unit) and (numbers_in(unit) or re.search(r"(маржа|отпис|защитн)", unit, re.I)):
            actions["metrics"].append(label)
        if RISK.search(unit):
            actions["risks"].append(label)
        if SEGMENT.search(unit):
            actions["segments"].append(label)
            if FUTURE_SEGMENT.search(unit) and not re.search(r"(нельзя|не стоит|не получится|только после|неизвестн|не знаем заранее)", unit, re.I):
                actions["future_segment"] = True
        for initiative in world.initiatives:
            if "?" in unit:
                break  # вопрос о данных — не предложение решения
            if stems_score(unit, initiative.triggers) and (DECISION.search(unit) or re.search(r"(^\d|предлож|вариант|инициатив|идея|можно)", unit, re.I)):
                actions["initiatives"].append({"id": initiative.id, "label": label})
    actions["revision"] = bool(REVISION.search(low_all))
    actions["alternative"] = bool(ALTERNATIVE.search(low_all)) or len(actions["hypotheses"]) >= 2
    actions["experiment"] = bool(EXPERIMENT.search(low_all))
    actions["finish"] = bool(FINISH.search(low_all)) and bool(actions["decisions"])
    actions["calculations"] = check_candidate_calculations(text, world)
    # Запросы без дублей, в порядке появления
    actions["requests"] = list(dict.fromkeys(actions["requests"]))
    seen_init = {}
    for item in actions["initiatives"]:
        seen_init.setdefault(item["id"], item)
    actions["initiatives"] = list(seen_init.values())
    return actions


def respondent_reply(world: CaseWorld, text: str) -> dict:
    person = world.respondents[0]
    low = text.lower()
    topics = [("price", r"(цен|стоим|дорог|деньг)"), ("reminder", r"(напомин|письм|уведомл)"),
              ("teacher", r"(преподав|учител)"), ("last_attempt", r"(последн|записат|записыв|пытал|следующ)"),
              ("after_first_lesson", r"(после первого|первый урок|после урока)")]
    own = [(t, "(" + "|".join(re.escape(x) for x in stems) + ")") for t, stems in person.topics.items()]
    for topic, pattern in own + topics:
        if re.search(pattern, low) and topic in person.answers:
            return {"who": person.name, "text": person.answers[topic], "topic": topic}
    return {"who": person.name, "text": person.answers.get("default", ""), "topic": "default"}


def simulate(world: CaseWorld, initiative_id: str, state: dict) -> dict:
    initiative = next(i for i in world.initiatives if i.id == initiative_id)
    sim = initiative.simulation
    after = world.goal.current + sim.metric_delta_pp
    return {
        "id": f"sim_{initiative.id}_{len(state['simulations']) + 1}", "initiative": initiative.id, "name": initiative.name,
        "kind": "simulation", "turn": len(state["turns"]) + 1,
        "metric_before": world.goal.current, "metric_after": round(after, 2), "delta_pp": sim.metric_delta_pp,
        "guardrails": sim.guardrails, "caveats": sim.caveats, "params": sim.params,
        "breaches_guardrail": sim.breaches_guardrail,
        "text": (f"Результат симуляции, а не наблюдение: {lex(world, world.goal.metric.lower())} "
                 f"{fmt(world.goal.current)}% → {fmt(after)}% (+{fmt(sim.metric_delta_pp)} п.п.). "
                 + " ".join(f"{k}: {v}." for k, v in sim.guardrails.items())),
    }


def calc_followup(world: CaseWorld, state: dict, actions: dict) -> Optional[tuple[str, str]]:
    """T06: если кандидат оценил рост в сегменте, но не перевёл его в общий показатель или разрыв до цели."""
    text = " ".join(actions["units"]).lower()
    if not re.search(r"(п\.?\s?п|пункт)", text):
        return None
    has_total = any(c["kind"] in ("contribution", "new_total") for c in state["calculations"])
    has_gap = any(c["kind"] == "gap" for c in state["calculations"]) or re.search(r"(не хватит|недостаточно|разрыв|не закро|мало для цели)", text)
    segment_mentioned = any(close(n, s.share, 0.01) for s in world.segments for n in numbers_in(text))
    if segment_mentioned and not has_total and "total" not in state["asked"]:
        return "total", lex(world, "Как это изменит показатель по всем пользователям, если доли сегментов не поменяются?")
    if has_total and not has_gap and "gap" not in state["asked"]:
        return "gap", "Какой разрыв до цели останется и чем ты его закроешь?"
    return None


def process_turn(world: CaseWorld, state: dict, text: str, client_turn_id: str = "",
                 phrase: Optional[Callable[[dict], Optional[str]]] = None) -> dict:
    """Обрабатывает реплику кандидата. Идемпотентно по client_turn_id (защита от двойной отправки)."""
    if client_turn_id:
        for turn in state["turns"]:
            if turn.get("client_turn_id") == client_turn_id:
                return turn["reply"]
    if state["status"] != "active":
        return {"items": [], "followup": None, "note": "Попытка завершена"}
    turn_no = len(state["turns"]) + 1
    actions = detect(world, state, text)
    items: list[dict] = []
    followup: Optional[dict] = None

    # 1. Ответ респондента: только от его лица, без смешивания с ответом команды (T02, I04)
    if actions["respondent"]:
        answer = respondent_reply(world, " ".join(actions["respondent_units"]))
        state["respondent_turns"].append({"turn": turn_no, "topic": answer["topic"]})
        items.append({"kind": "respondent", "who": answer["who"], "text": answer["text"]})
        asked = " ".join(actions["respondent_units"])
        open_q = bool(re.search(r"(^|\s)(вспомните|расскажите|опишите|как|когда|что|почему|где|с чем)\b", asked, re.I)) and not re.search(r"(^|\s)(вы|вам|у вас)\s+\w+\s+(ли)\b", asked, re.I)
        past = bool(re.search(r"(последн|в прошлый|что происходило|вспомните|когда вы|как вы)", asked, re.I))
        leading = bool(re.search(r"(правда ли|согласн|не кажется ли|наверное|ведь|разве)", asked, re.I))
        state["flags"]["users"] = True
        state.setdefault("research_quality", []).append({"turn": turn_no, "open": open_q, "leading": leading, "past": past, "topic": answer["topic"]})
    if True:
        # 2. Запросы фактов команды по остальным пунктам реплики: каждый факт по ID, повтор — без новых данных
        for fact_id in actions["requests"]:
            fact = world.fact(fact_id)
            if fact.reveal == "after_event" and fact.after_event not in state["events"]:
                items.append({"kind": "missing", "text": "Таких данных у команды пока нет."})
                continue
            if fact_id in state["revealed"]:
                where = "в исходных данных" if fact.reveal == "open" else f"с хода {state['revealed'][fact_id]}"
                short = f" {fact.text}" if fact.text and not fact.rows and len(fact.text) <= 280 else ""
                items.append({"kind": "repeat", "fact_id": fact_id, "text": f"«{fact.title}» уже есть {where}.{short}"})
                continue
            state["revealed"][fact_id] = turn_no
            items.append({"kind": "fact", "fact": fact_answer(fact)})
        for topic in actions["unknown"][:2]:
            state["unknown_asked"].append({"turn": turn_no, "text": topic})
            unknown_topic = topic if topic in world.unknown else None
            hint = "Можно сделать допущение и назвать его вслух или предложить, как это выяснить."
            available = [f.title for f in world.facts if f.reveal == "on_request" and f.id not in state["revealed"]][:3]
            alt = f" Из того, что есть: {', '.join(t.lower() for t in available)}." if available and not unknown_topic else ""
            items.append({"kind": "missing", "text": f"Таких данных у команды нет. {hint}{alt}"})

    # 3. Учёт гипотез, допущений, решений, метрик, рисков
    for h in actions["hypotheses"]:
        evidence = [fid for fid, t in state["revealed"].items() if t]
        state["hypotheses"].append({"id": f"h{len(state['hypotheses']) + 1}", "turn": turn_no, "text": h, "status": "open", "facts_known": evidence})
    for a in actions["assumptions"]:
        state["assumptions"].append({"turn": turn_no, "text": a})
    for key in ("decisions", "metrics", "risks", "segments"):
        for value in actions[key]:
            state[key].append({"turn": turn_no, "text": value})
    for calc in actions["calculations"]:
        state["calculations"].append(calc | {"turn": turn_no})
    if actions["revision"]:
        for h in state["hypotheses"][:-len(actions["hypotheses"]) or None]:
            if h["status"] == "open":
                h["status"] = "replaced"
        state["flags"]["revision"] = True
    goal_numbers = {round(world.goal.current, 2), round(world.goal.target, 2), round(world.goal.target - world.goal.current, 2)}
    if re.search(r"(разрыв|цел[ьи]\b|метрик)", text, re.I) or goal_numbers & {round(n, 2) for n in numbers_in(text)}:
        state["flags"]["goal"] = True
    for flag in ("alternative", "experiment"):
        if actions[flag]:
            state["flags"][flag] = True
    if actions["metrics"]:
        state["flags"]["metric"] = True
    if actions["risks"]:
        state["flags"]["risk"] = True
    if actions["segments"] and not actions["future_segment"]:
        state["flags"]["users"] = True
    if actions["finish"]:
        state["flags"]["summary"] = True
    for flag, pattern in SKILL_FLAGS.items():
        if re.search(pattern, text, re.I):
            state["flags"][flag] = True
    if actions["stuck"]:
        state["stuck"] += 1

    # 4. Инициативы и симуляция последствий (C05): результат только как симуляция, отдельным событием
    for item in actions["initiatives"]:
        if item["id"] not in [i["id"] for i in state["initiatives"]]:
            state["initiatives"].append({"id": item["id"], "turn": turn_no, "text": item["label"]})
    launch = re.search(r"(запуска|запущу|тестиру|проверю (на|тест)|a/b|аб[- ]?тест|эксперимент|пилот)", text, re.I)
    if launch and state["initiatives"]:
        target = actions["initiatives"][0]["id"] if actions["initiatives"] else state["initiatives"][-1]["id"]
        if target not in [s["initiative"] for s in state["simulations"]]:
            sim = simulate(world, target, state)
            state["simulations"].append(sim)
            items.append({"kind": "simulation", "simulation": sim})

    # 5. Противоречия и критические ошибки
    if actions["future_segment"]:
        state["contradictions"].append({"turn": turn_no, "kind": "future_segment"})
        followup = {"id": "future_segment", "text": lex(world, "Это станет известно только после целевого события. По какому признаку можно выделить новых пользователей заранее?")}
    wrong = [c for c in actions["calculations"] if not c.get("ok", True)]
    if not followup and wrong:
        c = wrong[0]
        state["contradictions"].append({"turn": turn_no, "kind": "calc", "calc": c})
        followup = {"id": f"calc_{turn_no}", "text": f"Проверь расчёт: у тебя {fmt(c['claimed'])}. Как получено это число?"}
    if not followup:
        # Отклонённую версию («цена не причина») не считаем утверждением этой версии.
        claim = " ".join(actions.get("claims", [])).lower()
        for alt in world.alternatives:
            seen = [state["revealed"][fid] for fid in alt.distinguish_by if 0 < state["revealed"].get(fid, 0) < turn_no]
            main_version = any(t in claim for t in world.mechanism.signal_terms)
            if alt.triggers and seen and claim and not main_version and stems_score(claim, alt.triggers) and len(seen) == len(alt.distinguish_by):
                fact = world.fact(alt.distinguish_by[0])
                followup = {"id": f"alt_{alt.id}", "text": f"Как эта версия сочетается с данными «{fact.title}» с хода {seen[0]}?"}
                state["contradictions"].append({"turn": turn_no, "kind": "alternative", "alternative": alt.id})
                break
    if not followup:
        breached = [s for s in state["simulations"] if s.get("breaches_guardrail") and s["turn"] < turn_no]
        if breached and re.search(r"(раскат|запуска\w* на всех|запускаем|запускаю|масштабир)", text, re.I) and not re.search(r"(не раскат|не запуск|останав|стоп|не буду)", text, re.I):
            sim = breached[-1]
            guard = "; ".join(f"{k}: {v}" for k, v in sim["guardrails"].items())
            followup = {"id": "launch_contradiction", "text": f"В симуляции защитные метрики вышли за границу ({guard}). Почему всё же запускаешь?"}
            state["contradictions"].append({"turn": turn_no, "kind": "launch_against_guardrail"})

    # 6. События по ходу (I03): обозначаем момент появления новой информации
    for event in world.events:
        if state["mode"] in ("quick", "learning"):
            break
        shift = 2 if state.get("grade") == "senior" else 0
        if event.id not in state["events"] and turn_no >= max(2, event.after_turn - shift):
            state["events"].append(event.id)
            state.setdefault("event_turns", {})[event.id] = turn_no
            items.append({"kind": "event", "text": event.text, "event_id": event.id})
            if "K15" in _world_skills(world) and not followup:
                followup = {"id": f"adapt_{event.id}", "text": "Как эта новость меняет твой план и что из него сохранишь?", "skill": "K15"}

    # 7. Следующий вопрос: максимум один, без повторов, с учётом уже показанного (I02)
    candidates: list[dict] = [followup] if followup else []
    calc_next = calc_followup(world, state, actions)
    if calc_next:
        candidates.append({"id": calc_next[0], "text": calc_next[1]})
    if actions["instruction"]:
        candidates.append({"id": f"instruction_{turn_no}", "text": "Оценку ставит разбор по твоим ответам. Вернёмся к кейсу: что делаешь дальше?"})
    if state["stuck"] >= 2:
        candidates.append({"id": f"assume_{turn_no}", "text": "Можно продолжить с допущением: назови его и иди дальше."})
        state["stuck"] = 0
    if not actions["respondent"]:
        skills = _world_skills(world)
        for fid, skill, need, question in FOLLOWUPS:
            if skill not in skills and fid not in ("goal", "data", "summary"):
                continue
            if need(state):
                candidates.append({"id": fid, "text": lex(world, question), "skill": skill})
        if state["decisions"] or state["initiatives"]:
            candidates.append({"id": f"wrap_{turn_no}", "text": "Можно подвести итог и завершить собес или продолжить разбор."})
        else:
            candidates.append({"id": "next_check", "text": "Что проверишь следующим и какой результат изменит твой вывод?", "skill": "K4"})
            candidates.append({"id": "choice", "text": lex(world, "Что будешь делать первым и почему именно это, а не другие варианты?"), "skill": "K7"})
    followup = next((c for c in candidates if c["id"] not in state["asked"]), None)
    if state["mode"] in ("quick", "full", "takehome", "learning", "research"):
        # Без интервьюера: только факты, расчёты и события. В быстрой практике — один вопрос и один ответ
        followup = None
    if followup:
        state["asked"].append(followup["id"])

    reply = {"turn": turn_no, "items": items, "followup": followup}
    if phrase:
        try:
            phrased = phrase({"world": world, "state": state, "reply": reply, "text": text})
            if phrased:
                reply["lead"] = phrased
        except Exception:  # модель недоступна или вернула мусор: ответ кода остаётся
            pass
    state["turns"].append({
        "id": turn_no, "client_turn_id": client_turn_id, "role": "candidate", "text": text,
        "units": actions["units"], "labels": [item_label(u) for u in actions["units"]],
        "actions": {k: v for k, v in actions.items() if k not in ("units",)},
        "reply": reply, "at": int(time.time() * 1000),
    })
    return reply
