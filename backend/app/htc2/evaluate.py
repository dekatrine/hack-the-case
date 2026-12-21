"""Оценка по доказательствам (E01–E05).

1. Извлечение: утверждения, расчёты и действия кандидата из состояния попытки (по ходам).
2. Сверка с фактами, доступными на момент ответа; арифметика — кодом.
3. Баллы 0–4 по наблюдаемым признакам рубрики кейса; not_observed, если не было возможности.
4. Цитаты — только точные фрагменты конкретного хода.
5. Итог по E03: 100 × Σ(w·s по O) / (4 × Σ w по O), покрытие — доля весов наблюдавшихся критериев.

Локальная проверка работает без модели и явно так подписана. Если модель доступна,
её оценка принимается только после проверки схемы, диапазонов и цитат.
"""

from __future__ import annotations

import json
import re
import time
from typing import Callable, Optional

from .calc import numbers_in
from .schema import RUBRIC_VERSION, SKILLS, CaseWorld

EVALUATOR_VERSION = "local-1"
PRELIMINARY_COVERAGE = 70.0  # E03: порог предварительной оценки, конфигурируемый

LEARNING = {
    "K1": {"lesson": "metrics-tree", "chapter": 14},
    "K2": {"lesson": "metrics-tree", "chapter": 2},
    "K3": {"chapter": 13, "exercise": "respondent"},
    "K4": {"lesson": "funnel", "chapter": 14},
    "K5": {"lesson": "diagnosis", "chapter": 13},
    "K6": {"chapter": 10, "exercise": "solution"},
    "K7": {"lesson": "prioritization", "chapter": 7},
    "K8": {"lesson": "metrics-tree", "chapter": 14},
    "K9": {"lesson": "ab-test", "chapter": 14},
    "K10": {"chapter": 21, "exercise": "unit_economics"},
    "K11": {"chapter": 7},
    "K12": {"chapter": 24, "exercise": "risk"},
    "K13": {"lesson": "prioritization", "chapter": 24},
    "K14": {"lesson": "final-case", "chapter": 6},
    "K15": {"chapter": 24},
}

EXERCISES = {
    "respondent": "Напиши три вопроса ученику о его последней попытке записаться: без наводящих слов, про конкретный день и действия.",
    "solution": "Опиши одно изменение в продукте: что увидит пользователь, какое поведение оно меняет и почему.",
    "unit_economics": "Посчитай маржу на одну оплату до и после скидки и сравни с допустимым снижением.",
    "risk": "Назови один риск выбранного изменения, сигнал, по которому его заметишь, и действие при срабатывании.",
}

CONSEQUENCES = {
    "K1": "Без цели и разрыва нельзя понять, достаточно ли выбранного изменения.",
    "K3": "Без понятной группы учеников решение легко промахивается мимо тех, кто уходит.",
    "K4": "Без данных вывод остаётся догадкой и не отличает настоящую причину от похожей.",
    "K5": "Версия без проверки и альтернатив может увести команду на месяц в неверную сторону.",
    "K7": "Без сравнения вариантов непонятно, почему выбран именно этот и чем за него платим.",
    "K8": "Без порога и защитной метрики нельзя честно решить, успешен ли запуск.",
    "K9": "Без контроля и правила остановки результат теста нельзя отличить от шума.",
    "K12": "Незамеченный риск проявится уже после запуска на всех.",
    "K14": "Руководитель не поймёт, что именно вы предлагаете и что делать дальше.",
}

QUESTIONS = {
    "K1": "Какую метрику ты сдвигаешь, с какого значения до какого и что нельзя ухудшить?",
    "K3": "Каких пользователей это касается сильнее всего и по какому признаку их видно заранее?",
    "K4": "Какие данные подтверждают твой вывод и что в них сравнивается?",
    "K5": "Какое другое объяснение возможно и какой факт отличит его от твоей версии?",
    "K7": "Почему выбран этот вариант, а не другие, и какой критерий решил выбор?",
    "K8": "Какой порог успеха, какая защитная метрика и за какой срок?",
    "K9": "Как устроишь проверку: контроль, порог, правило остановки, кто попадает в выборку?",
    "K12": "Что может пойти не так, по какому сигналу заметишь и что сделаешь?",
    "K14": "Сформулируй итог в трёх предложениях: решение, причина, следующий шаг.",
}


# ---------- Извлечение доказательств из ходов ----------

def _units(state: dict) -> list[tuple[int, str]]:
    return [(t["id"], u) for t in state["turns"] for u in t["units"]]


def _find(state: dict, pattern: str, after: int = 0) -> list[tuple[int, str]]:
    rx = re.compile(pattern, re.I)
    return [(tid, u) for tid, u in _units(state) if tid > after and rx.search(u)]


def _quote(hit: tuple[int, str]) -> dict:
    return {"turn_id": hit[0], "quote": hit[1]}


def _terms(world, key: str, default: list[str]) -> str:
    """Регулярное выражение из общих основ и отраслевых основ кейса."""
    words = list(default) + list(getattr(world, "scoring", {}).get(key, []))
    return "(" + "|".join(re.escape(w) if not any(ch in w for ch in "\\.()[]|?*+") else w for w in words) + ")"


def _asked(state: dict, followup_id: str) -> bool:
    return followup_id in state["asked"]


