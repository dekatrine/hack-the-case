// C04a: условие — цельная легенда, а не набор полей «Продукт / Для кого / Задача».
// Поля остаются внутренними метаданными. Для старых записей без легенды собираем проверенный текстовый резерв.

const FIELD = /^\*\*(Продукт|Для кого|Особенность|Задача команды|Контекст:?)\*\*:?\s+([\s\S]+)/u;
const LABELS = /(^|\n)\s*\**\s*(продукт|для кого|задача команды|задача|особенность|аудитория|контекст)\s*\**\s*[:\n]/iu;

const upperFirst = text => text ? text[0].toUpperCase() + text.slice(1) : text;
const sentence = text => { const t = (text || '').trim(); return !t ? '' : /[.!?…]$/.test(t) ? upperFirst(t) : `${upperFirst(t)}.`; };

export function splitIntro(intro = '') {
  const fields = {};
  const rest = [];
  for (const paragraph of intro.split(/\n\s*\n/u)) {
    const match = paragraph.trim().match(FIELD);
    if (match) fields[match[1].replace(':', '')] = match[2].trim();
    else if (paragraph.trim()) rest.push(paragraph.trim().replace(/\*\*/g, ''));
  }
  return { fields, rest };
}

export function legacyNarrative(intro = '') {
  const { fields, rest } = splitIntro(intro);
  const first = [fields['Продукт'] && `Ты продакт-менеджер. ${sentence(fields['Продукт'])}`, fields['Для кого'] && `Пользуются им ${(fields['Для кого'] || '').trim().replace(/^[А-ЯЁ]/u, c => c.toLowerCase()).replace(/[.!]$/u, '')}.`]
    .filter(Boolean).join(' ') || (rest.length ? '' : 'Ты продакт-менеджер.');
  const second = [...rest, sentence(fields['Особенность']), sentence(fields['Задача команды'] || fields['Контекст'])].filter(Boolean).join(' ');
  const paragraphs = [first, second].filter(Boolean);
  const text = paragraphs.join('\n\n');
  return `${upperFirst(text.trim())}\n\nС чего начнёшь и как поймёшь, что делать?`;
}

export function narrativeProblems(text = '') {
  const problems = [];
  const value = text.trim();
  if (!value) return ['пусто'];
  if (value[0] !== value[0].toUpperCase()) problems.push('строчная буква');
  if (LABELS.test(value) || /\*\*/.test(value)) problems.push('шаблонные поля');
  if (!value.endsWith('?')) problems.push('нет открытого вопроса');
  if (!/(^|\s)(ты|тебе|твой|твоя|твои)(\s|[.,!?])/iu.test(value)) problems.push('нет обращения на «ты»');
  return problems;
}

export function narrativeFor(seed = {}) {
  if (seed.narrative && !narrativeProblems(seed.narrative).length) return seed.narrative;
  return legacyNarrative(seed.intro || '');
}
