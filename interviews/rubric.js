import skills from '../backend/app/practice_skills.json';
import { checkClaims, choiceConflict, letterOf } from './numbers.js';
import { causalCheck } from './causality.js';
import { extract, isJargonWithoutSubstance } from './meaning.js';

export const RUBRIC_VERSION = 1;
const dimensions = {
  structure: ['Структура', 'segments', 'Разложи ответ на части и обозначь, что проверишь первой.'],
  data: ['Данные', 'evidence', 'Возьми один открытый срез и объясни, как сравнение меняет вывод.'],
  hypotheses: ['Гипотезы', 'validation', 'Назови результат проверки, при котором откажешься от гипотезы.'],
  choice: ['Выбор и приоритет', 'tradeoffs', 'Сравни два варианта по одному критерию и назови цену выбора.'],
  metrics: ['Метрики', 'metrics', 'Укажи период, порог успеха и сигнал остановки.'],
  risks: ['Риски', 'assumptions', 'Назови конкретный риск и действие, если он проявится.'],
  communication: ['Коммуникация', 'affected_users', 'Начни с решения и объясни, кого затронет следующий шаг.'],
};

const fractions = [
  [/две трет[иь]|2\s*\/\s*3/i, 200 / 3],
  [/три четверт|3\s*\/\s*4/i, 75],
  [/половин|1\s*\/\s*2/i, 50],
  [/девять десятых|9\s*\/\s*10/i, 90],
];

function recoveryCheck(answer, expected) {
  const values = [...answer.matchAll(/(-?\d+(?:[.,]\d+)?)\s*(?:%|процент(?:ов|а)?)/gi)]
    .map(match => Number(match[1].replace(',', '.')));
  const claimed = fractions.find(([pattern]) => pattern.test(answer))?.[1] ?? values.at(-1);
  if (claimed === undefined) return { missing: true };
  if (Math.abs(claimed - expected) <= 2) return {};
  return { error: `Указано ${Number(claimed.toFixed(1))}%, по таблице восстановлено ≈${expected}% просадки.` };
}

const stem = name => {
  const lower = name.toLowerCase();
  return lower.length > 6 ? lower.slice(0, -2) : lower;
};

// Группы-буквы (A/B/C) с конверсией до и после проверяются точной функцией; остальные — по допуску.
const lettered = seed => seed.groups.every(group => letterOf(group) && /\s[A-ZА-Я]$/u.test(group)) && Array.isArray(seed.numbers?.base);

// Сверяет числа рядом с названием группы с числами сида. Ошибка — только при явной привязке и явном расхождении.
export function numberCheck(answer, seed) {
  if (lettered(seed)) {
    const check = checkClaims(answer, seed.groups, seed.numbers);
    return check.issues.length ? { error: check.issues[0].message, check } : { check };
  }
  const { shares, rates, base = [], before, current } = seed.numbers;
  const overall = [before, current, before + 6];
  for (let i = 0; i < seed.groups.length; i += 1) {
    const allowed = [shares[i], rates[i], base[i], ...overall].filter(Number.isFinite);
    const pattern = new RegExp(`${stem(seed.groups[i]).replace(/\s+/g, '\\s*')}[^.\n]{0,40}?(-?\\d+(?:[.,]\\d+)?)\\s*(?:%|процент)`, 'gi');
    for (const match of answer.matchAll(pattern)) {
      const value = Number(match[1].replace(',', '.'));
      if (!allowed.some(item => Math.abs(item - value) <= 2)) {
        return { error: `Для группы «${seed.groups[i]}» указано ${value}%. В таблице: доля ${shares[i]}%, показатель ${Number(rates[i].toFixed(1))}%.` };
      }
    }
  }
  return {};
}

export { choiceConflict };

const tokens = text => new Set((text.toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) || []).map(word => word.slice(0, 6)));

// Один и тот же текст, вставленный в разные ходы, не должен набирать баллы дважды.
export function repeatsEarlier(run, text, move = {}) {
  const now = tokens(text);
  if (now.size < 5) return false;
  // Интервьюер сам попросил уточнить ход: опора на прежний ответ здесь не повтор.
  const target = move.kind === 'CLARIFY' ? move.target : null;
  return (run.history || []).some(entry => {
    if (target && entry.id === target) return false;
    const before = tokens(entry.assessment?.quote || '');
    if (before.size < 5) return false;
    const common = [...now].filter(word => before.has(word)).length;
    return common / Math.min(now.size, before.size) >= 0.7;
  });
}