def valid_quote(state: dict, quote: dict) -> bool:
    """E02.5: цитата — точный фрагмент реплики кандидата в указанном ходе."""
    turn = next((t for t in state["turns"] if t["id"] == quote.get("turn_id")), None)
    return bool(turn) and bool(quote.get("quote")) and quote["quote"] in turn["text"]


def _result(cid: str, weight: float, score: Optional[int], quotes: list, fact_ids=None, strength="", gap="", status=None) -> dict:
    observed = score is not None
    return {
        "criterion_id": cid, "label": SKILLS.get(cid.split(".")[0], cid), "rubric_version": RUBRIC_VERSION,
        "status": status or ("observed" if observed else "not_observed"), "score": score, "max_score": 4,
        "weight": weight, "evidence_quotes": [q for i, q in enumerate(quotes) if q not in quotes[:i]][:3], "fact_ids": fact_ids or [],
        "strength": strength, "gap": gap if observed and (score or 0) < 4 else "",
        "improvement": QUESTIONS.get(cid.split(".")[0], "") if observed and (score or 0) < 3 else "",
        "confidence": 0.7 if observed else 0.0, "source": "local",
    }


def _num_rx(value: float) -> str:
    text = f"{value:g}"
    return text.replace(".", "[,.]")


def score_K1(world, state, w):
    g = world.goal
    numbers = "|".join(_num_rx(v) for v in (g.current, g.target, round(g.target - g.current, 2)))
    goal = _find(state, rf"((?<![\d,.])({numbers})(?![\d])|разрыв|цел[ьи]\b|метрик|доля|верну)")
    if not goal:
        return _result("K1", w, 0 if len(state["turns"]) >= 2 else None, [], gap="Цель и разрыв не названы")
    nums = _find(state, rf"((?<![\d,.])({numbers})(?![\d])|разрыв)")
    guard = _find(state, _terms(world, "guard", ["марж", "не снижа", "не ухудш", "защитн"]))
    horizon = _find(state, _terms(world, "horizon", ["квартал", "недел", "30 дн", "месяц", "до старта", "срок"]))
    score = 1 + bool(nums) + bool(nums and guard) + bool(nums and guard and horizon)
    return _result("K1", w, min(score, 4), [_quote(x) for x in (nums or goal)[:1] + guard[:1]],
                   strength="Цель привязана к цифрам" if nums else "", gap="" if guard else "Не названо ограничение: " + (world.goal.guardrail or "защитная метрика").lower())


def score_K3(world, state, w):
    segs = state["segments"]
    research = state.get("research_quality", [])
    if not segs and not research and not _asked(state, "users") and not _asked(state, "future_segment"):
        return _result("K3", w, None, [])
    future = [c for c in state["contradictions"] if c["kind"] == "future_segment"]
    known = _find(state, _terms(world, "segment_known", ["заранее", "до первого", "при регистрации", "на входе"]))
    used_quote = _find(state, r"(вспомнил|цитат|интервью|говорят|по интервью|в обращениях)")
    good_research = [r for r in research if r["open"] and not r["leading"]]
    leading = [r for r in research if r["leading"]]
    score = 1 if segs or research else 0
    if known:
        score = 2
    seg_fact = world.segment_fact or "F_segments"
    seg_seen = state["revealed"].get(seg_fact)
    reads_numbers = [k for k in known if seg_seen is not None and k[0] >= seg_seen and numbers_in(k[1])]
    if score >= 2 and (good_research or used_quote or reads_numbers):
        score = 3
    link = world.scoring.get("segment_link") or world.mechanism.signal_terms
    seg_terms = _terms(world, "segment_known", ["заранее"])
    link_terms = "(" + "|".join(re.escape(t) for t in link) + ")"
    if score >= 3 and link and _find(state, rf"{seg_terms}.{{0,80}}{link_terms}|{link_terms}.{{0,80}}{seg_terms}"):
        score = 4
    if future and not any(t > future[-1]["turn"] for t, _ in known):
        score = min(score, 1)
    if leading:
        score = min(score, 2)
    quotes = [_quote(x) for x in known[:1] + used_quote[:1]] or [_quote(x) for x in _find(state, r"(сегмент|групп|раздел)")[:1]]
    gap = "Сегментация по будущему поведению" if future else ("Вопросы респонденту наводящие" if leading else "Сегмент не связан с причиной")
    seg = world.segment_fact or "F_segments"
    return _result("K3", w, score, quotes, [seg] if seg in state["revealed"] else [], gap=gap)


def _available(world, state) -> list[str]:
    """Данные, с которыми работал кандидат: запрошенные и выданные заранее (быстрая практика, Junior), кроме открытых в условии."""
    return [fid for fid, t in state["revealed"].items() if t or (world.fact(fid) and world.fact(fid).reveal != "open")]


