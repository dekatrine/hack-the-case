"""Генерация нового сценария (C02, C04b).

Порядок до первого хода: выбрать контекст и механизм → посчитать полный мир кодом → проверить
арифметику и легенду → сохранить неизменяемую версию → показать только публичную часть.

Уникальность: подпись сценария = контекст × механизм × затронутая группа × шаг. Сценарий считается
повтором, если совпадает контекст и механизм, или в той же отрасли тот же механизм бьёт по тому же шагу.
Число попыток ограничено, при неудаче отдаём проверенный готовый кейс. Если пул исчерпан, сообщаем
об этом и предлагаем осознанное повторение.
"""

from __future__ import annotations

import hashlib
import random
from typing import Callable, Optional

from .builder import build
from .calc import fmt
from .contexts import INDUSTRIES
from .schema import CaseWorld
from .validate import brief_problems, world_problems

MECHANISMS = ("step_release", "mix_shift", "price_change")
MAX_TRIES = 4
PERIODS = ["Месяц назад", "Последние две недели"]
SHARES = [(50, 30, 20), (45, 35, 20), (40, 35, 25), (55, 25, 20), (40, 30, 30)]
QUESTIONS = [
    "Как ты выяснишь, что изменилось, и что предложишь сделать?",
    "С чего начнёшь и как поймёшь, где именно теряются {who}?",
    "Что будешь проверять первым и какое решение предложишь руководителю?",
]
RUBRIC = [("K1", 0.10, "Метрика и разрыв до цели"), ("K2", 0.10, "Разложение по шагам пути"),
          ("K4.data_quality", 0.10, "Проверка учёта"), ("K4.segmentation", 0.15, "Разрез по группам и шагам"),
          ("K4.interpretation", 0.20, "Вывод о причине опирается на различающий факт"), ("K5", 0.15, "Версия, альтернатива и способ различить"),
          ("K13", 0.10, "Решение с условием пересмотра"), ("K14", 0.10, "Итог для руководителя")]


def signature(ctx_id: str, mechanism: str, group: int, step: int) -> str:
    return f"{ctx_id}|{mechanism}|{group}|{step}"


def _parts(sig: str) -> dict:
    ctx, mech, group, step = sig.split("|")
    return {"ctx": ctx, "mech": mech, "group": int(group), "step": int(step)}


def industry_of(ctx_id: str) -> str:
    return next(ind for ind, items in INDUSTRIES.items() if any(c["id"] == ctx_id for c in items))


def is_similar(sig: str, history: list[str]) -> bool:
    """Повтор по ключевым сущностям (контекст), причине (механизм) и механике (шаг) в той же отрасли."""
    new = _parts(sig)
    for old_sig in history:
        old = _parts(old_sig)
        if old["ctx"] == new["ctx"] and old["mech"] == new["mech"]:
            return True
        if old["mech"] == new["mech"] and old["step"] == new["step"] and industry_of(old["ctx"]) == industry_of(new["ctx"]) and old["group"] == new["group"]:
            return True
    return False


def candidates(industry: Optional[str], history: list[str]) -> list[tuple[str, dict, str]]:
    pool = []
    for ind, items in INDUSTRIES.items():
        if industry and ind != industry:
            continue
        for ctx in items:
            for mech in MECHANISMS:
                if not any(_parts(h)["ctx"] == ctx["id"] and _parts(h)["mech"] == mech for h in history):
                    pool.append((ind, ctx, mech))
    return pool


def _stem(word: str) -> str:
    word = word.lower().strip("«»")
    return word[:-2] if len(word) > 6 else word


def _counts(n: int, rates: tuple[float, float, float]) -> list[int]:
    c1 = round(n * rates[0])
    c2 = round(c1 * rates[1])
    c3 = round(c2 * rates[2])
    return [n, c1, c2, c3]


