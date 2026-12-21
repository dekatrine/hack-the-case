"""Сборка мира кейса из компактного описания (C03, C04b).

Описание задаёт абсолютные числа воронки и сегментов. Проценты, итоги, таблицы и тексты
открытых фактов считаются кодом из одной базы наблюдений, поэтому разрезы сходятся.
Результат проходит validate.world_problems до записи в каталог.
"""

from __future__ import annotations

from .calc import conversion, fmt


def _pct(value: float, digits: int = 1) -> str:
    return fmt(round(value, digits)) + "%"


def build(spec: dict) -> dict:
    s = dict(spec)
    funnel = s["funnel"]  # [(id, name, base, current)]
    first, last = funnel[0], funnel[-1]
    current = round(conversion(last[3], first[3]), 2)
    base = round(conversion(last[2], first[2]), 2)
    unit = s["unit"]  # «учеников», «покупателей» — родительный падеж множественного числа
    goal = dict(s["goal"], current=current, unit="%")

    facts: list[dict] = []
    facts.append({
        "id": "F_base", "title": s.get("base_title", goal["metric"]), "kind": "number", "source": "Аналитика",
        "period": s["periods"][0] + " и " + s["periods"][1].lower(), "reveal": "open",
        "triggers": ["сколько", "текущ", "сейчас"],
        "text": s.get("base_text") or f"{s['periods'][0]}: {fmt(last[2])} из {fmt(first[2])} {unit} ({_pct(base, 2)}). "
                                       f"{s['periods'][1]}: {fmt(last[3])} из {fmt(first[3])} ({_pct(current, 2)}).",
        "values": {"base": base, "current": current},
    })
    facts.append({
        "id": "F_goal", "title": "Цель и ограничение", "kind": "note", "source": "Руководитель продукта",
        "period": goal["horizon"], "reveal": "open", "triggers": ["цел", "ограничен", "срок", "защитн"],
        "text": s.get("goal_text") or f"Поднять показатель «{goal['metric']}» с {_pct(current, 2)} до {_pct(goal['target'], 2)} "
                                       f"{goal['horizon']}. Условие: {goal['guardrail'].lower()}.",
        "values": {"current": current, "target": goal["target"]},
    })
    facts.append({
        "id": "F_funnel", "title": s.get("funnel_title", "Воронка"), "kind": "table", "source": "Продуктовая аналитика",
        "period": f"{s['periods'][0]} и {s['periods'][1].lower()}", "unit": unit, "base": funnel[0][1],
        "reveal": "on_request", "triggers": ["воронк", "шаг", "этап", "где теря", "где отва", "конверси", "путь"],
        "text": s.get("funnel_note", ""),
        "columns": ["Шаг", s["periods"][0], s["periods"][1]],
        "rows": [[name, b, c] for _, name, b, c in funnel],
    })

    segments = []
    seg_spec = s.get("segments")
    if seg_spec:
        total = first[3]
        rows = []
        paid_sum = 0
        count_sum = 0
        for seg_id, name, count, paid in seg_spec["rows"]:
            share = round(100 * count / total, 2)
            rate = round(conversion(paid, count), 2)
            segments.append({"id": seg_id, "name": name, "share": share, "rate": rate})
            rows.append([name, _pct(share, 2), count, paid, _pct(rate, 2)])
            paid_sum += paid
            count_sum += count
        if count_sum != total or paid_sum != last[3]:
            raise ValueError(f"{s['id']}: сегменты дают {count_sum}/{paid_sum}, воронка {total}/{last[3]}")
        rows.append(["Итого", "100%", count_sum, paid_sum, _pct(current, 2)])
        facts.append({
            "id": "F_segments", "title": seg_spec["title"], "kind": "table", "source": seg_spec.get("source", "Аналитика"),
            "period": s["periods"][1], "unit": unit, "base": funnel[0][1], "reveal": "on_request",
            "triggers": seg_spec["triggers"], "text": seg_spec.get("note", ""),
            "columns": [seg_spec["column"], "Доля", funnel[0][1], last[1], "Конверсия"], "rows": rows,
        })
    facts.extend(s["facts"])

    world = {
        "id": s["id"], "version": s.get("version", 1), "title": s["title"], "source": s.get("source", {"kind": "author", "title": "Авторский кейс Hack the Case"}),
        "company": s.get("company", ""), "industry": s["industry"], "product": s["product"], "stage": s.get("stage", ""),
        "audience": s["audience"], "audience_job": s.get("audience_job", ""), "business_model": s.get("business_model", ""),
        "role": s["role"], "problem": s["problem"], "goal": goal, "constraints": s.get("constraints", []),
        "resources": s.get("resources", []), "prior_actions": s.get("prior_actions", []), "horizon": goal["horizon"],
        "direction": s["direction"], "types": s["types"], "skills": sorted({c[0].split(".")[0] for c in s["rubric"]}),
        "minutes": s.get("minutes", 25), "lexicon": s.get("lexicon", {}),
        "brief": {"narrative": s["narrative"].strip()},
        "facts": facts, "segments": segments, "segment_fact": "F_segments" if segments else "",
        "segment_columns": {"share": 1, "count": 2, "paid": 3, "rate": 4} if segments else {},
        "funnel": [{"id": i, "name": n, "base": b, "current": c} for i, n, b, c in funnel],
        "mechanism": s["mechanism"], "alternatives": s["alternatives"], "initiatives": s["initiatives"],
        "events": s.get("events", []), "respondents": s.get("respondents", []), "unknown": s.get("unknown", []),
        "rubric": {"version": "2.0", "grade": "middle", "criteria": [
            {"id": cid, "weight": weight, "expected": [expected]} for cid, weight, expected in s["rubric"]]},
        "strong_approach": s["strong_approach"], "scoring": s.get("scoring", {}),
    }
    return world