def score_K4(world, state, w):
    requested = _available(world, state)
    relevant = set(world.mechanism.confirming_facts + world.mechanism.refuting_facts + [world.segment_fact])
    useful = [f for f in requested if f in relevant]
    calcs = state["calculations"]
    wrong = [c for c in calcs if not c.get("ok", True)]
    compare = _find(state, r"(было|стало|раньше|позапрошл|против|vs|сравн|упал|выросл|в \d+ раз|п\.?\s?п)")
    alt_checked = [f for f in world.mechanism.refuting_facts if f in requested]
    score = 0 if not requested else 1
    if len(useful) >= 2:
        score = 2
    if score >= 2 and ([c for c in calcs if c.get("ok")] or compare):
        score = 3
    if score >= 3 and alt_checked and not wrong:
        score = 4
    if wrong:
        score = min(score, 2)
    quotes = [_quote(x) for x in compare[:2]]
    # E02: балл опирается на цитату. Нет сравнения — цитируем запрос данных или вывод без данных.
    if len(quotes) < 2:
        asks = _find(state, r"(покаж|дай|какие данные|есть ли|разб[еи]|разрез|воронк|сколько|сегмент|по каналам|по когорт)")
        claims = _find(state, r"(не менял|не изменил|точно|очевидно|наверняка|причина в|дело в)")
        for hit in (claims if not alt_checked else []) + asks:
            if len(quotes) >= 2:
                break
            if _quote(hit) not in quotes:
                quotes.append(_quote(hit))
    calc_note = ""
    if wrong:
        c = wrong[0]
        calc_note = f"Ошибка в расчёте: {c['claimed']:g} вместо {c['expected']:g}"
    return _result("K4", w, score, quotes, useful, strength="Запрошены нужные разрезы" if len(useful) >= 2 else "",
                   gap=calc_note or (("Не проверены альтернативы: " + ", ".join(a.claim.lower() for a in world.alternatives[:2])) if not alt_checked else "Сравнение не доведено до вывода"))


def score_K5(world, state, w):
    hyps = state["hypotheses"]
    if not hyps:
        return _result("K5", w, 0 if _asked(state, "hypothesis") else None, [], gap="Версия причины не названа")
    # Версия держится на данных, если к моменту её появления кандидат видел факт, относящийся к причине или разрезу
    relevant = set(world.mechanism.confirming_facts) | {world.segment_fact, "F_funnel"} | {f for a in world.alternatives for f in a.distinguish_by}
    tied = [h for h in hyps if set(h["facts_known"]) & relevant]
    alt = state["flags"].get("alternative")
    distinguish = _find(state, r"(отлич|различ|проверю|проверить|исключ|отпада|если .{0,40}(то|значит)|покажет|подтвержда|опроверг)")
    score = 1 + bool(tied) + bool(tied and alt) + bool(tied and alt and distinguish)
    contradicted = [c for c in state["contradictions"] if c["kind"] == "alternative"]
    if contradicted and not state["flags"].get("revision"):
        score = min(score, 2)
    quote_hits = [h for h in hyps]
    turns = {t["id"]: t for t in state["turns"]}
    quotes = []
    for h in quote_hits[:2]:
        unit = next((u for u in turns[h["turn"]]["units"] if h["text"].rstrip("…") in u or u.startswith(h["text"][:30])), None)
        if unit:
            quotes.append({"turn_id": h["turn"], "quote": unit})
    return _result("K5", w, min(score, 4), quotes, gap="Нет альтернативы и способа их различить" if not alt else "Нет проверки, которая различит версии")


def score_K7(world, state, w):
    inits = state["initiatives"]
    if not inits:
        return _result("K7", w, 0 if _asked(state, "choice") else None, [])
    reason = _find(state, r"(потому что|так как|быстрее|дешевле|сильнее|прямо|отвечает на|бьёт в|быстрее|недел|эффект|охват)")
    constraint = _find(state, _terms(world, "constraint", ["недел", "марж", "бюджет", "успеем", "одно изменение", "ресурс", "срок"]))
    switch = _find(state, r"(если .{0,60}(переключ|перейду|выберу другое|вернусь)|при условии)")
    effect = [c for c in state["calculations"] if c["kind"] in ("contribution", "new_total")] or state["simulations"]
    score = 1 + bool(reason) + bool(reason and (len(inits) >= 2 or constraint)) + bool(reason and effect and switch)
    return _result("K7", w, min(score, 4), [_quote(x) for x in (reason or [])[:1] + (switch or [])[:1]],
                   gap="Не сопоставлен ожидаемый эффект" if not effect else "Не названо условие смены приоритета")


def score_K8(world, state, w):
    metrics = state["metrics"]
    if not metrics and not _asked(state, "metric"):
        return _result("K8", w, None, [])
    hits = _find(state, _terms(world, "metric", ["метрик", "порог", "успех", r"п\.?\s?п", "доля", "конверси"]))
    threshold = [h for h in hits if numbers_in(h[1])]
    guard = _find(state, _terms(world, "guard", ["марж", "отпис", "защитн", r"не (снизит|ухудш)"]))
    period = _find(state, r"(недел|дн|месяц|квартал)")
    score = (1 if hits else 0) + bool(threshold) + bool(threshold and guard) + bool(threshold and guard and period)
    return _result("K8", w, min(score, 4), [_quote(x) for x in threshold[:1] + guard[:1]], gap="Нет защитной метрики" if not guard else "Нет срока")


