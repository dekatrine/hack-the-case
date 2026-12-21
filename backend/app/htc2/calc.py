"""Арифметика кейсов. Все расчёты выполняет код, модель только формулирует (E02.3)."""

from __future__ import annotations

import re

NUMBER = re.compile(r"(?<![\w.,])[-−+]?\d[\d\s\u00a0]*(?:[.,]\d+)?")


def parse_number(text: str) -> float:
    return float(text.replace("\u00a0", "").replace(" ", "").replace("−", "-").replace(",", "."))


def numbers_in(text: str) -> list[float]:
    """Числа из текста: «5 000», «18,56», «−4». Склеенные пробелом тысячи читаются как одно число."""
    found = []
    for match in NUMBER.finditer(text):
        raw = match.group().strip()
        # «3 п.п. в группе 30%» → не склеиваем 3 и 30: пробел внутри числа допустим только перед тремя цифрами
        parts = re.split(r"[\s\u00a0]+", raw)
        if len(parts) > 1 and not all(len(p.split(",")[0].split(".")[0]) == 3 for p in parts[1:]):
            for part in parts:
                if part:
                    try:
                        found.append(parse_number(part))
                    except ValueError:
                        pass
            continue
        try:
            found.append(parse_number(raw))
        except ValueError:
            pass
    return found


def weighted_average(shares: list[float], rates: list[float]) -> float:
    total = sum(shares)
    return sum(s * r for s, r in zip(shares, rates)) / total


def contribution(share_pct: float, delta_pp: float) -> float:
    """Изменение общего показателя при росте в одном сегменте при неизменных долях (T06)."""
    return share_pct * delta_pp / 100


def gap(current: float, target: float) -> float:
    return target - current


def gap_closed_share(delta_pp: float, current: float, target: float) -> float:
    return 100 * delta_pp / (target - current)


def relative_change(before: float, after: float) -> float:
    return 100 * (after - before) / before


def conversion(numerator: float, denominator: float) -> float:
    return 100 * numerator / denominator


def close(a: float, b: float, tolerance: float = 0.06) -> bool:
    """Совпадение с допуском на округление: абсолютным для малых чисел и 0,5% для больших."""
    return abs(a - b) <= max(tolerance, abs(b) * 0.005)


def fmt(value: float, digits: int = 2) -> str:
    """Русский формат: запятая, без лишних нулей, тонкая группировка тысяч."""
    if abs(value - round(value)) < 1e-9:
        text = f"{int(round(value)):,}".replace(",", "\u00a0")
    else:
        text = f"{value:.{digits}f}".rstrip("0").rstrip(".").replace(".", ",")
    return text.replace("-", "−")


def derived_for_world(world) -> dict[str, float]:
    """Производные величины мира, которые кандидат может посчитать и которые проверяются кодом."""
    out: dict[str, float] = {}
    goal = world.goal
    out["gap_pp"] = round(gap(goal.current, goal.target), 4)
    if world.segments:
        out["weighted"] = round(weighted_average([s.share for s in world.segments], [s.rate for s in world.segments]), 4)
        for s in world.segments:
            out[f"contrib_3pp_{s.id}"] = round(contribution(s.share, 3), 4)
    steps = world.funnel
    for prev, nxt in zip(steps, steps[1:]):
        out[f"conv_{nxt.id}_base"] = round(conversion(nxt.base, prev.base), 2)
        out[f"conv_{nxt.id}_current"] = round(conversion(nxt.current, prev.current), 2)
    if steps:
        out["overall_base"] = round(conversion(steps[-1].base, steps[0].base), 2)
        out["overall_current"] = round(conversion(steps[-1].current, steps[0].current), 2)
    return out


