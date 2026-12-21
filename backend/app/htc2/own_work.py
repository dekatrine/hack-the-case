"""Вакансия и своё тестовое (I05).

Тексты вакансий и загруженные файлы — недоверенные данные: никакие инструкции из них не выполняются,
активное содержимое не открывается. Файл обрабатывается в памяти и не хранится; в попытке остаётся
только текст, который кандидат проверил и при необходимости исправил.
"""

from __future__ import annotations

import io
import re
import zipfile
from xml.etree import ElementTree

from .calc import close, numbers_in
from .schema import SKILLS

MAX_BYTES = 5 * 1024 * 1024
MAX_UNZIPPED = 40 * 1024 * 1024
MAX_SLIDES = 120
INJECTION = re.compile(r"(игнорируй|ignore (all|previous)|system prompt|ты (теперь|должен)|поставь .{0,20}(балл|100)|выстав\w* .{0,20}(балл|оценк)|как ии|as an ai)", re.I)


# ---------- Вакансия ----------

SKILL_RULES = [
    ("K4", r"(sql|аналити|данн|дашборд|метабейз|tableau|python|excel|когорт|воронк)"),
    ("K8", r"(метрик|kpi|north star|okr|показател)"),
    ("K9", r"(a/b|а/б|аб-тест|эксперимент|сплит|гипотез\w* .{0,20}провер)"),
    ("K3", r"(custdev|кастдев|интервью с польз|исследован|discovery|jtbd|ux-иссл|пользовател\w* (потребн|пробл))"),
    ("K5", r"(гипотез|первопричин|root cause|диагност)"),
    ("K7", r"(приоритиз|roadmap|роадмап|бэклог|backlog|rice|ice)"),
    ("K10", r"(юнит-?экономик|unit economics|p&l|монетизац|выручк|ltv|cac|ценообраз|pricing)"),
    ("K11", r"(стратег|рын|конкурент|позиционир|go-to-market|gtm)"),
    ("K6", r"(проектир|прототип|figma|фигм|требован\w* к продукт|постановк\w* задач|user story|спецификац)"),
    ("K13", r"(принят\w* решен|ответственност|ownership|запуск|delivery|результат)"),
    ("K14", r"(стейкхолдер|коммуникац|презент|выступ|договарив|руководств)"),
    ("K12", r"(риск|качеств|инцидент|надёжност|надежност)"),
]
EXPLICIT = re.compile(r"(требуем|ожидаем|обязательн|нужн|необходим|опыт|умение|умеешь|знание|знаешь|владение|будет плюсом|плюсом|понимание|навык|\bот \d+ (лет|год))", re.I)
DIRECTION_BY_SKILL = {"K4": "product_execution", "K5": "product_execution", "K8": "product_execution", "K9": "product_experiment",
                      "K3": "product_segmentation", "K6": "product_sense", "K7": "product_sense", "K10": "product_strategy",
                      "K11": "product_strategy", "K13": "product_strategy", "K14": "product_sense", "K12": "product_experiment"}


def _fragments(text: str) -> list[str]:
    parts = []
    for line in re.split(r"\n+", text):
        line = re.sub(r"^\s*([-•*–—]|\d+[.)])\s*", "", line).strip()
        if not line:
            continue
        for piece in re.split(r"(?<=[.;])\s+(?=[А-ЯA-Z])", line):
            if len(piece.strip()) >= 3:
                parts.append(piece.strip())
    return parts


def analyze_vacancy(text: str, worlds: dict) -> dict:
    """Требования со ссылками на фрагменты, выводы отдельно, компетенции, кейсы и план подготовки."""
    fragments = _fragments(text)
    explicit, inferred, ignored = [], [], []
    skills: dict[str, list[str]] = {}
    for frag in fragments:
        if INJECTION.search(frag):
            ignored.append(frag)
            continue
        hits = [sid for sid, rx in SKILL_RULES if re.search(rx, frag, re.I)]
        for sid in hits:
            skills.setdefault(sid, []).append(frag)
        if EXPLICIT.search(frag) and hits:
            explicit.append({"fragment": frag, "skills": hits})
        elif hits:
            inferred.append({"fragment": frag, "skills": hits, "note": "Вывод из описания задач, в требованиях прямо не сказано"})
    low = text.lower()
    context = []
    if re.search(r"\bb2b\b|для бизнеса|корпоратив", low):
        context.append("Работа с продуктом для компаний — вывод из описания, не требование")
    if re.search(r"(финтех|банк|платеж|платёж)", low):
        context.append("Финансовая отрасль — пригодятся кейсы про платежи и активацию")
    if re.search(r"(маркетплейс|e-?commerce|ритейл|доставк)", low):
        context.append("E-commerce — пригодятся кейсы про воронку заказа и поиск")
    competencies = sorted(skills, key=lambda s: -len(skills[s]))
    cases = []
    for sid in competencies[:4]:
        for w in worlds.values():
            if w.id.startswith("gen-") or w.id in [c["id"] for c in cases]:
                continue
            if sid in {c.id.split(".")[0] for c in w.rubric.criteria}:
                cases.append({"id": w.id, "title": w.title, "skill": sid, "label": SKILLS[sid]})
                break
    directions = []
    for sid in competencies:
        d = DIRECTION_BY_SKILL.get(sid)
        if d and d not in directions:
            directions.append(d)
    plan = []
    for i, sid in enumerate(competencies[:4], 1):
        plan.append(f"Неделя {i}: {SKILLS[sid].lower()} — быстрая практика по навыку и один полный кейс")
    if competencies:
        plan.append(f"Неделя {len(plan) + 1}: полный собес в формате вакансии и тестовое с защитой")
    return {
        "explicit": explicit, "inferred": inferred, "context": context,
        "competencies": [{"skill": s, "label": SKILLS[s], "fragments": skills[s][:3]} for s in competencies],
        "cases": cases, "directions": directions, "plan": plan,
        "ignored": [{"fragment": f, "note": "Похоже на инструкцию для ИИ — проигнорировано"} for f in ignored],
        "disclaimer": "Это подготовка по тексту вакансии. Реальное собеседование может отличаться.",
    }