def score_K9(world, state, w):
    exp = _find(state, r"(a/b|а/б|аб[- ]?тест|\bтест|эксперимент|контрольн|сплит|пилот)")
    if not exp and not _asked(state, "test"):
        return _result("K9", w, None, [])
    control = _find(state, r"(контрол|случайн|рандом|50/50|половин|сплит)")
    stop = _find(state, r"(останов|стоп|не запуска|откаж|прекращ|не раскат)")
    threshold = [h for h in _find(state, r"(порог|\+?\d+[,.]?\d*\s?п\.?\s?п|не меньше|не больше)") if numbers_in(h[1])]
    bias = _find(state, r"(смещ|соглас|выборк|не все|репрезентатив|только те, кто|mde|мощност)")
    score = (1 if exp else 0) + bool(control or threshold) + bool(threshold and stop) + bool(threshold and stop and bias)
    return _result("K9", w, min(score, 4), [_quote(x) for x in (stop or exp)[:1] + bias[:1]], gap="Не учтено смещение выборки" if not bias else "Нет правила остановки")


def score_K12(world, state, w):
    risks = _find(state, _terms(world, "risk", ["риск", "отпис", "каннибал", "побочн", r"может (ухудш|упасть)"]))
    if not risks and not _asked(state, "risk"):
        return _result("K12", w, None, [])
    risk_turns = {tid for tid, _ in risks}
    nearby = [(tid, u) for tid, u in _units(state) if tid in risk_turns]
    signal = [h for h in nearby if re.search(r"(если|при |сигнал|замечу|по доле|выше|ниже)", h[1], re.I)]
    action = [h for h in nearby if re.search(r"(останов|откач|выключ|верн|сниж|сокращ|ограни|пересмотр|сним|отмен|убер|отключ|не включ|сдвин|перезапущ)", h[1], re.I)]
    threshold = [h for h in signal if numbers_in(h[1])]
    score = (1 if risks else 0) + bool(signal) + bool(signal and action) + bool(threshold and action)
    return _result("K12", w, min(score, 4), [_quote(x) for x in risks[:1] + signal[:1]], gap="Нет сигнала и действия" if not signal else "Нет порога срабатывания")


def score_K14(world, state, w):
    finals = _find(state, r"(итог|рекоменд|предлагаю|запускаем|делаем|моё решение|мое решение)")
    if not finals and not _asked(state, "summary"):
        return _result("K14", w, None, [])
    last = finals[-1] if finals else None
    if not last:
        return _result("K14", w, 0, [], gap="Итог не сформулирован")
    turn = next(t for t in state["turns"] if t["id"] == last[0])
    text = turn["text"]
    decision = bool(re.search(r"(предлагаю|запускаем|делаем|выбираю|рекомендую|начинаем|останавлива)", text, re.I))
    reason = bool(re.search(r"(потому что|так как|данные|показал|причина|из-за)", text, re.I))
    nxt = bool(re.search(r"(следующ|дальше|затем|через \d|шаг)", text, re.I))
    score = int(decision) + int(decision and reason) + int(decision and reason and nxt) + int(decision and reason and nxt and len(text.split()) <= 90)
    return _result("K14", w, score, [{"turn_id": last[0], "quote": last[1]}], gap="Нет следующего шага" if not nxt else "Итог длинный для руководителя")


def _revealed_before(state, fact_id, turn):
    if fact_id not in state["revealed"]:
        return False
    return state["revealed"][fact_id] <= turn


def score_K4_data_quality(world, state, w):
    hits = _find(state, r"(учёт|учет|трекинг|логирован|артефакт|качеств\w* данн|данные (корректн|верн|не сломал)|сверить|сверю|дубл|сломал\w* (учёт|учет|аналитик))")
    checked = state["revealed"].get("F_tracking", 0) > 0
    if not hits and not checked:
        return _result("K4.data_quality", w, 0 if len(state["turns"]) >= 3 else None, [], gap="Не проверено, что падение не артефакт учёта")
    concluded = _find(state, r"(учёт (в порядке|не менял)|данные (в порядке|корректн)|артефакт исключ|не артефакт|расхожд)")
    score = 2 + bool(checked) + bool(checked and concluded)
    return _result("K4.data_quality", w, min(score, 4), [_quote(x) for x in hits[:1] + concluded[:1]], ["F_tracking"] if checked else [],
                   strength="Проверен учёт событий" if checked else "", gap="" if concluded else "Нет вывода о качестве данных")


def score_K4_segmentation(world, state, w):
    seg_fact = world.segment_fact
    got = seg_fact in state["revealed"]
    funnel = "F_funnel" in state["revealed"]
    reading = _find(state, _terms(world, "segment_reading", ["одинаково", "состав", "микс", "внутри", "во всех", "в каждом"]))
    if not got and not funnel:
        return _result("K4.segmentation", w, 0 if len(state["turns"]) >= 3 else None, [], gap="Нет разреза по группам или шагам")
    score = 1 + bool(got) + bool(got and funnel) + bool(got and reading)
    return _result("K4.segmentation", w, min(score, 4), [_quote(x) for x in reading[:1]], [f for f in (seg_fact, "F_funnel") if state["revealed"].get(f)],
                   gap="Разрез не прочитан: что изменилось внутри групп, а что в их составе" if not reading else "")