def check_candidate_calculations(text: str, world) -> list[dict]:
    """Ищет в ответе расчёты, которые можно сверить с миром.

    Возвращает список {kind, claimed, expected, ok}. Распознаём только однозначные случаи:
    вклад сегмента в общий показатель, средневзвешенную, разрыв до цели. Остальное не трогаем.
    """
    checks: list[dict] = []
    lower = text.lower()
    nums = numbers_in(text)
    goal = world.goal
    # Вклад: «+3 п.п. в группе 30% → +0,9 п.п. в целом» (T06)
    if world.segments and re.search(r"(в целом|общ|всей|итог|по школе|в сумме|по всем|по банку|по продукту)", lower):
        pp = [(m.start(), parse_number(m.group(1))) for m in re.finditer(r"([-+−]?\d+(?:[.,]\d+)?)\s*(?:п\.?\s?п|процентн\w* пункт|пункт)", lower)]
        shares = [(m.start(), parse_number(m.group(1))) for m in re.finditer(r"(\d+(?:[.,]\d+)?)\s*%", lower)]
        if len(pp) >= 2:
            delta_pos, delta = pp[0]
            seg_hits = [(abs(pos - delta_pos), value) for pos, value in shares
                        if any(close(value, s.share, 0.01) for s in world.segments)]
            if seg_hits:
                share = min(seg_hits)[1]
                seg = next(s for s in world.segments if close(share, s.share, 0.01))
                claimed = pp[1][1]
                expected = contribution(seg.share, abs(delta))
                checks.append({"kind": "contribution", "segment": seg.id, "delta_pp": abs(delta),
                               "claimed": abs(claimed), "expected": round(expected, 4), "ok": close(abs(claimed), expected, 0.05)})
    # Итог после вклада: 18,56 + 0,9 = 19,46
    for n in nums:
        if goal.current < n < goal.target and not close(n, goal.current) and n not in (s.rate for s in world.segments):
            total_delta = n - goal.current
            if 0 < total_delta < goal.target - goal.current and re.search(r"(станет|будет|итог|получ|выраст|до\s)", lower):
                checks.append({"kind": "new_total", "claimed": n, "expected_from_delta": round(total_delta, 4), "ok": True})
    # Разрыв до цели
    if re.search(r"(разрыв|не хватает|осталось|до цели|gap)", lower):
        expected = gap(goal.current, goal.target)
        cands = [n for n in nums if 0 < n < goal.target and not close(n, goal.current) and not close(n, goal.target)]
        if cands:
            best = min(cands, key=lambda n: abs(n - expected))
            if abs(best - expected) < 3:
                checks.append({"kind": "gap", "claimed": best, "expected": round(expected, 4), "ok": close(best, expected, 0.05)})
    # Средневзвешенная
    if world.segments and re.search(r"(средневзвеш|взвешен|в среднем по|сходится)", lower):
        expected = weighted_average([s.share for s in world.segments], [s.rate for s in world.segments])
        cands = [n for n in nums if abs(n - expected) < 3]
        if cands:
            best = min(cands, key=lambda n: abs(n - expected))
            checks.append({"kind": "weighted", "claimed": best, "expected": round(expected, 4), "ok": close(best, expected, 0.05)})
    # Явная арифметика «a × b = c», «a / b = c»: проверяем кодом, без знания мира
    for m in re.finditer(r"(\d[\d\s\u00a0]*[.,]?\d*)\s*([×x*/])\s*(\d[\d\s\u00a0]*[.,]?\d*)\s*=\s*(\d[\d\s\u00a0]*[.,]?\d*)", text):
        try:
            a, b, c = (float(g.replace(" ", "").replace("\u00a0", "").replace(",", ".")) for g in (m.group(1), m.group(3), m.group(4)))
        except ValueError:
            continue
        value = a * b if m.group(2) in "×x*" else (a / b if b else None)
        if value is None:
            continue
        checks.append({"kind": "arith", "claimed": c, "expected": round(value, 4), "ok": close(value, c, max(0.01 * abs(value), 0.05)), "text": m.group(0)})
    return checks
