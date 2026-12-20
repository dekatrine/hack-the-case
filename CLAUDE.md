# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

Case-interview trainer for product managers and analysts. The interviewer asks, the person requests data and defends decisions, and the debrief quotes their own answers. Two services:
- **Root-level React+Vite frontend** — the only frontend, deployed to Render from `main`
- **`backend/`** — Python FastAPI that calls YandexGPT

The old `frontend/` copy no longer exists. Do not recreate it.

## Commands

### Frontend (root directory)
```bash
npm install
npm run dev           # dev server at http://localhost:5173
npm run build         # builds to dist/
npm run test:unit     # run Vitest tests once
npm run test:unit:update  # update snapshots
```

### Backend
```bash
cd backend
source .venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000
```

### Environment variables
Copy `Secrets.example.toml` → `Secrets.toml` and fill in:
```toml
YANDEX_API_KEY = "..."
YANDEX_FOLDER_ID = "..."
YANDEX_MODEL = "yandexgpt-lite"   # without /latest — backend appends it
```

For a non-default backend URL during frontend dev:
```bash
VITE_API_BASE_URL=http://localhost:8000 npm run dev
```

## Architecture

### Frontend

`main.jsx` mounts `MvpApp.jsx` and nothing else (the rest of `main.jsx` is legacy screens, not rendered). `MvpApp.jsx` holds the app shell: a `screen` state, no router library; `lib/route.js` maps that state to the address bar (`/`, `/progress`, `/practice/{interviews,cases,history}`, `/interview/new` (setup), `/interview/<runId>`, `/new` (written case), `/case/<id>[/review]`, `/learn[/theory|/cards]`) so back/forward, reload and links work. Screens: `home` (default), `library` (Практика: собесы и кейсы), `progress`, `interviews`, `generate`, `solve`, `review`, `learning`, `cards`, `theory`. The header has three sections plus the «Новый собес» button (opens interview setup): Главная (home and progress), Практика (library; tabs Собесы / Кейсы / История), Учёба (tabs Путь / Теория / Карточки). Практика → Собесы is the only interview list (draft to resume, new interview, six ready scenarios, past interviews); `Interview.jsx` has no menu of its own and calls `onMenu` to return there. Ready scenarios start on the first question (no briefing); configured ones keep the briefing. Direction names come from the six directions in `product_interviews.json`; use `skeletonLabel(run)` to display a run's name (old saved runs keep old labels). The weakest interview skill links to a lesson and a book chapter (`learning/skillLinks.js`) from the debrief, from Home (next to the recommended interview) and from the top of Учёба → Путь; after 3 scored interviews all lessons are unlocked. On phones the three sections form a bottom bar.