def score_K4_interpretation(world, state, w):
    terms = world.mechanism.signal_terms
    confirming = [f for f in world.mechanism.confirming_facts if world.fact(f) and world.fact(f).reveal != "open"]
    claims = []
    for tid, unit in _units(state):
        if any(t in unit.lower() for t in terms) and (HYP.search(unit) or DEC.search(unit)):
            claims.append((tid, unit))
    refuted = [c for c in state["contradictions"] if c["kind"] == "alternative"]
    if not claims:
        return _result("K4.interpretation", w, 0 if len(state["turns"]) >= 3 else None, [], gap="Нет вывода о механизме падения")
    grounded = [c for c in claims if any(_revealed_before(state, f, c[0]) for f in confirming)]
    alt_checked = any(f in state["revealed"] for alt in world.alternatives for f in alt.distinguish_by)
    score = 1 + 2 * bool(grounded) + bool(grounded and alt_checked)
    if refuted and not state["flags"].get("revision"):
        score = min(score, 1)
    quotes = [_quote(x) for x in (grounded or claims)[:1]]
    return _result("K4.interpretation", w, min(score, 4), quotes, [f for f in confirming if state["revealed"].get(f)],
                   gap="Вывод не опирается на различающий факт" if not grounded else ("Альтернатива не проверена" if not alt_checked else ""))


def score_K13(world, state, w):
    decisions = state["decisions"]
    if not decisions and not _asked(state, "choice") and not _asked(state, "summary"):
        return _result("K13", w, None, [])
    if not decisions:
        return _result("K13", w, 0, [], gap="Решение не принято")
    hits = _find(state, r"(предлага|выбира|запуска|делаем|рекоменду|начн|останавлива)")
    reason = [h for h in hits if re.search(r"(потому что|так как|данные|показал|из-за|раз )", h[1], re.I)]
    condition = _find(state, r"(если .{0,80}(то|переключ|верн|откаж|пересмотр)|при условии|пересмотрю)")
    constraint = _find(state, _terms(world, "constraint", ["недел", "одно изменение", "успеем", "до старта", "срок", "бюджет"]))
    score = 1 + bool(reason) + bool(reason and condition) + bool(reason and condition and constraint)
    return _result("K13", w, min(score, 4), [_quote(x) for x in (reason or hits)[:1] + condition[:1]],
                   gap="Нет условия пересмотра" if not condition else ("Не учтено ограничение по сроку" if not constraint else ""))


def score_K2(world, state, w):
    """Структура: декомпозиция метрики или задачи и порядок веток."""
    lists = [t for t in state["turns"] if len(t.get("labels", [])) >= 2 and re.search(r"(^|\n)\s*\d[.)]", t["text"])]
    decomp = _find(state, r"(разобь|разложу|декомпоз|по шагам|по этапам|воронк|дерево|формул|= .{0,40}[×*]|складывается из|состоит из)")
    order = _find(state, r"(сначала|в первую очередь|начну с|потом|затем|дальше|самый большой|крупнейш|где больше всего)")
    closing = _find(state, r"(исключ|отпада|закрываю ветку|не подтвердил|остаётся|осталась|не считаю|не учитываю|значит)")
    if not (lists or decomp or order):
        return _result("K2", w, 0 if len(state["turns"]) >= 4 else None, [], gap="Нет структуры разбора")
    score = 1 + bool(decomp) + bool(decomp and order) + bool(decomp and order and closing)
    quotes = [_quote(x) for x in (decomp or order)[:1] + closing[:1]]
    if not quotes and lists:
        quotes = [{"turn_id": lists[0]["id"], "quote": lists[0]["units"][0]}]
    return _result("K2", w, min(score, 4), quotes, strength="Задача разложена на части и пройдена по порядку" if score >= 3 else "",
                   gap="Метрика не разложена на множители или шаги" if not decomp else ("Не видно порядка веток" if not order else "Ветки не закрыты выводами"))


def score_K6(world, state, w):
    """Проектирование решения: для кого, в какой момент, как работает, минимальная версия."""
    inits = state["initiatives"]
    if not inits:
        return _result("K6", w, 0 if _asked(state, "choice") else None, [], gap="Решение не предложено")
    who = _find(state, r"(для (тех|учеников|клиентов|пользователей|авторов|новых|групп|сегмент)|кому|в момент|в конце|после (первого|оплат|заказ|урок)|на экране|в карточке|в корзине)")
    terms = world.mechanism.signal_terms
    linked = [(t, u) for t, u in _units(state) if any(x in u.lower() for x in terms) and re.search(r"(предлага|сдела|добав|покаж|внедр|запуска|верн|убер|измен)", u, re.I)]
    mvp = _find(state, r"(mvp|минимальн|сначала вручную|вручную|пилот|на части|прототип|без разработки|за неделю|упрощ\w* верси)")
    score = 1 + bool(who) + bool(who and linked) + bool(who and linked and mvp)
    return _result("K6", w, min(score, 4), [_quote(x) for x in (linked or who)[:1] + mvp[:1]],
                   gap="Не сказано, для кого и в какой момент" if not who else ("Решение не связано с причиной" if not linked else "Нет минимальной версии для проверки"))


