"""Развитие навыков (E05): история по компетенциям, повторяющиеся ошибки, интервальное повторение,
перенос на другую отрасль и карта готовности.

Наблюдения разных видов не смешиваются: самостоятельная попытка, исправление, защита и упражнение
показываются отдельно. Динамика строится только по сопоставимым наблюдениям: та же версия рубрики и тот же грейд.
"""

from __future__ import annotations

from collections import Counter, defaultdict
from typing import Optional

from .evaluate import EXERCISES as SKILL_EXERCISES
from .evaluate import LEARNING
from .exercises import for_skill, public
from .schema import SKILLS

DAY = 86_400_000
DEFAULT_INTERVALS = [1, 3, 7, 14]


def observations(attempts: list[dict], worlds: dict, exercises: list[dict]) -> list[dict]:
    obs = []
    for attempt in attempts:
        state = attempt["state"]
        ev = attempt.get("evaluation")
        if state.get("status") != "finished" or not ev:
            continue
        world = worlds.get(state["case_id"])
        industry = world.industry if world else ""
        at = state.get("finished_at") or attempt.get("updated_at") or 0
        independent = not state.get("hints")
        for c in ev["criteria"]:
            if c["status"] != "observed" or c["score"] is None or not c.get("weight"):
                continue
            obs.append({"skill": c["criterion_id"].split(".")[0], "criterion": c["criterion_id"], "score": c["score"], "at": at,
                        "kind": "attempt" if independent else "assisted", "case": state["case_id"], "industry": industry,
                        "grade": state.get("grade"), "mode": state.get("mode"), "rubric": ev["version"]["rubric"], "gap": c.get("gap", "")})
        for r in attempt.get("retries", []):
            if r["after"]["score"] is not None:
                obs.append({"skill": r["criterion_id"].split(".")[0], "criterion": r["criterion_id"], "score": r["after"]["score"],
                            "at": r.get("at", at), "kind": "correction", "case": state["case_id"], "industry": industry,
                            "grade": state.get("grade"), "mode": "retry", "rubric": r["rubric_version"], "gap": r.get("remaining", "")})
        for a in (attempt.get("defense") or {}).get("answers", []):
            if a.get("after") is not None:
                obs.append({"skill": a["criterion_id"].split(".")[0], "criterion": a["criterion_id"], "score": a["after"], "at": at,
                            "kind": "defense", "case": state["case_id"], "industry": industry, "grade": state.get("grade"),
                            "mode": "defense", "rubric": ev["version"]["rubric"], "gap": a.get("remaining", "")})
    for e in exercises:
        obs.append({"skill": e["skill"], "criterion": e["skill"], "score": e["score"], "at": e["at"], "kind": "exercise",
                    "case": e["id"], "industry": e.get("industry", ""), "grade": None, "mode": "exercise", "rubric": "exercise", "gap": ""})
    return sorted(obs, key=lambda o: o["at"])


def schedule(items: list[dict], intervals: list[int]) -> dict:
    """Интервальное повторение: удачный результат удлиняет интервал, слабый возвращает к первому."""
    last = items[-1]
    streak = 0
    for o in reversed(items):
        if o["score"] >= 3:
            streak += 1
        else:
            break
    days = intervals[min(streak, len(intervals)) - 1] if streak else intervals[0]
    return {"next_at": last["at"] + days * DAY, "interval_days": days, "streak": streak}


def build(attempts: list[dict], worlds: dict, data: dict, now: int) -> dict:
    intervals = data.get("intervals") or DEFAULT_INTERVALS
    obs = observations(attempts, worlds, data.get("exercises", []))
    by_skill: dict[str, list[dict]] = defaultdict(list)
    for o in obs:
        by_skill[o["skill"]].append(o)
    played = {a["state"]["case_id"] for a in attempts}
    skills = []
    for skill, items in by_skill.items():
        own = [o for o in items if o["kind"] == "attempt"]
        helped = [o for o in items if o["kind"] in ("assisted", "correction", "defense", "exercise")]
        gaps = Counter(o["gap"] for o in items if o["gap"] and o["score"] <= 2)
        repeated = [g for g, n in gaps.most_common(3) if n >= 2]
        # Сопоставимые наблюдения: самостоятельные, одна версия рубрики и грейд последнего
        last_own = own[-1] if own else None
        comparable = [o for o in own if last_own and o["rubric"] == last_own["rubric"] and o["grade"] == last_own["grade"]]
        sched = schedule(items, intervals)
        link = LEARNING.get(skill, {})
        skills.append({
            "skill": skill, "label": SKILLS.get(skill, skill), "observations": len(items),
            "independent": {"count": len(own), "average": round(sum(o["score"] for o in own) / len(own), 2) if own else None},
            "with_help": {"count": len(helped), "average": round(sum(o["score"] for o in helped) / len(helped), 2) if helped else None},
            "trend": [{"at": o["at"], "score": o["score"], "case": o["case"]} for o in comparable[-6:]],
            "trend_note": "" if len(comparable) >= 2 else "Мало сопоставимых наблюдений для динамики",
            "repeated_errors": repeated, "last_industry": items[-1]["industry"], "last_at": items[-1]["at"],
            "next_review_at": sched["next_at"], "interval_days": sched["interval_days"], "due": now >= sched["next_at"],
            "lesson": link.get("lesson"), "chapter": link.get("chapter"),
            "exercise_text": SKILL_EXERCISES.get(link.get("exercise", ""), ""),
        })
    skills.sort(key=lambda s: (s["independent"]["average"] if s["independent"]["average"] is not None else (s["with_help"]["average"] or 0)))
    recommendation = None
    due = [s for s in skills if s["due"]]
    target = (due or skills or [None])[0]
    if target:
        avg = target["independent"]["average"] if target["independent"]["average"] is not None else target["with_help"]["average"]
        why = f"Средний балл {avg:g} из 4 по {target['observations']} наблюдениям"
        if target["repeated_errors"]:
            why += f". Повторяется: «{target['repeated_errors'][0]}»"
        if target["due"]:
            why += ". Подошёл срок повторения"
        exercises = for_skill(target["skill"], avoid_industry=target["last_industry"])
        case = next((w for w in worlds.values() if target["skill"] in {c.id.split(".")[0] for c in w.rubric.criteria}
                     and w.industry != target["last_industry"] and w.id not in played and not w.id.startswith("gen-")), None)
        recommendation = {"skill": target["skill"], "label": target["label"], "why": why,
                          "lesson": target["lesson"], "chapter": target["chapter"],
                          "exercise": public(exercises[0]) if exercises else None,
                          "exercise_text": None if exercises else target["exercise_text"],
                          "case": {"id": case.id, "title": case.title, "industry": case.industry} if case else None,
                          "transfer": bool(case or (exercises and exercises[0]["industry"] != target["last_industry"]))}
    return {"skills": skills, "due": [s["skill"] for s in due], "recommendation": recommendation, "intervals": intervals,
            "volume": {"attempts": len({o["case"] for o in obs if o["kind"] in ("attempt", "assisted")}), "observations": len(obs),
                       "exercises": len(data.get("exercises", []))},
            "note": "Карта готовности показывает навыки по твоим ответам. Она не обещает оффер."}


def valid_intervals(values: list[int]) -> Optional[str]:
    if not 2 <= len(values) <= 6:
        return "Нужно от 2 до 6 интервалов"
    if any(not 1 <= v <= 60 for v in values) or any(b <= a for a, b in zip(values, values[1:])):
        return "Интервалы должны расти, от 1 до 60 дней"
    return None
