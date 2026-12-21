"""Hack the Case 2.0 · схемы кейса, попытки и оценки (C01).

Три независимые сущности:
- CaseWorld — описание кейса: публичная часть, скрытый мир, рубрика. Неизменяемо в пределах версии.
- Attempt — состояние попытки: ходы, раскрытые факты, гипотезы, решения, симуляции.
- Evaluation — результат оценки по критериям. Хранится отдельно от попытки и версионируется.

Скрытые поля (mechanism, alternatives, hidden facts, simulations, rubric.expected) не попадают
в публичный API до завершения попытки: см. CaseWorld.public().
"""

from __future__ import annotations

from typing import Literal, Optional

from pydantic import BaseModel, Field, model_validator

SCHEMA_VERSION = "2.0"
RUBRIC_VERSION = "2.0"

SKILLS = {
    "K1": "Постановка проблемы", "K2": "Структура", "K3": "Понимание пользователей", "K4": "Аналитика",
    "K5": "Гипотезы", "K6": "Проектирование решения", "K7": "Приоритизация", "K8": "Метрики",
    "K9": "Эксперименты", "K10": "Экономика", "K11": "Стратегия", "K12": "Риски",
    "K13": "Принятие решений", "K14": "Коммуникация", "K15": "Адаптация",
}

SourceKind = Literal["published", "adaptation", "author", "ai_simulation"]
SOURCE_LABELS = {
    "published": "Опубликованное задание", "adaptation": "Адаптация",
    "author": "Авторский кейс", "ai_simulation": "AI-симуляция",
}
Reveal = Literal["open", "on_request", "after_event", "hidden"]


class Source(BaseModel):
    kind: SourceKind
    title: str = ""
    url: str = ""


class Fact(BaseModel):
    """Неизменяемый факт мира. Раскрывается только по правилам reveal."""
    id: str
    title: str
    kind: Literal["number", "table", "series", "quote", "note"] = "note"
    source: str = ""            # аналитика, поддержка, интервью, релизы, финансы…
    period: str = ""
    unit: str = ""
    base: str = ""              # знаменатель / база расчёта
    reveal: Reveal = "on_request"
    after_event: str = ""       # id события, после которого факт доступен
    triggers: list[str] = Field(default_factory=list)   # смысловые основы запроса (корни слов)
    text: str = ""              # формулировка факта на языке отрасли
    columns: list[str] = Field(default_factory=list)
    rows: list[list] = Field(default_factory=list)
    values: dict[str, float] = Field(default_factory=dict)  # для вычислений кодом


class Segment(BaseModel):
    id: str
    name: str
    share: float                # доля базы, %
    rate: float                 # целевой показатель в сегменте, %
    known_before: bool = True   # признак известен до целевого события (запрет сегментации по будущему)


class FunnelStep(BaseModel):
    id: str
    name: str
    base: int                   # базовый период, абсолют
    current: int                # текущий период, абсолют


class Mechanism(BaseModel):
    """Скрытая причина. Никогда не уходит в публичный API до завершения."""
    summary: str
    since: str = ""
    affected: list[str] = Field(default_factory=list)
    confirming_facts: list[str] = Field(default_factory=list)
    refuting_facts: list[str] = Field(default_factory=list)
    leak_terms: list[str] = Field(default_factory=list)  # основы слов, которые выдают причину в легенде
    signal_terms: list[str] = Field(default_factory=list)  # как звучит понимание механизма (для K4.interpretation)


class Alternative(BaseModel):
    id: str
    claim: str
    distinguish_by: list[str] = Field(default_factory=list)  # факты, которые отличают версию
    triggers: list[str] = Field(default_factory=list)        # как кандидат формулирует эту версию
    verdict: str = ""


class Simulation(BaseModel):
    """Детерминированные последствия инициативы. Хранится с параметрами для воспроизводимости."""
    metric_delta_pp: float
    guardrails: dict[str, str] = Field(default_factory=dict)
    caveats: list[str] = Field(default_factory=list)
    params: dict[str, float | str] = Field(default_factory=dict)
    breaches_guardrail: bool = False   # защитная метрика кейса нарушена


class Initiative(BaseModel):
    id: str
    name: str
    triggers: list[str]
    mechanism_fit: str = ""
    cost: str = ""
    simulation: Simulation


class Event(BaseModel):
    id: str
    after_turn: int = 6
    text: str


class Criterion(BaseModel):
    id: str                      # K1..K15 или подкритерий K4.data_quality
    weight: float                # доля, сумма по кейсу = 1
    expected: list[str] = Field(default_factory=list)  # ожидаемые доказательства, человеку понятные
    critical: list[str] = Field(default_factory=list)  # критические ошибки
    levels: dict[str, str] = Field(default_factory=dict)  # "0".."4" → наблюдаемый признак