export function assessTurn(run, move, answer, choice, opened) {
  const text = answer.trim();
  const matches = (move.checks || []).filter(pattern => new RegExp(pattern, 'i').test(text)).length;
  const words = text.match(/[\p{L}\p{N}]+/gu) || [];
  let grade = 0;
  const unique = new Set(words.map(word => word.toLowerCase())).size;
  if (unique >= 5) {
    grade = matches >= 3 ? 3 : matches === 2 ? 2 : matches === 1 ? 1 : 0;
    if (grade === 3 && unique < 9) grade = 2;
  }
  const meaning = extract(text);
  // Метрика: нужен порог с единицей и срок. Голые числа и перечисление слов — не критерий успеха.
  if (move.dimension === 'metrics' && move.kind !== 'CLARIFY' && !move.scoping) {
    if (!meaning.thresholds.length) grade = Math.min(grade, 1);
    else if (!meaning.deadlines.length && !meaning.guardrails.length) grade = Math.min(grade, 2);
    else if (meaning.thresholds.length && meaning.deadlines.length && unique >= 9) grade = Math.max(grade, 2);
  }
  // Названное условие пересмотра — проверяемая гипотеза; две самостоятельные версии — структура.
  if (move.dimension === 'hypotheses' && meaning.revisions.length) grade = Math.max(grade, 2);
  if (move.dimension === 'structure' && meaning.hypotheses.length >= 2) grade = Math.max(grade, 2);
  // Термины без решения не дают баллов за длину.
  if (isJargonWithoutSubstance(meaning)) grade = Math.min(grade, 1);
  if (move.options && !move.justify) grade = choice === move.options[0] ? Math.max(2, grade) : Math.min(1, grade);
  if (move.evidence && opened.length > 0) grade = Math.max(grade, 2);
  if (move.kind === 'CHALLENGE' && !/если|потому|по данным|показа|сравн|провер/i.test(text)) grade = Math.min(1, grade);
  if (move.kind === 'DEMAND' && /^(Раскатить|Запустить полностью)$/.test(choice)) grade = Math.min(1, grade);
  const fact = move.fact === 'recovery' ? recoveryCheck(text, run.seed.recovery) : numberCheck(text, run.seed);
  if (fact.error) grade = Math.min(1, grade);
  if (fact.missing) grade = Math.min(1, grade);
  // Вывод о причине без проверки — не ошибка в числах, но и не доказательство (3.3)
  const causal = ['causal', 'decision', 'cause_defense'].includes(move.id) ? causalCheck(run, text) : null;
  if (causal) grade = Math.min(1, grade);
  const repeat = repeatsEarlier(run, text, move);
  if (repeat) grade = Math.min(1, grade);
  return { grade, error: fact.error, causal, meaning: { hypotheses: meaning.hypotheses.length, revisions: meaning.revisions.length, thresholds: meaning.thresholds.length }, check: fact.check ? { issues: fact.check.issues.map(i => i.message), verified: fact.check.verified.length } : undefined, repeat, quote: text || choice, dimension: move.dimension };
}

// Ошибка считается исправленной, если кандидат вернулся к этому ходу (уточнение, пересмотр) и ответил без расхождений.
export function unresolvedErrors(run) {
  return run.history.filter((entry, index) => entry.assessment.error && !run.history.slice(index + 1).some(later =>
    (later.targetId === entry.id || later.id === `${entry.id}_clarify` || later.revises === entry.id) && !later.assessment.error));
}

export function debrief(run) {
  const errors = unresolvedErrors(run);
  const defended = run.history.some(entry => entry.kind === 'CHALLENGE' && entry.assessment.grade >= 2);
  const results = Object.entries(dimensions).map(([id, [label, skill, advice]]) => {
    const entries = run.history.filter(entry => entry.assessment.dimension === id);
    const mean = entries.reduce((sum, entry) => sum + entry.assessment.grade, 0) / Math.max(1, entries.length);
    const byGrade = [...entries].sort((a, b) => a.assessment.grade - b.assessment.grade);
    // Слабая оценка показывает самый слабый ход, сильная — лучший.
    const evidence = mean >= 2.5 ? byGrade.at(-1) : byGrade[0];
    return {
      id, label, advice, practice: skills[skill].label, turnLabel: evidence?.label,
      grade: errors.length && ['data', 'communication'].includes(id) ? Math.min(mean, 1) : mean,
      quote: evidence?.assessment.quote, turnId: evidence?.id,
    };
  });
  const raw = Math.round(results.reduce((sum, result) => sum + result.grade, 0) / (results.length * 3) * 100);
  const quality = Math.min(raw, errors.length || !defended ? 95 : 100);
  const penalty = Object.keys(run.hints).length;
  const weakest = results.reduce((a, b) => a.grade <= b.grade ? a : b);
  return { quality, penalty, final: Math.max(0, quality - penalty), errors, results, recommendation: weakest.turnLabel ? `${weakest.advice} Слабее всего ход «${weakest.turnLabel.replace(/^Уточнение · /, '')}».` : weakest.advice };
}