def make_world(industry: str, ctx: dict, mech: str, seed: int) -> dict:
    """Полный скрытый мир: числа считаются кодом из одной базы наблюдений."""
    rng = random.Random(seed)
    n_total = rng.choice(range(10000, 40001, 1000))
    groups = ctx["channels"] if mech == "mix_shift" else ctx["groups"]
    shares = list(rng.choice(SHARES))
    rng.shuffle(shares)
    base_rates = []
    for _ in groups:
        base_rates.append((rng.uniform(0.84, 0.95), rng.uniform(0.55, 0.75), rng.uniform(0.6, 0.85)))
    group = rng.randrange(3)
    step = rng.choice([2, 3]) if mech == "step_release" else 3
    cur_rates = [list(r) for r in base_rates]
    cur_shares = list(shares)
    if mech == "step_release":
        cur_rates[group][step - 1] *= rng.uniform(0.45, 0.6)
    elif mech == "price_change":
        for r in cur_rates:
            r[2] *= rng.uniform(0.76, 0.82)
    else:  # mix_shift: растёт слабый канал, конверсия внутри каналов стабильна
        weakest = min(range(3), key=lambda i: base_rates[i][1] * base_rates[i][2])
        base_rates[weakest] = (base_rates[weakest][0], base_rates[weakest][1] * 0.7, base_rates[weakest][2] * 0.8)
        cur_rates[weakest] = list(base_rates[weakest])
        group = weakest
        grow = 25
        cur_shares[weakest] += grow
        others = [i for i in range(3) if i != weakest]
        take = [grow * cur_shares[i] // (cur_shares[others[0]] + cur_shares[others[1]]) for i in others]
        take[-1] = grow - take[0]
        for i, t in zip(others, take):
            cur_shares[i] -= t
    base_counts = [_counts(n_total * s // 100, tuple(r)) for s, r in zip(shares, base_rates)]
    cur_counts = [_counts(n_total * s // 100, tuple(r)) for s, r in zip(cur_shares, cur_rates)]
    steps = ctx["steps"]
    funnel = []
    for i, name in enumerate(steps):
        b = sum(c[i] for c in base_counts)
        c = sum(c[i] for c in cur_counts)
        funnel.append((f"s{i}", name, b, c))
    base_pct = 100 * funnel[-1][2] / n_total
    cur_pct = 100 * funnel[-1][3] / n_total
    base1, cur1 = round(base_pct, 1), round(cur_pct, 1)
    if base1 - cur1 < 1.5:
        raise ValueError("Падение слишком мало для диагностики")
    last = steps[-1].lower()
    who, unit = ctx["who"], ctx["unit"]
    g_name = groups[group]
    step_name = steps[step]
    weeks = rng.choice(["Три недели", "Пять недель", "Шесть недель"])

    def pct(a, b):
        return fmt(round(100 * a / b, 1)) + "%"

    step_table = table_rows = None
    facts = []
    if mech == "step_release":
        facts.append({"id": "F_releases", "title": "Изменения в продукте", "kind": "note", "source": "История релизов", "period": "Последние два месяца",
                      "reveal": "on_request", "triggers": ["релиз", "изменен", "что менял", "обновлен", "выкат", "версия"],
                      "text": f"{weeks} назад обновили экран шага «{step_name}». Других изменений в пути не было."})
        step_table = [[g, pct(bc[step], bc[step - 1]), pct(cc[step], cc[step - 1])] for g, bc, cc in zip(groups, base_counts, cur_counts)]
        facts.append({"id": "F_step", "title": f"Переход к шагу «{step_name}» по группам", "kind": "table", "source": "Продуктовая аналитика",
                      "period": f"{PERIODS[0]} и {PERIODS[1].lower()}", "reveal": "on_request",
                      "triggers": ["шаг", "переход", "по группам", _stem(step_name.split()[0]), "где теря", "конверси шаг"],
                      "columns": [ctx["dim"], PERIODS[0], PERIODS[1]], "rows": step_table, "text": f"Доля дошедших до шага «{step_name}» из предыдущего шага."})
        mix_rows = [[c, f"{s}%", f"{s}%"] for c, s in zip(ctx["channels"], (50, 30, 20))]
        support = f"Обращений про шаг «{step_name}» стало втрое больше, почти все — от группы «{g_name}»."
    elif mech == "price_change":
        facts.append({"id": "F_releases", "title": "Изменения в продукте", "kind": "note", "source": "История релизов", "period": "Последние два месяца",
                      "reveal": "on_request", "triggers": ["релиз", "изменен", "что менял", "обновлен", "выкат", "версия"],
                      "text": "Интерфейс пути за два месяца не менялся."})
        facts.append({"id": "F_price", "title": "Цена", "kind": "note", "source": "Финансы", "period": "Последние два месяца", "reveal": "on_request",
                      "triggers": ["цен", "стоим", "тариф", "дорог", "подорож", "сколько стоит"],
                      "text": f"{weeks} назад цену на {ctx['money']} подняли на 15%. Конкуренты цены не меняли."})
        mix_rows = [[c, f"{s}%", f"{s}%"] for c, s in zip(ctx["channels"], (50, 30, 20))]
        support = f"Обращений с вопросом «почему так дорого» стало вдвое больше, во всех группах одинаково."
    else:
        facts.append({"id": "F_releases", "title": "Изменения в продукте", "kind": "note", "source": "История релизов", "period": "Последние два месяца",
                      "reveal": "on_request", "triggers": ["релиз", "изменен", "что менял", "обновлен", "выкат", "версия"],
                      "text": "Интерфейс пути и цены за два месяца не менялись."})
        facts.append({"id": "F_marketing", "title": "Маркетинг", "kind": "note", "source": "Маркетинг", "period": "Последние два месяца", "reveal": "on_request",
                      "triggers": ["маркетинг", "бюджет", "реклам", "кампани", "привлечен"],
                      "text": f"{weeks} назад маркетинг втрое увеличил бюджет на канал «{g_name}»."})
        mix_rows = [[c, f"{s}%", f"{cs}%"] for c, s, cs in zip(ctx["channels"], shares, cur_shares)]
        support = "Число обращений в поддержку не изменилось."
    facts.append({"id": "F_mix", "title": "Состав по каналам привлечения", "kind": "table", "source": "Маркетинговая аналитика",
                  "period": f"{PERIODS[0]} и {PERIODS[1].lower()}", "reveal": "on_request",
                  "triggers": ["канал", "состав", "источник", "трафик", "привлечен", "микс", "откуда пришл"],
                  "columns": ["Канал", PERIODS[0], PERIODS[1]], "rows": mix_rows, "text": f"Доля {unit} по каналам привлечения."})
    facts.insert(0, {"id": "F_product", "title": "Как устроен продукт", "kind": "note", "source": "Описание продукта", "period": "",
                     "reveal": "open", "triggers": ["как устроен", "продукт", "путь пользоват"],
                     "text": f"{ctx['product'][0].upper() + ctx['product'][1:]}. {ctx['action']}. Путь: " + " → ".join(steps) + "."})
    facts.append({"id": "F_support", "title": "Обращения в поддержку", "kind": "note", "source": "Поддержка", "period": PERIODS[1],
                  "reveal": "on_request", "triggers": ["поддержк", "обращен", "жалоб", "отзыв"], "text": support})
    facts.append({"id": "F_tracking", "title": "Проверка учёта событий", "kind": "note", "source": "Команда данных", "period": PERIODS[1],
                  "reveal": "on_request", "triggers": ["учёт", "учет", "трекинг", "логир", "артефакт", "качеств", "сломал", "сверк", "корректн"],
                  "text": f"Событие «{steps[-1]}» сверили с бэкендом: расхождение меньше 1%."})

    base_seg = ", ".join(pct(bc[3], bc[0]) for bc in base_counts)
    seg_note = (f"Признак известен заранее. {PERIODS[0]} доли групп были {', '.join(f'{s}%' for s in shares)}, конверсия {base_seg}."
                if mech == "mix_shift" else f"Признак известен заранее. {PERIODS[0]} конверсия по группам была {base_seg}, доли групп не менялись.")
    seg_rows = [(f"g{i}", g, cur_counts[i][0], cur_counts[i][3]) for i, g in enumerate(groups)]
    dim = "Канал привлечения" if mech == "mix_shift" else ctx["dim"]
    goal_guard = ctx["guardrail"]
    question = rng.choice(QUESTIONS).format(who=who)
    narrative = (f"Ты {ctx['role']}, твой продукт — {ctx['product']}. {ctx['action']}.\n\n"
                 f"{PERIODS[0]} до шага «{steps[-1]}» доходили {fmt(base1)}% {unit}, сейчас — {fmt(cur1)}%. "
                 f"Руководитель просит вернуть {fmt(base1)}% за шесть недель. Условие: {goal_guard[0].lower() + goal_guard[1:]}.\n\n{question}")

    g_terms = [t for t in (_stem(w) for w in g_name.split()) if len(t) >= 4]
    if mech == "step_release":
        mechanism = {"summary": f"После обновления экрана «{step_name}» у группы «{g_name}» переход на этот шаг упал. Остальные группы и состав аудитории не изменились.",
                     "since": f"{weeks} назад", "affected": [g_name], "confirming_facts": ["F_releases", "F_step", "F_segments", "F_support"],
                     "refuting_facts": ["F_mix", "F_tracking"], "leak_terms": g_terms,
                     "signal_terms": g_terms + [_stem(step_name.split()[0]), "обновлен", "релиз", "экран"]}
        alternatives = [
            {"id": "mix", "claim": "Изменился состав аудитории", "distinguish_by": ["F_mix"], "triggers": ["состав", "канал", "трафик", "аудитор"], "verdict": "Доли каналов не менялись."},
            {"id": "tracking", "claim": "Сломался учёт", "distinguish_by": ["F_tracking"], "triggers": ["учёт", "учет", "трекинг", "артефакт"], "verdict": "Расхождение меньше 1%."},
        ]
        fix = "Вернуть прежнюю версию экрана для группы «" + g_name + "»"
        fix_triggers = ["вернуть", "откат", "прежн", "экран", "исправ"]
        strong = (f"Разложить путь по шагам и найти, что потеря на переходе к шагу «{step_name}». Разрезать по признаку «{ctx['dim']}»: падает только группа «{g_name}». "
                  "Исключить смену состава аудитории и учёт. Связать с обновлением экрана и обращениями. Вернуть прежнюю версию для этой группы или исправить экран, следить за защитной метрикой.")
    elif mech == "price_change":
        mechanism = {"summary": f"Цену на {ctx['money']} подняли на 15%: на последнем шаге теряются все группы одинаково, интерфейс и состав аудитории не менялись.",
                     "since": f"{weeks} назад", "affected": ["Все группы"], "confirming_facts": ["F_price", "F_segments", "F_funnel", "F_support"],
                     "refuting_facts": ["F_mix", "F_releases", "F_tracking"], "leak_terms": ["подорож", "повысил", "15%"],
                     "signal_terms": ["цен", "дорог", "подорож", "стоимост", "тариф"]}
        alternatives = [
            {"id": "mix", "claim": "Изменился состав аудитории", "distinguish_by": ["F_mix"], "triggers": ["состав", "канал", "трафик", "аудитор"], "verdict": "Доли каналов не менялись."},
            {"id": "release", "claim": "Сломался интерфейс", "distinguish_by": ["F_releases"], "triggers": ["релиз", "интерфейс", "экран", "баг", "обновлен"], "verdict": "Интерфейс не менялся."},
        ]
        fix = "Пересмотреть цену или дать понятное обоснование цены на последнем шаге"
        fix_triggers = ["цен", "скидк", "вернуть цену", "обоснован", "пробн"]
        strong = ("Разложить путь по шагам: потеря на последнем шаге. Разрез по группам показывает одинаковое падение, значит дело не в одной группе. "
                  "Исключить состав аудитории и интерфейс. Связать с повышением цены. Сравнить потерю выручки от снижения конверсии с ростом цены и выбрать: вернуть цену, дать скидку на первую покупку или объяснить ценность, с защитной метрикой.")
    else:
        mechanism = {"summary": f"Маркетинг втрое увеличил бюджет на канал «{g_name}». Доля этого канала выросла, а его конверсия всегда была ниже. Внутри каналов конверсия не изменилась.",
                     "since": f"{weeks} назад", "affected": [g_name], "confirming_facts": ["F_mix", "F_segments", "F_marketing"],
                     "refuting_facts": ["F_releases", "F_tracking"], "leak_terms": g_terms + ["бюджет"],
                     "signal_terms": g_terms + ["состав", "доля канал", "микс", "внутри канал", "бюджет", "маркетинг"]}
        alternatives = [
            {"id": "release", "claim": "Сломался интерфейс", "distinguish_by": ["F_releases"], "triggers": ["релиз", "интерфейс", "экран", "баг", "обновлен"], "verdict": "Интерфейс не менялся."},
            {"id": "tracking", "claim": "Сломался учёт", "distinguish_by": ["F_tracking"], "triggers": ["учёт", "учет", "трекинг", "артефакт"], "verdict": "Расхождение меньше 1%."},
        ]
        fix = f"Перераспределить бюджет с канала «{g_name}» или отдельно довести этот трафик"
        fix_triggers = ["бюджет", "канал", "перераспредел", "таргет", "трафик"]
        strong = (f"Разложить путь по шагам и разрезать по каналам привлечения: внутри каналов конверсия стабильна, вырос вес канала «{g_name}» с низкой конверсией. "
                  "Исключить интерфейс и учёт. Отделить эффект состава от эффекта внутри каналов. Решить вместе с маркетингом: перераспределить бюджет или считать новую норму и улучшать путь для этого канала.")

    public_text = narrative.lower()
    mechanism["leak_terms"] = [t for t in mechanism["leak_terms"] if t not in public_text]
    gap = base1 - cur1
    initiatives = [
        {"id": "fix", "name": fix, "triggers": fix_triggers, "mechanism_fit": "Прямо", "cost": "Две недели",
         "simulation": {"metric_delta_pp": round(gap * 0.8, 1), "guardrails": {goal_guard: "без изменений"}, "caveats": ["Эффект виден через две недели"], "params": {"share_restored": 0.8}}},
        {"id": "discount", "name": "Скидка всем на последнем шаге", "triggers": ["скидк", "промокод", "акци"], "mechanism_fit": "Мимо", "cost": "Неделя",
         "simulation": {"metric_delta_pp": round(gap * 0.3, 1), "guardrails": {goal_guard: "нарушено"}, "caveats": ["Снижает доход с каждого"], "params": {"discount": 15}, "breaches_guardrail": True}},
        {"id": "reminder", "name": f"Напоминание тем, кто не дошёл до шага «{steps[-1]}»", "triggers": ["напомин", "пуш", "уведомл", "письм"], "mechanism_fit": "Слабо", "cost": "Неделя",
         "simulation": {"metric_delta_pp": round(gap * 0.15, 1), "guardrails": {"Отписки": "+0,5 п.п."}, "caveats": ["Не устраняет причину"], "params": {}}},
    ]
    spec = {
        "id": "gen-" + hashlib.sha1(f"{ctx['id']}|{mech}|{seed}".encode()).hexdigest()[:10], "version": 1,
        "title": f"{ctx['metric']} упала: {ctx['product'].split('«')[-1].rstrip('»') if '«' in ctx['product'] else ctx['product']}",
        "source": {"kind": "ai_simulation", "title": "Сценарий, собранный генератором Hack the Case"},
        "industry": industry, "product": ctx["product"], "audience": who.capitalize(), "audience_job": ctx["action"],
        "business_model": f"Платят за {ctx['money']}", "role": ctx["role"].capitalize(), "problem": f"Упала {ctx['metric'].lower()}",
        "direction": "product_execution", "types": ["diagnostics", "analytics", "generated"], "minutes": 25,
        "unit": unit, "periods": PERIODS, "funnel": funnel,
        "base_text": f"{PERIODS[0]} до шага «{steps[-1]}» доходили {fmt(base1)}% {unit} ({fmt(funnel[-1][2])} из {fmt(n_total)}). Сейчас — {fmt(cur1)}% ({fmt(funnel[-1][3])} из {fmt(n_total)}).",
        "goal": {"metric": ctx["metric"], "target": base1, "horizon": "за шесть недель", "guardrail": goal_guard},
        "goal_text": f"Вернуть {ctx['metric'].lower()} к {fmt(base1)}% за шесть недель. Условие: {goal_guard[0].lower() + goal_guard[1:]}.",
        "constraints": ["Шесть недель", goal_guard],
        "segments": {"title": f"{ctx['metric']} по признаку «{dim}»", "column": dim, "note": seg_note,
                     "triggers": ["сегмент", "разрез", "групп", "по признак"] + [_stem(w) for w in dim.split() if len(w) > 3] + ([ "канал", "источник"] if mech == "mix_shift" else []),
                     "rows": seg_rows},
        "facts": facts, "mechanism": mechanism, "alternatives": alternatives, "initiatives": initiatives,
        "events": [{"id": "deadline", "after_turn": 6, "text": "Руководитель сообщает: результат нужен на две недели раньше."}],
        "unknown": ["доход с клиента за всё время (LTV)", "стоимость привлечения (CAC)", "NPS сервиса"],
        "lexicon": {"пользователь": who[:-1] if who.endswith("и") else who, "пользователи": who, "пользователей": unit},
        "rubric": RUBRIC, "strong_approach": strong, "narrative": narrative,
        "scoring": {"segment_known": [_stem(w) for w in dim.split() if len(w) > 3] + [t for g in groups for t in (_stem(w) for w in g.split()) if len(t) >= 4],
                    "segment_reading": ["только у", "только в", "внутри", "состав", "одинаково", "во всех", "в каждой"],
                    "guard": [_stem(w) for w in goal_guard.split()[:2]], "constraint": ["шесть недель", "6 недель", "две недели"]},
    }
    world = build(spec)
    world["signature"] = signature(ctx["id"], mech, group, step)
    return world


def generate(industry: Optional[str], history: list[str], seed: Optional[int] = None,
             narrator: Optional[Callable[[CaseWorld], Optional[str]]] = None, fallback: Optional[Callable[[], Optional[CaseWorld]]] = None) -> dict:
    """Возвращает {"world": dict, "signature": str} или {"exhausted": True} / {"fallback": CaseWorld}."""
    rng = random.Random(seed)
    pool = candidates(industry, history)
    if not pool:
        return {"exhausted": True}
    rng.shuffle(pool)
    tries = 0
    for ind, ctx, mech in pool:
        if tries >= MAX_TRIES:
            break
        tries += 1
        try:
            data = make_world(ind, ctx, mech, rng.randrange(10 ** 9))
        except ValueError:
            continue
        sig = data.pop("signature")
        if is_similar(sig, history):
            continue
        world = CaseWorld.model_validate(data)
        if narrator:  # модель пишет легенду по открытой части; принимаем только проверенный текст
            text = narrator(world)
            if text and not brief_problems(world, text):
                data["brief"]["narrative"] = text.strip()
                data["source"]["title"] = "Сценарий генератора, легенда написана моделью"
                world = CaseWorld.model_validate(data)
        if world_problems(world):
            continue
        return {"world": data, "signature": sig}
    return {"fallback": fallback() if fallback else None}