def score_K10(world, state, w):
    """Экономика: деньги, сравнение эффекта и затрат, чувствительность. Арифметика проверяется кодом."""
    money = _find(state, r"(₽|руб|марж|выручк|доход|окупа|roi|ltv|cac|юнит|прибыл|затрат|стоимост|бюджет)")
    if not money and not _asked(state, "economics"):
        return _result("K10", w, None, [])
    numeric = [h for h in money if numbers_in(h[1])]
    compare = _find(state, r"(окупа|дешевле|дороже|против|vs|больше, чем|меньше, чем|на каждый|за счёт|принес|даст .{0,60}(₽|руб|тыс|млн)|, но .{0,60}(меньше|ниже|потер|−)|ценой|маржа \d)")
    sensitivity = _find(state, r"(в худшем|при сниж|если .{0,40}(упад|сниз|окаж)|чувствительн|диапазон|от .{0,10}\d.{0,15} до .{0,10}\d|пессимист|оптимист)")
    wrong = [c for c in state["calculations"] if not c.get("ok", True)]
    score = (1 if money else 0) + bool(numeric) + bool(numeric and compare) + bool(numeric and compare and sensitivity)
    if wrong:
        score = min(score, 2)
    return _result("K10", w, min(score, 4), [_quote(x) for x in (numeric or money)[:1] + sensitivity[:1]],
                   gap="Ошибка в расчёте" if wrong else ("Нет чисел в экономике" if not numeric else ("Эффект не сопоставлен с затратами" if not compare else "Нет проверки чувствительности")))


def score_K11(world, state, w):
    """Стратегия: выбор направления с рынком, преимуществом и альтернативными издержками."""
    choice = _find(state, r"(выбира|ставк|фокус|направлени|стратег|делаем ставку|предлагаю (идти|развивать|сосредоточ))")
    if not choice and not _asked(state, "strategy"):
        return _result("K11", w, None, [])
    market = _find(state, r"(рын|конкурент|спрос|доля рынка|объём|объем|сегмент рынка|аудитори\w* .{0,20}(растёт|больше))")
    tradeoff = _find(state, r"(не будем|откажемся|отложим|ценой|альтернативн\w* издерж|вместо|жертву|не делаем)")
    edge = _find(state, r"(преимуществ|сложно повторить|у нас есть|наш\w* (данные|база|канал)|барьер|если .{0,60}(пересмотр|переключ|верн))")
    score = (1 if choice else 0) + bool(choice and market) + bool(choice and market and tradeoff) + bool(choice and market and tradeoff and edge)
    return _result("K11", w, min(score, 4), [_quote(x) for x in (choice or market)[:1] + tradeoff[:1]],
                   gap="Выбор без рынка и конкурентов" if not market else ("Не сказано, от чего отказываемся" if not tradeoff else "Нет преимущества или условия пересмотра"))


def score_K15(world, state, w):
    """Адаптация: реакция на новую вводную. До события навык не наблюдается."""
    if not state["events"]:
        return _result("K15", w, None, [])
    turns = state.get("event_turns", {})
    after = min(turns.values()) if turns else 0
    later = [t for t in state["turns"] if t["id"] > after]
    if not later:
        return _result("K15", w, None, [])
    ack = _find(state, r"(с учётом|с учетом|раз (бюджет|срок|кампани)|теперь|новые вводные|урезан|сократил|меньше времени|раньше)", after)
    adapt = _find(state, r"(пересмотр|переставлю|сокращу|успеем|выберу|оставлю|отложу|урежу|вместо|сдвину|меньше)", after)
    keep = _find(state, r"(всё ещё|по-прежнему|остаётся|сохраню|не меняю)", after)
    score = 1 + bool(ack) + bool(ack and adapt) + bool(ack and adapt and (keep or state["flags"].get("revision")))
    return _result("K15", w, min(score, 4), [_quote(x) for x in (ack or adapt)[:1] + adapt[:1]],
                   gap="Новая вводная не учтена" if not ack else ("План не изменён под вводную" if not adapt else "Не сказано, что сохраняется из плана"))


def score_K3_research(world, state, w):
    """Интервью с пользователем: открытые вопросы, прошлое поведение, без наведения, уточнение события,
    отделение фактов от интерпретаций в выводе."""
    research = state.get("research_quality", [])
    if not research:
        return _result("K3.research", w, 0 if state["turns"] else None, [], gap="Вопросов респонденту не было")
    open_share = sum(r["open"] for r in research) / len(research)
    leading = [r for r in research if r["leading"]]
    past = [r for r in research if r.get("past")]
    topics = {r.get("topic") for r in research if r.get("topic") and r.get("topic") != "default"}
    summary = _find(state, r"(^\s*(вывод|итог|факт)|факт[ыа]?:|интерпретац|она сказала|он сказал|со слов)")
    separated = _find(state, r"(факт.{0,80}(интерпретац|значит|вывод|гипотез)|интерпретац|это (моё|мое) предположение|это гипотеза)")
    score = 1 + (open_share >= 0.7) + bool(past and len(topics) >= 2) + bool(summary and separated)
    if leading:
        score = min(score, 2)
    turns = {t["id"]: t for t in state["turns"]}
    quotes = [{"turn_id": r["turn"], "quote": turns[r["turn"]]["units"][0]} for r in (leading or research)[:1] if turns[r["turn"]]["units"]]
    quotes += [_quote(x) for x in separated[:1]]
    gap = ("Есть наводящие вопросы" if leading else "Мало открытых вопросов" if open_share < 0.7
           else "Мало вопросов о прошлом поведении и разных событиях" if not (past and len(topics) >= 2)
           else "В выводе факты не отделены от интерпретаций")
    return _result("K3.research", w, min(score, 4), quotes, gap=gap if score < 4 else "",
                   strength="Вопросы открытые и про прошлый опыт" if score >= 3 else "")


HYP = re.compile(r"(гипотез|предполага|скорее всего|возможно|думаю|причин|потому что|из-за|значит|дело в|виноват)", re.I)
DEC = re.compile(r"(предлага|выбира|запуска|делаем|рекоменду|начн|вернуть|сменить|верну|сменю)", re.I)


