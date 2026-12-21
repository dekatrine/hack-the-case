// Детерминированная проверка чисел в ответах (P0 3.1).
// Каждое число связывается с группой, периодом, единицей и видом величины и сверяется с данными сида.
// Если привязка неочевидна, число не засчитывается против кандидата.

const LATIN = { А: 'A', В: 'B', С: 'C', Е: 'E', а: 'A', в: 'B', с: 'C', е: 'E' };
const PREDICATE = /^(просел|упал|снизил|вырос|выросл|объясня|да[её]т|име[её]т|занима|составля|теря|сократил|остал|не измен|стабильн|—|-|:|,)/i;
const PREPOSITION = /(?:^|[\s(«"])(у|для|в|во|по|из|на|о|об|между|против|и|или|группы|группе|группу|группой|сегмент\w*)\s+$/i;

export const round = (value, digits = 4) => Math.round(value * 10 ** digits) / 10 ** digits;
export const fmt = (value, digits = 2) => Number(value).toLocaleString('ru-RU', { maximumFractionDigits: digits }).replace('-', '−');

// Взвешенные значения, вклад групп, относительное падение — точные числа, округление только при выводе.
export function analyzeShift({ shares, base, rates }) {
  const before = base.reduce((sum, rate, i) => sum + rate * shares[i] / 100, 0);
  const after = rates.reduce((sum, rate, i) => sum + rate * shares[i] / 100, 0);
  const groups = shares.map((share, i) => {
    const change = rates[i] - base[i];
    return { share, before: base[i], after: rates[i], change, relative: base[i] ? change / base[i] * 100 : 0, contribution: share / 100 * change };
  });
  return { before, after, change: after - before, relativeDrop: before ? (before - after) / before * 100 : 0, groups };
}

// Какая доля потери вернулась после исправления.
export function recovered(before, after, fixed) {
  return before === after ? 0 : (fixed - after) / (before - after) * 100;
}

export function letterOf(name) {
  const match = String(name).trim().match(/([A-Za-zА-Яа-я])$/u);
  return match ? (LATIN[match[1]] || match[1].toUpperCase()) : null;
}

// Позиции упоминаний групп: «Группа C», «группе С», «у A», «C объясняет», «(B)». Не путаем с предлогами «С учётом», «В выдаче» и A/B-тестом.
export function groupMentions(text, groups) {
  const letters = groups.map(letterOf);
  const found = [];
  const pattern = /(^|[^\p{L}/])([A-CА-Сa-cа-с])(?=$|[^\p{L}/])/gu;
  for (const match of text.matchAll(pattern)) {
    const raw = match[2];
    const index = match.index + match[1].length;
    const letter = LATIN[raw] || raw.toUpperCase();
    const groupIndex = letters.indexOf(letter);
    if (groupIndex < 0) continue;
    const before = text.slice(Math.max(0, index - 20), index);
    const after = text.slice(index + 1, index + 30);
    if (/[\p{L}]\s*\/\s*$/u.test(before) || /^\s*\/\s*\p{L}/u.test(after) || /^-?тест/i.test(after)) continue; // A/B-тест
    const cyrillic = raw in LATIN;
    const lower = raw === raw.toLowerCase();
    const afterGroupWord = /групп\p{L}*\s*$|сегмент\p{L}*\s*$/iu.test(before);
    const nextWord = after.match(/^\s*(\S*)/u)?.[1] || '';
    const atBoundary = !nextWord || /^[\d−–\-:,.;)»"]/.test(nextWord);
    if (lower && !afterGroupWord) continue; // «в», «с», «а» строчные — предлоги и союзы
    if (lower && cyrillic && !(atBoundary || PREDICATE.test(nextWord))) continue; // «группу с наибольшим»
    if (cyrillic && !lower && !afterGroupWord && !(atBoundary || PREPOSITION.test(before) || PREDICATE.test(nextWord))) continue;
    found.push({ index, groupIndex, letter });
  }
  for (const [groupIndex, name] of groups.entries()) {
    if (letterOf(name) && /\s[A-Za-zА-Яа-я]$/u.test(name)) continue; // уже ищем по букве
    const stem = name.toLowerCase().slice(0, Math.max(4, name.length - 2));
    let at = text.toLowerCase().indexOf(stem);
    while (at >= 0) {
      found.push({ index: at, groupIndex, letter: null });
      at = text.toLowerCase().indexOf(stem, at + stem.length);
    }
  }
  return found.sort((a, b) => a.index - b.index);
}

const NUMBER = /(минус\s*|[−–-]\s?)?(\d+(?:[.,]\d+)?)\s*(п\.\s?п\.?|пп\.?(?![\p{L}])|процентн\p{L}*\s+пункт\p{L}*|%|процент\p{L}*)?/giu;

const KINDS = [
  ['contribution', /вклад/giu],
  ['share', /дол[яиейю]|вес(?:ом|а)?(?![\p{L}])|составля|занима/giu],
  ['change', /просел|упал|снизил|вырос|выросл|измени|сократил|потер|минус|(?:^|\s)на\s*$/giu],
  ['rate', /конверс|было|стало|(?:^|\s)до(?=\s)|после|(?:^|\s)с\s*$/giu],
];

// Вид величины — по ближайшему к числу ключевому слову слева.
function kindOf(context, unit) {
  let best = null;
  for (const [kind, pattern] of KINDS) {
    for (const match of context.matchAll(pattern)) {
      const end = match.index + match[0].length;
      if (!best || end > best.end || (end === best.end && kind === 'change')) best = { kind, end };
    }
  }
  return best ? best.kind : unit === 'pp' ? 'change' : 'unknown';
}

// Утверждения с числами: группа (или общий показатель), вид величины, единица, знак, цитата.
export function extractClaims(text, groups) {
  const claims = [];
  const sentences = text.split(/(?<=[.!?…])\s+(?=[^\d])|\n+/u);
  let offset = 0;
  for (const sentence of sentences) {
    const start = text.indexOf(sentence, offset);
    offset = start + sentence.length;
    const mentions = groupMentions(sentence, groups);
    for (const match of sentence.matchAll(NUMBER)) {
      const value = Number(match[2].replace(',', '.'));
      const unitRaw = (match[3] || '').toLowerCase();
      const unit = !unitRaw ? 'none' : /^п|^процентн/.test(unitRaw) ? 'pp' : 'pct';
      if (unit === 'none' && !/вклад/i.test(sentence)) continue; // голые числа (дни, штуки) не проверяем
      const negative = Boolean(match[1]);
      const at = match.index;
      const owner = [...mentions].reverse().find(m => m.index < at);
      const context = sentence.slice(Math.max(0, at - 40), at);
      claims.push({
        group: owner ? owner.groupIndex : null, value: negative ? -value : value, unit, kind: kindOf(context, unit),
        quote: sentence.trim(), raw: match[0].trim(),
      });
    }
  }
  return claims;
}

const near = (a, b, tolerance) => Math.abs(a - b) <= tolerance;

// Сверка утверждений с данными. Ошибка — только при явной привязке и явном расхождении.
export function checkClaims(text, groups, numbers) {
  const analysis = analyzeShift(numbers);
  const issues = [];
  const verified = [];
  for (const claim of extractClaims(text, groups)) {
    const { group, kind, unit } = claim;
    const value = Math.abs(claim.value);
    if (group === null) {
      if (kind === 'contribution' || kind === 'change') {
        const totalChange = Math.abs(analysis.change);
        if (unit === 'pp' && near(value, totalChange, 0.02)) verified.push({ ...claim, what: 'общее изменение' });
      }
      continue;
    }
    const g = analysis.groups[group];
    const name = groups[group];
    if (kind === 'share' && unit === 'pct') {
      if (near(value, g.share, 0.5)) verified.push({ ...claim, what: 'доля' });
      else if ([g.before, g.after].some(rate => near(value, rate, 0.05))) verified.push({ ...claim, what: 'конверсия' });
      else issues.push({ ...claim, expected: g.share, message: `У группы «${name}» доля ${fmt(g.share)}%, а не ${fmt(value)}%.` });
    } else if (kind === 'contribution') {
      if (near(value, Math.abs(g.contribution), 0.02)) verified.push({ ...claim, what: 'вклад' });
      else issues.push({ ...claim, expected: g.contribution, message: `Вклад группы «${name}»: ${fmt(g.share / 100, 2)} × (${fmt(g.after)} − ${fmt(g.before)}) = ${fmt(g.contribution, 2)} п.п., а не ${fmt(claim.value, 2)} п.п.` });
    } else if (kind === 'change') {
      const abs = Math.abs(g.change);
      const rel = Math.abs(g.relative);
      if (unit === 'pp' && near(value, abs, 0.05)) verified.push({ ...claim, what: 'изменение' });
      else if (unit === 'pct' && near(value, rel, 1)) verified.push({ ...claim, what: 'относительное изменение' });
      else if (unit === 'pct' && near(value, abs, 0.05) && abs > 0.05) {
        issues.push({ ...claim, expected: rel, unitMismatch: true, message: `У группы «${name}» конверсия изменилась на ${fmt(abs)} п.п. — это процентные пункты. Относительно исходных ${fmt(g.before)}% это около ${fmt(rel, 1)}%.` });
      } else if (unit === 'pp' && near(value, rel, 1) && rel > 2) {
        issues.push({ ...claim, expected: abs, unitMismatch: true, message: `У группы «${name}» относительное изменение около ${fmt(rel, 1)}%, в процентных пунктах — ${fmt(abs)} п.п.` });
      } else if (abs < 0.05 && value > 0.2) {
        issues.push({ ...claim, expected: 0, message: `У группы «${name}» конверсия не изменилась: ${fmt(g.before)}% → ${fmt(g.after)}%.` });
      } else if (abs > 0.05) {
        issues.push({ ...claim, expected: abs, message: `У группы «${name}» конверсия изменилась на ${fmt(abs)} п.п. (${fmt(g.before)}% → ${fmt(g.after)}%), а не на ${fmt(value)}.` });
      }
    } else if (kind === 'rate' && unit === 'pct') {
      if ([g.before, g.after].some(rate => near(value, rate, 0.05))) verified.push({ ...claim, what: 'конверсия' });
      else if (near(value, g.share, 0.5)) verified.push({ ...claim, what: 'доля' });
      else issues.push({ ...claim, expected: g.after, message: `У группы «${name}» конверсия ${fmt(g.before)}% до и ${fmt(g.after)}% после, а не ${fmt(value)}%.` });
    } else if (unit === 'pct' && ![g.share, g.before, g.after, analysis.before, analysis.after].some(item => near(value, item, 0.5))) {
      // Вид величины не ясен — не наказываем, но и не засчитываем
    } else {
      verified.push({ ...claim, what: 'значение группы' });
    }
  }
  return { analysis, issues, verified, ok: issues.length === 0 };
}

// Кнопка выбора и текст должны говорить об одной группе. Иначе — уточнить, а не наказывать.
export function choiceConflict(choice, text, groups) {
  if (!choice || !groups.every(group => /\s[A-ZА-Я]$/u.test(group))) return null;
  const chosen = groups.findIndex(group => group === choice || letterOf(group) === letterOf(choice));
  if (chosen < 0) return null;
  const named = [...new Set(groupMentions(text, groups).map(m => m.groupIndex))];
  if (named.length === 1 && named[0] !== chosen) {
    return `В выборе отмечена «${groups[chosen]}», а в тексте ты разбираешь «${groups[named[0]]}». Какую группу берёшь?`;
  }
  return null;
}
