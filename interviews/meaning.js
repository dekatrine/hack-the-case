// Смысл ответа (P0 3.2): гипотезы, допущения, запросы, факты, сравнения, пороги, сроки, защитные метрики,
// условия пересмотра и вопросы — по всему тексту, а не по первому предложению. Каждая единица хранит цитату.

const SENTENCES = /(?<=[.!?…])\s+(?=[А-ЯЁA-Z«"(\d])|\n+/u;

const HYPOTHESIS_MARK = /(верси|гипотез|скорее всего|думаю|предполага|подозреваю|возможно|вероятно|может быть|причина|из-за)/i;
const PRIORITY = /^(начну|сначала|в первую очередь|первым|приоритет)/i;
const CAUSAL_VERB = /(опустил|поднял|сломал|упал[иао]?|снизил|вырос|выросл|теря|перестал|исчез|сместил|закончил|ухудшил|не доход|не наход|сломан)/i;
const SPLIT_ALTERNATIVES = /\s*(?:[,;]\s*|\s)(?:втор(?:ая|ой) верси[яи]|друг(?:ая|ой) верси[яи]|альтернатив[аы]|или же|либо|во-вторых|2\))\s*(?:[—:–-]\s*)?/i;
const ASSUMPTION = /(допуска|допущени|предполож(у|им)|если считать|возьм[уё]м|приму|исходим из)/i;
const REQUEST = /(покаж|дайте|нужн[аоы]? (данные|таблиц|разбивк|выгрузк)|запрош|какие данные|есть ли|можно (получить|посмотреть))/i;
const COMPARISON = /(сравн|сопостав|против|vs|относительно|по сравнению|тест с контролем|с контролем)/i;
const THRESHOLD = /((?:не меньше|не больше|минимум|максимум|хотя бы|не ниже|не выше|порог|цель[^.\d]{0,20}|при (?:росте|падении|снижении)[^.\d]{0,40}|±|целиком внутри)\s*[^.\d]{0,40}?)?([+−–-]?\d+(?:[.,]\d+)?)\s*(п\.?\s?п\.?|%|процент\p{L}*)/giu;
const DEADLINE = /(за \d+\s*(дн|недел|час|месяц)\p{L}*|через \d+\s*(дн|недел|час)\p{L}*|\d+\s*(дн|недел)\p{L}*|до (конца|понедельника|пятницы|релиза)\p{L}*|за (неделю|день|сутки|месяц)|сегодня|завтра)/iu;
const GUARDRAIL = /(защитн|не (должн\p{L}*|долж\p{L}*) (упасть|вырасти|ухудш)|не ухудш|при росте ошибок|откатыва|откачу|откат|ошибк\p{L}* оплат|отмен\p{L}* заказ|жалоб)/iu;
const REVISION = /(если|при условии|когда)\s+(.{4,160}?)[,—–-]\s*((?:то\s+)?(?:отвергну|откажусь|пересмотр\p{L}*|переключ\p{L}*|откач\p{L}*|откатыва\p{L}*|верн\p{L}*|изменю|сменю|признаю|остановлю|отклоню|проверю)[^.]*)/iu;
const DECISION = /(предлагаю|рекомендую|решение|выбираю|делаем|откатываю|откатим|раскатываем|оставляю|запускаем|итог)/i;
const JARGON = /(north star|rice|ice|jtbd|cjm|ltv|cac|arppu|churn|retention|mde|p-value|data-driven|growth|юнит-экономик|когорт|воронк|дерев\p{L}* метрик)/giu;

const clean = text => text.trim().replace(/\s+/g, ' ');

export function sentences(text) {
  return text.split(SENTENCES).map(clean).filter(Boolean);
}

function splitHypotheses(sentence) {
  if (!SPLIT_ALTERNATIVES.test(sentence)) return [sentence];
  return sentence.split(SPLIT_ALTERNATIVES).map(part => clean(part.replace(/^(?:перв(?:ая|ой) верси[яи]|1\))\s*[—:–-]?\s*/i, ''))).filter(part => part.length > 6);
}