class Rubric(BaseModel):
    version: str = RUBRIC_VERSION
    grade: Literal["junior", "middle", "senior"] = "middle"
    criteria: list[Criterion]

    @model_validator(mode="after")
    def weights_sum_to_one(self):
        total = round(sum(c.weight for c in self.criteria), 6)
        if abs(total - 1) > 1e-6:
            raise ValueError(f"Сумма весов рубрики {total}, ожидается 1")
        ids = [c.id for c in self.criteria]
        parents = {i.split(".")[0] for i in ids if "." in i}
        if parents & set(ids):
            raise ValueError("Нельзя учитывать вес навыка и его частей одновременно")
        return self


class Respondent(BaseModel):
    """Профиль пользователя продукта для интервью (I04)."""
    id: str
    name: str
    profile: str
    motivation: str
    behavior: str
    context: str
    constraints: str
    refusal_reason: str
    answers: dict[str, str] = Field(default_factory=dict)  # тема → ответ от первого лица
    topics: dict[str, list[str]] = Field(default_factory=dict)  # тема → основы слов вопроса


class Brief(BaseModel):
    narrative: str               # цельная легенда (C04a), только публичные факты
    question: str = ""           # финальный открытый вопрос легенды (для проверки)


class Goal(BaseModel):
    metric: str
    unit: str = "%"
    current: float
    target: float
    horizon: str
    guardrail: str = ""


class CaseWorld(BaseModel):
    schema_version: str = SCHEMA_VERSION
    id: str
    version: int = 1
    title: str
    source: Source
    company: str = ""
    industry: str
    geography: str = "Россия"
    product: str
    stage: str = ""
    audience: str
    audience_job: str = ""
    business_model: str = ""
    role: str
    problem: str
    goal: Goal
    constraints: list[str] = Field(default_factory=list)
    resources: list[str] = Field(default_factory=list)
    prior_actions: list[str] = Field(default_factory=list)
    horizon: str = ""
    direction: str               # одно из шести направлений
    types: list[str] = Field(default_factory=list)  # типы задач каталога
    skills: list[str] = Field(default_factory=list)
    minutes: int = 25
    grades: list[str] = Field(default_factory=lambda: ["junior", "middle", "senior"])
    lexicon: dict[str, str] = Field(default_factory=dict)  # «пользователь» → «ученик»
    brief: Brief
    facts: list[Fact]
    segments: list[Segment] = Field(default_factory=list)
    segment_fact: str = ""
    segment_columns: dict[str, int] = Field(default_factory=dict)  # индексы колонок share/rate/count/paid в таблице сегментов
    funnel: list[FunnelStep] = Field(default_factory=list)
    mechanism: Mechanism
    alternatives: list[Alternative] = Field(default_factory=list)
    initiatives: list[Initiative] = Field(default_factory=list)
    events: list[Event] = Field(default_factory=list)
    respondents: list[Respondent] = Field(default_factory=list)
    unknown: list[str] = Field(default_factory=list)  # темы, по которым данных нет
    alternatives_note: str = ""
    rubric: Rubric
    completion: dict[str, int] = Field(default_factory=lambda: {"min_turns": 4, "max_turns": 30})
    strong_approach: str = ""    # один возможный сильный подход, показывается в разборе
    # Отраслевые основы слов для правил оценки: признаки сегмента до события, защитные метрики,
    # ограничения, риски, чтение разреза. Пусто — используются общие слова.
    scoring: dict[str, list[str]] = Field(default_factory=dict)

    def fact(self, fact_id: str) -> Optional[Fact]:
        return next((f for f in self.facts if f.id == fact_id), None)

    def public(self) -> dict:
        """Публичная часть: условие и открытые факты. Без скрытых ответов."""
        return {
            "id": self.id, "version": self.version, "title": self.title,
            "source": self.source.model_dump() | {"label": SOURCE_LABELS[self.source.kind]},
            "company": self.company, "industry": self.industry, "product": self.product,
            "direction": self.direction, "types": self.types, "skills": self.skills,
            "minutes": self.minutes, "grades": self.grades, "role": self.role,
            "brief": {"narrative": self.brief.narrative},
            "goal": self.goal.model_dump(),
            "openFacts": [public_fact(f) for f in self.facts if f.reveal == "open"],
            "hasRespondents": bool(self.respondents),
        }


def public_fact(fact: Fact) -> dict:
    data = {"id": fact.id, "title": fact.title, "kind": fact.kind, "source": fact.source,
            "period": fact.period, "unit": fact.unit, "base": fact.base, "text": fact.text}
    if fact.columns:
        data |= {"columns": fact.columns, "rows": fact.rows}
    return data