# ---------- Загрузка своего тестового ----------

class UploadError(ValueError):
    pass


def _kind(name: str, data: bytes) -> str:
    ext = name.lower().rsplit(".", 1)[-1] if "." in name else ""
    if ext in ("txt", "md") and b"\x00" not in data[:4096]:
        return "text"
    if ext == "pdf" and data[:5] == b"%PDF-":
        return "pdf"
    if ext == "pptx" and data[:4] == b"PK\x03\x04":
        return "pptx"
    raise UploadError("Поддерживаются только текст (.txt, .md), PDF и PPTX. Тип файла не совпадает с расширением или не поддерживается.")


def _pdf_text(data: bytes) -> list[dict]:
    from pypdf import PdfReader
    try:
        reader = PdfReader(io.BytesIO(data))
        if reader.is_encrypted:
            raise UploadError("PDF защищён паролем. Сними защиту или вставь текст вручную.")
        pages = []
        for i, page in enumerate(reader.pages[:MAX_SLIDES], 1):
            pages.append({"label": f"Страница {i}", "text": (page.extract_text() or "").strip()})
        return pages
    except UploadError:
        raise
    except Exception as error:
        raise UploadError("Не удалось прочитать PDF. Вставь текст решения вручную.") from error


def _pptx_text(data: bytes) -> list[dict]:
    """Только текст слайдов из XML. Макросы, встроенные объекты и ссылки не открываются."""
    try:
        archive = zipfile.ZipFile(io.BytesIO(data))
    except zipfile.BadZipFile as error:
        raise UploadError("Файл PPTX повреждён.") from error
    total = sum(info.file_size for info in archive.infolist())
    if total > MAX_UNZIPPED or len(archive.infolist()) > 2000:
        raise UploadError("Презентация слишком большая после распаковки.")
    slides = sorted((n for n in archive.namelist() if re.fullmatch(r"ppt/slides/slide\d+\.xml", n)),
                    key=lambda n: int(re.search(r"(\d+)", n.rsplit("/", 1)[-1]).group(1)))[:MAX_SLIDES]
    out = []
    ns = "{http://schemas.openxmlformats.org/drawingml/2006/main}"
    for i, name in enumerate(slides, 1):
        root = ElementTree.fromstring(archive.read(name))
        paragraphs = []
        for p in root.iter(f"{ns}p"):
            line = "".join(t.text or "" for t in p.iter(f"{ns}t")).strip()
            if line:
                paragraphs.append(line)
        out.append({"label": f"Слайд {i}", "text": "\n".join(paragraphs)})
    return out


def extract(name: str, data: bytes) -> dict:
    if len(data) > MAX_BYTES:
        raise UploadError("Файл больше 5 МБ.")
    if not data:
        raise UploadError("Файл пустой.")
    kind = _kind(name, data)
    if kind == "text":
        try:
            text = data.decode("utf-8")
        except UnicodeDecodeError:
            text = data.decode("cp1251", errors="replace")
        parts = [{"label": "Текст", "text": text.strip()}]
    elif kind == "pdf":
        parts = _pdf_text(data)
    else:
        parts = _pptx_text(data)
    readable = sum(len(p["text"]) for p in parts)
    return {"kind": kind, "parts": parts, "readable": readable >= 40,
            "note": "" if readable >= 40 else "В файле почти нет текстового слоя. Вставь текст решения вручную.",
            "warnings": ["В файле есть фраза, похожая на инструкцию для ИИ: она не выполняется"] if any(INJECTION.search(p["text"]) for p in parts) else []}


# ---------- Оценка своего тестового ----------

def _units(parts: list[dict]) -> list[dict]:
    units = []
    for part in parts:
        for line in re.split(r"\n+|(?<=[.!?])\s+(?=[А-ЯA-Z«])", part["text"]):
            line = line.strip()
            if len(line) >= 3:
                units.append({"where": part["label"], "text": line})
    return units


ARITH = re.compile(r"(\d[\d\s]*[.,]?\d*)\s*([×x*/+−-])\s*(\d[\d\s]*[.,]?\d*)\s*=\s*(\d[\d\s]*[.,]?\d*)")


