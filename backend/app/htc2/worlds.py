"""Каталог проверенных кейсов. Кейс, не прошедший проверку, не попадает в каталог."""

from __future__ import annotations

import json
import logging
from functools import lru_cache
from pathlib import Path

from .schema import CaseWorld
from .validate import world_problems

logger = logging.getLogger(__name__)
WORLDS_DIR = Path(__file__).with_name("worlds")


@lru_cache(maxsize=1)
def load_worlds() -> dict[str, CaseWorld]:
    worlds: dict[str, CaseWorld] = {}
    for path in sorted(WORLDS_DIR.glob("*.json")):
        world = CaseWorld.model_validate(json.loads(path.read_text(encoding="utf-8")))
        problems = world_problems(world)
        if problems:
            logger.error("Кейс %s не прошёл проверку: %s", world.id, "; ".join(problems))
            continue
        worlds[world.id] = world
    return worlds


def get_world(case_id: str, version: int | None = None) -> CaseWorld | None:
    world = load_worlds().get(case_id)
    if world is None and case_id.startswith("gen-"):
        from .. import db  # сгенерированные миры лежат в базе, одна неизменяемая версия
        raw = db.get_world_data(case_id)
        return CaseWorld.model_validate(json.loads(raw)) if raw else None
    if world and version is not None and world.version != version:
        # Попытка заморожена на своей версии: старые версии храним рядом как <id>@<version>.json
        path = WORLDS_DIR / "archive" / f"{case_id}@{version}.json"
        if path.exists():
            return CaseWorld.model_validate(json.loads(path.read_text(encoding="utf-8")))
    return world