SCORERS = {"K1": score_K1, "K3": score_K3, "K4": score_K4, "K5": score_K5, "K7": score_K7,
           "K8": score_K8, "K9": score_K9, "K12": score_K12, "K13": score_K13, "K14": score_K14,
           "K2": score_K2, "K6": score_K6, "K10": score_K10, "K11": score_K11, "K15": score_K15,
           "K4.data_quality": score_K4_data_quality, "K4.segmentation": score_K4_segmentation,
           "K4.interpretation": score_K4_interpretation, "K3.research": score_K3_research}


def generic_scorer(cid):
    def scorer(world, state, w):
        return _result(cid, w, None, [], status="not_observed")
    return scorer


# ---------- Итог (E03) ----------

def aggregate(criteria: list[dict], threshold: float = PRELIMINARY_COVERAGE) -> dict:
    observed = [c for c in criteria if c["status"] == "observed" and c["score"] is not None]
    total_weight = sum(c["weight"] for c in criteria)
    observed_weight = sum(c["weight"] for c in observed)
    if not observed_weight:
        return {"total": None, "coverage": 0.0, "preliminary": True, "label": "Недостаточно данных"}
    total = 100 * sum(c["weight"] * c["score"] for c in observed) / (4 * observed_weight)
    coverage = 100 * observed_weight / total_weight
    return {"total": total, "coverage": coverage, "preliminary": coverage < threshold,
            "label": "Предварительная оценка" if coverage < threshold else ""}


STRENGTHS = {
    "K1": "Цель и разрыв до неё названы явно", "K3": "Выделены пользователи, которых проблема касается сильнее",
    "K4": "Вывод опирается на сравнение данных", "K5": "Версия причины связана с фактами и проверена против альтернативы",
    "K7": "Выбор обоснован и сравнён с другими вариантами", "K8": "Есть метрика успеха с порогом и защитная метрика",
    "K9": "Проверка устроена так, что её результат можно интерпретировать", "K12": "Риск назван вместе с сигналом и действием",
    "K13": "Решение учитывает срок и ограничения", "K14": "Итог собран в ясную рекомендацию со следующим шагом",
}


def plural(n: int, one: str, few: str, many: str) -> str:
    tail = n % 100
    word = many if 11 <= tail <= 14 else one if n % 10 == 1 else few if 2 <= n % 10 <= 4 else many
    return f"{n} {word}"


def main_error(criteria: list[dict]) -> Optional[dict]:
    """E04: одна главная ошибка по весу и последствиям. Для сильного ответа не придумываем."""
    candidates = [c for c in criteria if c["status"] == "observed" and c["score"] is not None and c["score"] <= 2 and c["weight"] > 0]
    if not candidates:
        return None
    worst = max(candidates, key=lambda c: (c["weight"] * (4 - c["score"]), -c["score"]))
    cid = worst["criterion_id"].split(".")[0]
    return {"criterion_id": worst["criterion_id"], "label": worst["label"], "gap": worst["gap"],
            "evidence": worst["evidence_quotes"][:1], "fact_ids": worst["fact_ids"],
            "consequence": CONSEQUENCES.get(cid, ""), "question": QUESTIONS.get(cid, "")}


def evaluate_attempt(world: CaseWorld, state: dict, model: Optional[Callable] = None) -> dict:
    started = time.time()
    criteria = []
    # Рубрика попытки заморожена при старте (грейд, режим); старые попытки — рубрика кейса
    rubric = state.get("rubric") or [{"id": c.id, "weight": c.weight, "required": True} for c in world.rubric.criteria]
    for criterion in rubric:
        cid = criterion["id"]
        if not criterion.get("required", True):
            result = _result(cid, 0.0, None, [], status="not_required")
            result["note"] = "В быстрой практике проверяется один навык" if state.get("mode") == "quick" else "На этом грейде не требуется"
            criteria.append(result)
            continue
        scorer = SCORERS.get(cid) or SCORERS.get(cid.split(".")[0], generic_scorer(cid))
        result = scorer(world, state, criterion["weight"])
        result["criterion_id"] = cid
        # Цитаты только проверенные (E02.5)
        result["evidence_quotes"] = [q for q in result["evidence_quotes"] if valid_quote(state, q)]
        criteria.append(result)
    raw_local = json.loads(json.dumps(criteria))
    source = "local"
    model_error = ""
    if model:
        try:
            criteria, source = merge_model(criteria, model(world, state, criteria), state), "model+local"
        except Exception as error:  # модель недоступна: локальная оценка остаётся, причина видна
            model_error = type(error).__name__
    threshold = 85.0 if state.get("settings", {}).get("strictness") == "strict" else PRELIMINARY_COVERAGE
    summary = aggregate(criteria, threshold)
    if state.get("ended_by") == "time":
        summary["preliminary"] = True
        summary["label"] = "Время вышло: оценены только проявленные навыки"
    hints = state.get("hints", 0)
    strengths = [c for c in criteria if c["status"] == "observed" and (c["score"] or 0) >= 3 and c["evidence_quotes"]][:3]
    links = {}
    for c in criteria:
        link = LEARNING.get(c["criterion_id"].split(".")[0], {})
        if link.get("exercise"):
            link = link | {"exercise_text": EXERCISES[link["exercise"]]}
        links[c["criterion_id"]] = link
    error = main_error(criteria)
    return {
        "version": {"rubric": world.rubric.version, "schema": state.get("schema_version", "2.0"), "evaluator": EVALUATOR_VERSION, "source": source},
        "case_id": world.id, "case_version": world.version, "grade": state["grade"], "mode": state["mode"],
        "criteria": criteria, "raw_local": raw_local, "model_error": model_error,
        "total": summary["total"], "coverage": summary["coverage"], "preliminary": summary["preliminary"], "label": summary["label"],
        "quality": summary["total"], "hints": hints, "independence": "Без подсказок" if not hints else f"Подсказок: {hints}",
        "completeness": plural(len(state['turns']), "ход", "хода", "ходов") + (f", новых вводных: {len(state['events'])}" if state['events'] else ""),
        "duration_ms": max(0, (state.get("finished_at") or int(time.time() * 1000)) - state["started_at"]),
        "strengths": [{"criterion_id": c["criterion_id"], "label": c["label"], "text": c["strength"] or STRENGTHS.get(c["criterion_id"].split(".")[0], f"Уровень {c['score']} из 4"), "quote": c["evidence_quotes"][0]} for c in strengths],
        "main_error": error, "learning": links,
        "strong_approach": world.strong_approach, "mechanism": world.mechanism.summary,
        "calculations": state["calculations"], "simulations": state["simulations"],
        "evaluated_in_ms": int(1000 * (time.time() - started)),
    }