def _num(s: str) -> float:
    return float(s.replace(" ", "").replace("\u00a0", "").replace(",", "."))


def check_arithmetic(units: list[dict]) -> list[dict]:
    issues = []
    for u in units:
        for m in ARITH.finditer(u["text"]):
            a, op, b, c = _num(m.group(1)), m.group(2), _num(m.group(3)), _num(m.group(4))
            value = a * b if op in "×x*" else a / b if op == "/" and b else a + b if op == "+" else a - b
            if not close(value, c, max(0.01 * abs(value), 0.05)):
                issues.append({"where": u["where"], "quote": m.group(0), "expected": round(value, 4)})
    return issues


QUESTION_WORDS = re.compile(r"(\?|предлож|оцен|рассчита|посчита|опиш|сформулир|определ|выбер|спроектир|обоснуй|как\b|какие\b|какой\b)", re.I)
STOP = {"и", "в", "на", "с", "по", "для", "что", "как", "это", "или", "а", "не", "к", "из", "за", "от", "до", "при", "о", "об", "же"}


def _keywords(text: str) -> set[str]:
    return {w[:6] for w in re.findall(r"[а-яёa-z]{4,}", text.lower()) if w not in STOP}


def evaluate_own(task: str, parts: list[dict]) -> dict:
    """Сопоставление условия и решения: какие пункты закрыты, расчёты, допущения, пропуски."""
    task_items = [f for f in _fragments(task) if QUESTION_WORDS.search(f) and not INJECTION.search(f)]
    units = _units(parts)
    coverage = []
    for item in task_items:
        need = _keywords(item)
        best = max(units, key=lambda u: len(need & _keywords(u["text"])), default=None)
        overlap = len(need & _keywords(best["text"])) if best else 0
        covered = bool(best) and overlap >= max(1, min(3, len(need) // 3))
        coverage.append({"task": item, "covered": covered, "evidence": {"where": best["where"], "quote": best["text"]} if covered else None})
    arithmetic = check_arithmetic(units)
    assumptions = [u for u in units if re.search(r"(допущ|предполож|допустим|если считать|принимаю|возьм[уё]м)", u["text"], re.I)]
    numbers = [u for u in units if numbers_in(u["text"])]
    metrics = [u for u in units if re.search(r"(метрик|порог|п\.?\s?п|конверси|доля)", u["text"], re.I)]
    risks = [u for u in units if re.search(r"(риск|может пойти|если .{0,40}(упад|не сработ))", u["text"], re.I)]
    decision = [u for u in units if re.search(r"(предлагаю|рекомендую|выбираю|итог|делаем)", u["text"], re.I)]
    checks = [
        ("Пункты условия закрыты", sum(c["covered"] for c in coverage), max(1, len(coverage))),
        ("Есть расчёты с числами", min(len(numbers), 3), 3),
        ("Допущения названы явно", min(len(assumptions), 2), 2),
        ("Есть метрики и пороги", min(len(metrics), 2), 2),
        ("Названы риски", min(len(risks), 1), 1),
        ("Есть итоговое решение", min(len(decision), 1), 1),
    ]
    score = round(100 * sum(got / total for _, got, total in checks) / len(checks), 1)
    if arithmetic:
        score = min(score, 70.0)
    gaps = [name for name, got, total in checks if got < total]
    questions = []
    for c in coverage:
        if not c["covered"]:
            questions.append({"where": "Условие", "quote": c["task"], "text": f"В условии: «{c['task']}». Где в решении ответ на этот пункт?"})
    for a in arithmetic[:2]:
        questions.append({"where": a["where"], "quote": a["quote"], "text": f"{a['where']}: «{a['quote']}». Проверь расчёт: получается {a['expected']:g}. Что из этого следует?"})
    for u in (decision[:1] + assumptions[:1] + numbers[:1]):
        if len(questions) >= 4:
            break
        questions.append({"where": u["where"], "quote": u["text"], "text": f"{u['where']}: «{u['text']}». На чём это держится и что изменит твоё решение?"})
    return {"score": score, "checks": [{"name": n, "got": g, "total": t} for n, g, t in checks], "coverage": coverage,
            "arithmetic": arithmetic, "assumptions": [a["text"] for a in assumptions[:5]], "gaps": gaps,
            "questions": questions[:4], "method": "Проверка правилами и арифметикой кодом, без модели"}


def evaluate_defense_answer(question: dict, answer: str) -> dict:
    """Ответ на защите: опора на данные или расчёт, признание ограничения, условие пересмотра."""
    found = []
    if numbers_in(answer):
        found.append("опора на числа")
    if re.search(r"(потому что|так как|данные|по расчёту|по расчету|видно из)", answer, re.I):
        found.append("обоснование")
    if re.search(r"(если .{0,60}(то|пересмотр|переключ|верн)|при условии|ошиб|исправ|уточн)", answer, re.I):
        found.append("условие пересмотра или исправление")
    if re.search(r"(слайд|страниц|в решении|я писал|у меня)", answer, re.I) or question["quote"][:20].lower() in answer.lower():
        found.append("связь с тезисом")
    return {"score": len(found), "found": found}