export function extract(text) {
  const result = { hypotheses: [], assumptions: [], requests: [], facts: [], comparisons: [], thresholds: [], deadlines: [], guardrails: [], revisions: [], questions: [], decisions: [] };
  for (const sentence of sentences(text)) {
    if (sentence.endsWith('?')) {
      result.questions.push({ quote: sentence });
      if (REQUEST.test(sentence)) result.requests.push({ quote: sentence });
      continue;
    }
    const revision = sentence.match(REVISION);
    if (revision) result.revisions.push({ condition: clean(revision[2]), action: clean(revision[3]), quote: sentence });
    if ((HYPOTHESIS_MARK.test(sentence) || CAUSAL_VERB.test(sentence)) && !revision && !REQUEST.test(sentence) && !PRIORITY.test(sentence)) {
      for (const part of splitHypotheses(sentence)) {
        if (CAUSAL_VERB.test(part) || HYPOTHESIS_MARK.test(part)) result.hypotheses.push({ quote: part });
      }
    }
    if (ASSUMPTION.test(sentence)) result.assumptions.push({ quote: sentence });
    if (REQUEST.test(sentence)) result.requests.push({ quote: sentence });
    if (COMPARISON.test(sentence)) result.comparisons.push({ quote: sentence });
    for (const match of sentence.matchAll(THRESHOLD)) {
      result.thresholds.push({ value: Number(match[2].replace(',', '.').replace(/[−–]/, '-')), unit: /^п/.test(match[3]) ? 'pp' : 'pct', quote: sentence, qualifier: clean(match[1] || '') });
    }
    if (DEADLINE.test(sentence)) result.deadlines.push({ quote: sentence, value: sentence.match(DEADLINE)[0] });
    if (GUARDRAIL.test(sentence)) result.guardrails.push({ quote: sentence });
    if (DECISION.test(sentence)) result.decisions.push({ quote: sentence });
  }
  result.jargon = [...new Set((text.match(JARGON) || []).map(term => term.toLowerCase()))];
  result.words = (text.match(/[\p{L}\p{N}]+/gu) || []).length;
  return result;
}

// Набор терминов без решения: длина не даёт баллов.
export function isJargonWithoutSubstance(meaning) {
  const substance = meaning.decisions.length + meaning.thresholds.length + meaning.revisions.length + meaning.requests.length + meaning.hypotheses.filter(h => CAUSAL_VERB.test(h.quote)).length;
  return meaning.jargon.length >= 3 && substance === 0;
}

// Что уже закрыто в разговоре — чтобы не требовать повторно.
export function covered(history) {
  const all = { hypotheses: [], revisions: [], thresholds: [], deadlines: [], guardrails: [], comparisons: [], requests: [], assumptions: [] };
  for (const entry of history || []) {
    const m = entry.meaning || extract(entry.answer || '');
    for (const key of Object.keys(all)) all[key].push(...(m[key] || []).map(item => ({ ...item, turn: entry.id })));
  }
  return all;
}

// Конкретный оставшийся пробел (или признание) вместо общего совета «добавь данные и проверку».
export function remainingGap(dimension, meaning, history = []) {
  const before = covered(history);
  const has = key => meaning[key].length > 0 || before[key].length > 0;
  if (dimension === 'metrics') {
    if (!has('thresholds')) return { gap: 'Какой порог будет означать успех?' };
    if (!has('deadlines')) return { gap: 'За какой срок поймёшь результат?' };
    if (!has('guardrails')) return { gap: 'Что не должно ухудшиться по пути?' };
    const t = meaning.thresholds[0] || before.thresholds[0];
    return { done: `Пороги конкретные: ${t.qualifier ? `${t.qualifier} ` : ''}${String(t.value).replace('.', ',')}${t.unit === 'pp' ? ' п.п.' : '%'}.`, probe: 'Откуда взят этот порог и хватит ли выборки за этот срок?' };
  }
  if (dimension === 'hypotheses') {
    if (!has('revisions')) return { gap: 'При каком результате ты откажешься от версии?' };
    const r = meaning.revisions[0] || before.revisions[0];
    return { done: `Условие пересмотра названо: «если ${r.condition}».`, probe: /0[,.]1\s*п/.test(r.condition) ? 'Почему эффект в 0,1 п.п. считаешь несущественным?' : '' };
  }
  if (dimension === 'data') {
    if (!has('requests') && !has('comparisons')) return { gap: 'Какие данные сравнишь и что в них должно быть видно?' };
    if (!has('comparisons')) return { gap: 'С чем сравнишь эти данные?' };
    return { done: 'Данные и проверка названы.' };
  }
  if (dimension === 'structure') {
    if (meaning.hypotheses.length >= 2) return { done: `Две версии: «${meaning.hypotheses[0].quote}» и «${meaning.hypotheses[1].quote}».` };
    return { gap: 'Какая вторая версия могла дать тот же результат?' };
  }
  if (dimension === 'risks') {
    if (!has('guardrails') && !has('revisions')) return { gap: 'Что сделаешь, если риск сработает?' };
    return { done: 'Риск и действие на этот случай названы.' };
  }
  return {};
}
