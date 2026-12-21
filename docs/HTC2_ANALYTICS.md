# Hack the Case 2.0 · аналитика

События отправляются через существующую Яндекс.Метрику (`api/analytics.js`) обёрткой `v2/track2.js`:
только после согласия (`htc_consent_v1`) и только по белому списку полей. Тексты ответов, файлы, имена и
почта в события не попадают — это проверяет тест `v2/Practice2.test.jsx`.

## Поля каждого события

`attemptId`, `caseId`, `mode`, `grade`, `rubricVersion`, `turn` (номер хода), плюс поле этапа: `factId`, `criterion`,
`total`, `coverage`, `reason`, `rating`, `skill`, `score`, `phase`, `elapsedMs`.

## Соответствие старых и новых событий

| Было (1.x) | Стало (2.0) | Как избегаем двойного счёта |
|---|---|---|
| `case_started` (письменный кейс) | `case_started` с `mode` | Различаем по `mode`: у 1.x поля нет |
| `interview_started` | `interview_started` только для `mode=interview` | В остальных режимах не шлём |
| `evaluate_received` | `evaluation_completed` | 2.0 не шлёт старое событие |
| `coach_used` | `interview_hint_used` | Разные экраны |
| `learn_used` | `theory_opened` | `theory_opened` шлём только из разбора и профиля 2.0 |

## Определения

- **Начало попытки** — `case_started` (сервер создал попытку). **Завершение** — `case_completed` после успешной оценки.
- **Брошенная попытка** — `case_abandoned` при закрытии вкладки с активной попыткой. В отчёте брошенной считаем попытку без `case_completed` через 24 часа после последнего хода.
- **Уникальность** — пользователь = случайный `X-Client-Id` браузера; попытка = `attemptId`. Повторный запрос с тем же `clientTurnId` не создаёт хода и события.
- **Знаменатели** — воронка считается по попыткам: `case_started` → первый `interview_answer_submitted` → `case_completed` → `evaluation_feedback_viewed` → `retry_submitted` → `retry_improved`.

## Продуктовые метрики

- **Главная**: пользователи, у которых за неделю две и более `case_completed` с `evaluation_feedback_viewed` для каждой.
- Время до первого разбора: от первого `case_started` пользователя до первого `evaluation_completed`.
- Отток по этапам: доля попыток, дошедших до каждого шага воронки выше.
- Запросы данных: `case_data_requested` и `case_data_revealed` на попытку.
- Работа над ошибками: доля разборов с `retry_submitted`, доля `retry_improved` среди них.
- Полезность разбора: среднее `evaluation_rating_submitted.rating` и доля оценок 4–5.
- Возвраты D1/D7/D30: повторный `case_started` через 1, 7, 30 дней после первого.
- Динамика навыков: из `/api/v2/profile` (сервер), не из событий: там баллы по сопоставимым наблюдениям.

## Полный список событий 2.0

case_catalog_opened, case_selected, case_started, case_brief_opened, case_data_requested, case_data_revealed,
case_hypothesis_submitted, case_solution_submitted, case_completed, case_abandoned, interview_started,
interview_question_received, interview_answer_submitted, interview_followup_received, interview_hint_used,
interview_completed, evaluation_started, evaluation_completed, evaluation_failed, evaluation_feedback_viewed,
evaluation_criterion_opened, evaluation_rating_submitted, retry_started, retry_submitted, retry_improved,
theory_recommended, theory_opened, next_practice_started.
