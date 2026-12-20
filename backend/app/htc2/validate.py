"""Проверка кейса до показа (C04, C04a, C04b).

Ошибка любой проверки делает кейс невалидным: загрузчик его не показывает,
генератор отправляет на исправление или берёт проверенный резервный кейс.
"""

from __future__ import annotations

import re

from .calc import close, conversion, numbers_in, weighted_average
from .schema import CaseWorld

FIELD_LABELS = re.compile(r"(^|\n)\s*\**\s*(продукт|для кого|задача команды|задача|особенность|аудитория|контекст)\s*\**\s*[:\n]", re.I)


def brief_problems(world: CaseWorld, narrative: str | None = None) -> list[str]:
    """Редакторская проверка легенды: живой текст, без полей и подсказок, только публичные числа."""
    text = (narrative if narrative is not None else world.brief.narrative).strip()
    problems = []
    if not text:
        return ["Пустая легенда"]
    if not text[0].isupper():
        problems.append("Легенда начинается со строчной буквы")
    if FIELD_LABELS.search(text):
        problems.append("В легенде шаблонные поля вместо рассказа")
    paragraphs = [p for p in text.split("\n\n") if p.strip()]
    if not 2 <= len(paragraphs) <= 3:
        problems.append(f"Легенда должна быть 2–3 абзаца, сейчас {len(paragraphs)}")
    if not re.search(r"\bты\b|\bтебе\b|\bтвой\b|\bтвоя\b|\bтвоё\b|\bтвои\b", text, re.I):
        problems.append("Легенда не обращается к кандидату на «ты»")
    last = paragraphs[-1].strip() if paragraphs else ""
    if not last.endswith("?"):
        problems.append("Легенда не заканчивается открытым вопросом")
    if re.search(r"(…|\.\.\.)$", text) or re.search(r"\s[а-яё]{1,2}$", text):
        problems.append("Легенда обрывается")
    allowed = set()
    for fact in world.facts:
        if fact.reveal == "open":
            allowed.update(round(n, 4) for n in numbers_in(fact.text))
            allowed.update(round(v, 4) for v in fact.values.values())
    allowed.update({round(world.goal.current, 4), round(world.goal.target, 4)})
    for constraint in world.constraints:
        allowed.update(round(n, 4) for n in numbers_in(constraint))
    word_numbers = {"шесть": 6, "три": 3, "две": 2, "два": 2, "одно": 1}
    for n in numbers_in(text):
        if round(n, 4) not in allowed and n not in word_numbers.values():
            problems.append(f"В легенде число {n:g}, которого нет в публичных фактах")
    lower = text.lower()
    leak = [term for term in world.mechanism.leak_terms if term in lower]
    if leak:
        problems.append("Легенда подсказывает скрытую причину: " + ", ".join(leak))
    return problems


def world_problems(world: CaseWorld) -> list[str]:
    problems: list[str] = []
    ids = [f.id for f in world.facts]
    if len(ids) != len(set(ids)):
        problems.append("Повторяются ID фактов")
    # Сегменты: доли, средневзвешенная = текущее значение цели, сегментация только по признакам «до события»
    if world.segments:
        shares = [s.share for s in world.segments]
        if not close(sum(shares), 100, 0.01):
            problems.append(f"Доли сегментов дают {sum(shares)}%, а не 100%")
        avg = weighted_average(shares, [s.rate for s in world.segments])
        if not close(avg, world.goal.current, 0.01):
            problems.append(f"Средневзвешенная по сегментам {avg:.4f} не равна текущему значению {world.goal.current}")
        for s in world.segments:
            if not s.known_before:
                problems.append(f"Сегмент «{s.name}» опирается на признак, неизвестный до события")
        table = world.fact(world.segment_fact) if world.segment_fact else None
        cols = world.segment_columns
        if table and table.rows and cols:
            pct = lambda v: numbers_in(str(v))[0]
            for seg in world.segments:
                row = next((r for r in table.rows if seg.name.strip("«»") in str(r[0])), None)
                if not row:
                    problems.append(f"Сегмента {seg.name} нет в таблице")
                    continue
                if "share" in cols and not close(pct(row[cols["share"]]), seg.share, 0.05):
                    problems.append(f"Доля сегмента {seg.name} в таблице не равна {seg.share}%")
                if "rate" in cols and not close(pct(row[cols["rate"]]), seg.rate, 0.05):
                    problems.append(f"Показатель сегмента {seg.name} в таблице не равен {seg.rate}%")
                if "count" in cols and "paid" in cols and not close(conversion(row[cols["paid"]], row[cols["count"]]), seg.rate, 0.05):
                    problems.append(f"В таблице сегмента {seg.name} {row[cols['paid']]}/{row[cols['count']]} не равно {seg.rate}%")
            if "count" in cols and "paid" in cols:
                body = [r for r in table.rows if not str(r[0]).lower().startswith("итого")]
                students = sum(int(r[cols["count"]]) for r in body)
                paid = sum(int(r[cols["paid"]]) for r in body)
                if not close(conversion(paid, students), world.goal.current, 0.01):
                    problems.append("Итог таблицы сегментов не сходится с текущим значением цели")
    # Воронка: монотонность и совпадение с таблицей
    for period in ("base", "current"):
        values = [getattr(step, period) for step in world.funnel]
        if any(b > a for a, b in zip(values, values[1:])):
            problems.append(f"Воронка {period} не монотонна")
    if world.funnel:
        overall = conversion(world.funnel[-1].current, world.funnel[0].current)
        if not close(overall, world.goal.current, 0.01):
            problems.append(f"Итог воронки {overall:.2f}% не равен текущему значению {world.goal.current}%")
        table = world.fact("F_funnel")
        if table and table.rows:
            for row, step in zip(table.rows, world.funnel):
                if (int(row[1]), int(row[2])) != (step.base, step.current):
                    problems.append(f"Таблица воронки расходится со схемой на шаге «{step.name}»")
    # Ссылки механизма и альтернатив на существующие факты
    for fact_id in world.mechanism.confirming_facts + world.mechanism.refuting_facts:
        if fact_id not in ids:
            problems.append(f"Механизм ссылается на неизвестный факт {fact_id}")
    for alt in world.alternatives:
        for fact_id in alt.distinguish_by:
            if fact_id not in ids:
                problems.append(f"Альтернатива {alt.id} ссылается на неизвестный факт {fact_id}")
    if len(world.alternatives) < 2:
        problems.append("Нужно минимум две правдоподобные альтернативы")
    # Факт раскрывается только по запросу, если у него есть триггеры
    for fact in world.facts:
        if fact.reveal == "on_request" and not fact.triggers:
            problems.append(f"Факт {fact.id} нельзя запросить: нет триггеров")
    # Внутренняя арифметика текстов фактов с values
    price = world.fact("F_price")
    if price and price.values.get("reached"):
        rate = conversion(price.values["paid"], price.values["reached"])
        if not any(close(n, round(rate, 1), 0.05) for n in numbers_in(price.text)):
            problems.append("В факте о цене неверная доля оплативших")
    margin = world.fact("F_margin")
    if margin and margin.values:
        v = margin.values
        if not close(v["lesson"] - v["teacher"] - v["fees"], v["margin"]):
            problems.append("Экономика урока не сходится")
    problems += brief_problems(world)
    return problems