def merge_model(local: list[dict], model_output: dict, state: dict) -> list[dict]:
    """Принимает оценку модели только при валидной схеме, диапазоне и цитатах (E02.6)."""
    by_id = {c["criterion_id"]: c for c in model_output.get("criteria", []) if isinstance(c, dict)}
    merged = []
    for item in local:
        m = by_id.get(item["criterion_id"])
        if not m or m.get("status") not in ("observed", "not_observed"):
            merged.append(item)
            continue
        score = m.get("score")
        if m["status"] == "observed" and not (isinstance(score, int) and 0 <= score <= 4):
            merged.append(item)
            continue
        quotes = [q for q in m.get("evidence_quotes", []) if isinstance(q, dict) and valid_quote(state, q)]
        if m["status"] == "observed" and not quotes and item["evidence_quotes"]:
            quotes = item["evidence_quotes"]
        if m["status"] == "observed" and not quotes:
            merged.append(item)  # оценка без подтверждённой цитаты не принимается
            continue
        merged.append(item | {"status": m["status"], "score": score if m["status"] == "observed" else None,
                              "evidence_quotes": quotes[:3], "gap": str(m.get("gap", item["gap"]))[:200],
                              "strength": str(m.get("strength", item["strength"]))[:200],
                              "improvement": str(m.get("improvement", item["improvement"]))[:200],
                              "confidence": float(m.get("confidence", 0.8)), "source": "model"})
    return merged


# ---------- Работа над ошибкой (E04) ----------

def evaluate_retry(world: CaseWorld, state: dict, original: dict, criterion_id: str, answer: str) -> dict:
    """Повторная проверка того же навыка в том же контексте и версии рубрики.

    Ответ добавляется как отдельный ход попытки-копии; исходная оценка не меняется.
    """
    from .engine import process_turn  # локальный импорт: движок не зависит от оценки
    retry_state = json.loads(json.dumps(state))
    retry_state["status"] = "active"
    retry_state["asked"] = list(retry_state["asked"])
    process_turn(world, retry_state, answer)
    retry_state["status"] = "finished"
    before = next(c for c in original["criteria"] if c["criterion_id"] == criterion_id)
    scorer = SCORERS.get(criterion_id) or SCORERS.get(criterion_id.split(".")[0], generic_scorer(criterion_id))
    after = scorer(world, retry_state, before["weight"])
    after["evidence_quotes"] = [q for q in after["evidence_quotes"] if valid_quote(retry_state, q)]
    fixed = (after["score"] or 0) > (before["score"] or 0)
    remaining = after["gap"] if (after["score"] or 0) < 4 else ""
    if remaining and remaining == before["gap"] and fixed:
        remaining = ""
    # Не повторяем устранённую претензию: если цитата из интервью уже приведена, просим только проверку причины
    quote_used = bool(re.search(r"«[^»]{10,}»|\"[^\"]{10,}\"|вспомнил", answer, re.I))
    if quote_used and "цитат" in (remaining or "").lower():
        remaining = "Как проверишь, что эта причина массовая, а не единичная?"
    link = LEARNING.get(criterion_id.split(".")[0], {})
    return {
        "criterion_id": criterion_id, "rubric_version": original["version"]["rubric"],
        "before": {"score": before["score"], "gap": before["gap"], "quotes": before["evidence_quotes"]},
        "after": {"score": after["score"], "gap": after["gap"], "quotes": after["evidence_quotes"]},
        "answer": answer, "improved": fixed, "delta": (after["score"] or 0) - (before["score"] or 0),
        "fixed": before["gap"] if fixed else "", "remaining": remaining,
        "new_contradictions": [c for c in retry_state["contradictions"] if c not in state["contradictions"]],
        "learning": link | ({"exercise_text": EXERCISES[link["exercise"]]} if link.get("exercise") else {}),
        "original_total_unchanged": original["total"],
    }