Modules:
- `interviews/` — interview engine. `skeletons/*.json` define phases and turns (kinds ASK, DATA, CLARIFY, CHALLENGE, TWIST, DEMAND); `seeds.js` builds a random case per run (industry × hidden truth × twist × trap, with numbers, scenes, clues); `engine.js` runs a session; `interviewer.js` is the live layer over it (answers the candidate's questions from `seed.facts`/`seed.replies`, one-line reaction to each answer, neutral probe instead of the hint on a weak answer, names data slices the team does not have); `rubric.js` grades answers locally by 7 skills (checks are regexes, plus `numberCheck` against the seed's numbers); `compare.js` compares with the previous interview; `configured.js` builds an LLM-generated interview ("configured"), graded by `/api/evaluate`; between its turns `Interview.jsx` calls `/api/interviews/reply` (live interviewer: reaction, answers to the candidate's questions, data slices revealed on request, one probe per phase, skip of a question already covered; `liveReplyPayload`/`applyLiveReply` in `configured.js`, stale replies are dropped, the turn is never blocked); `Interview.jsx` is the UI (draft kept 24 h, drill on the weakest answer). `calibration.json` holds a strong answer for every turn of every skeleton.
- `home/` — home, progress, onboarding. `attempts.js` is the single read model over interviews and case attempts; `progress.js` computes the summary, weekly rhythm and which scenario to recommend for the weakest skill; `reminder.js` builds calendar (.ics) files (weekly, and one-off skill check); `review.js` keeps one 3-day skill re-check (`htc_skill_review_v1`) scheduled by the debrief when the weakest skill is under 2.5; Home shows «Пора повторить» when it is due; `backup.js` + `BackupCard.jsx` export/import progress as a JSON file (Progress screen); `Consent.jsx` shows a one-time data notice (`htc_consent_v1`).
- `cases/` — case library and the self-paced case flow (`CaseFlow.jsx`, `caseWriting.js`).
- `learning/` — lessons, theory, flashcards.
- `api/client.js` — fetch wrapper (sends `X-Client-Id`, a random per-browser id used for per-student rate limits; emits `htc:api-slow` after 5 s so the app shows a «server is waking up» notice) (base URL from `VITE_API_BASE_URL`); `api/sync.js` mirrors progress keys (cases, onboarding, skill review, saved theory, learning path) to the server under an anonymous token: `initSync()` in `main.jsx` pulls in the background, merges (cases by id and `updatedAt`, saved theory as a union, the rest server-wins) and fires `htc:synced` so `MvpApp` re-reads state; pushes every 30 s and on tab hide, pulling first. `home/DeviceTransfer.jsx` (Progress screen) moves an account to another device with a one-time 6-character code (10 min, no 0/O/1/I/L).

localStorage keys: `htc_mvp_cases_v1` (cases and their attempts), `htc_interview_runs_v1` (finished interviews only), `htc_interview_draft_v1` (unfinished interview, 24 h), `htc_interview_seen_v1` (repeat protection), `htc_onboarding_v1`, `htc_skill_review_v1`. Finished interviews are pushed to the server by `interviews/storage.js`; the other progress keys by `api/sync.js`.

Six ready-made interviews cover the six directions (`SKELETON_BY_DIRECTION` in `MvpApp.jsx`); `segmentation` reuses the discovery seed (groups, tables, truths) with its own turns. Adding an interview scenario: new `skeletons/<id>.json`, a branch in `seeds.js` (groups, numbers, clues, intro, scenes, replies, a flag like `strategy`), a strong answer for every turn in `calibration.json`, an entry in `home/progress.js` `recommendedSkeleton`. Rules enforced by `engine.test.js`: every turn must be gradable from text (checks, evidence, or plain options); scoping questions that need no numbers carry `scoping: true`; weak runs average at most 40, strong at least 80.

**Styling:** one dark theme (matches the interview screens): `design/theme-dark.css` is loaded last in `main.jsx` and overrides the tokens in `styles.css` and `design/clean-tokens.css`; add new colors there, not as hard-coded light values. Files: `styles.css`, `mvp.css`, plus per-module CSS (`interviews/interview.css`, `home/home.css`, `cases/case-library.css`). Vanilla CSS with custom properties. No Tailwind yet.

### Backend

`backend/app/` layout:
- `main.py` — FastAPI app, all endpoints
- `llm.py` — `call_yandex_gpt()` — single function wrapping YandexGPT with retry logic
- `prompts.py` — all system prompts as constants
- `data.py` — `CASE_STEPS`, `INDUSTRIES`, `DIFFICULTY_LEVELS`, `COURSE_MODULES`
- `ratelimit.py` — sliding-window limiter keyed by `X-Client-Id`, with a higher per-IP ceiling (client IP from `CF-Connecting-IP` or the last `X-Forwarded-For` entry, never the forgeable first one) and a global daily cap on model calls (`LLM_DAILY_LIMIT`, default 3000, 503 when spent); `live_interviewer.py` — the live interviewer prompt, JSON parsing and a fallback that still answers a direct question without the model; `case_check.py` — structural check for generated cases (structure + model coherence check, one retry)
- `db.py` — storage: SQLite by default (`DB_PATH`), Postgres when `DATABASE_URL` is set (same SQL through a thin adapter); tests in `test_db.py` run on both (`TEST_DATABASE_URL` enables Postgres)
- `schemas.py` — Pydantic request/response models
- `config.py` — `Settings` reads env vars, falls back to `Secrets.toml` / `secrets.toml`

**Key business logic in `main.py`:**
- `POST /api/cases/generate` — generates case text, then for the `product` track calls `generate_phases_for_case()` (5–7 AI phases with sub-questions) or falls back to `pick_steps_for_case()` (picks from static `CASE_STEPS`)
- `POST /api/coach` — stateless per-step coaching chat
- `POST /api/evaluate` — scores the full case solution
- `GET /api/config` — returns static config (steps, industries, tracks) consumed once at app load

### Deployment

`render.yaml` defines two Render services:
- `hack-the-case-api` — Python web service, `rootDir: backend`
- `hack-the-case-web` — static site, builds from root with `npm ci && npm run build`, publishes `dist/`, rewrites all routes to `index.html`

## Planned Redesign

`DESIGN.md` documents a full redesign: Tailwind CSS v4 + shadcn/ui replacing the vanilla CSS, new color tokens, new component inventory (`<StepIndicator>`, `<ScoreBadge>`, `<CaseCard>`, `<FlashCard>`, `<HintBox>`), and mobile-first responsive layouts for all pages. The migration is phased: infrastructure → atomic components → pages → polish.
