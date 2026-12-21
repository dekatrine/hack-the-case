import { extract, remainingGap } from './meaning.js';
// Живое поведение интервьюера поверх сценария: отвечает на вопросы кандидата фактами кейса,
// коротко реагирует на ответ, переспрашивает без подсказки и честно говорит, каких данных нет.

const scopeReply = { strategy: 'scope', market: 'scope', diagnosis: 'scope', discovery: 'repeat', segmentation: 'repeat', experiments: 'test' };

const topics = [
  ['revenue', /выручк|оборот|сколько (компания )?зарабатыва|объ[её]м продаж|gmv/i],
  ['check', /средн[а-яё]* (чек|платёж|платеж|заказ|покупк)|(^|[^а-яё])чек([^а-яё]|$)|aov/i],
  ['customers', /сколько\s+(у нас\s+)?(клиент|пользовател|покупател)|аудитори|\bmau\b|\bdau\b|активн[а-яё]* (клиент|пользовател)|база клиентов/i],
  ['frequency', /частот|как часто|сколько раз/i],
  ['margin', /маржа|маржи|маржу|маржинальн/i],
  ['segments', /сегмент|групп[а-яё]* (клиент|пользовател|покупател)|какие (у нас )?клиенты|кто (наши )?клиенты/i],
  ['competitors', /конкурент/i],
  ['team', /сколько (людей|разработчик|человек)|размер команды|ресурс[а-яё]* команд/i],
  ['server', /сервер|журнал|бэкенд|backend|платеж|платёж|реальн[а-яё]* заказ/i],
  ['scope', /как счита|определени|что так[оа][яе] (визит|заказ|конверс)|знаменател|числител|сравним|сопоставим|полн[а-яё]* недел|срок|горизонт|период|бюджет|сколько денег|сколько можно потратить|операционн|чист[а-яё]* прибыл|ebitda|какую прибыль|регион|стран|когда (началось|начал|упал)|с какого (момента|шага|дня)|(^|[^а-яё])дат[аыу]|что считаем|кого (учитыва|считаем)|успешн[а-яё]* действи/i],
  ['goal', /цел(ь|и)([^а-яё]|$)|какого результата|какой результат|на сколько (вырасти|хотим|нужно)|насколько (вырасти|хотим|нужно)|\bkpi\b|метрик[а-яё]* успеха|главн[а-яё]* метрик|что считается/i],
  ['test', /сколько (шёл|шел|длил)|длительн|как дели|сплит|размер групп|кого включили|кто (попал|участвовал)/i],
];

function factAnswer(run, topic) {
  const { seed, skeleton } = run;
  const facts = seed.facts || {};
  switch (topic) {
    case 'revenue': return facts.revenue && `Выручка — около ${facts.revenue}.`;
    case 'check': return facts.check && `Средний чек — ${facts.check}.`;
    case 'customers':
    case 'frequency': return facts.customers && `Активных клиентов около ${facts.customers}, в среднем ${facts.frequency} покупок в год на клиента.`;
    case 'margin': return facts.margin ? `По отчёту маржа ${facts.margin}. Разбивку по группам можно запросить отдельно.` : null;
    case 'segments': return /\s[A-ZА-Я]$/u.test(seed.groups[0])
      ? `Визиты разделены на группы эксперимента ${seed.groups.map(group => group.split(' ').at(-1)).join(', ')}. Таблицу по ним можно запросить.`
      : `Клиентов делим на группы: ${seed.groups.map(group => group.toLowerCase()).join(', ')}. Цифры по ним можно запросить.`;
    case 'competitors': return seed.replies.competitors && skeleton.id === 'discovery' ? seed.replies.competitors : 'Есть два-три крупных конкурента. Подробного сравнения у команды нет.';
    case 'team': return 'Ограничения по команде обсудим чуть позже.';
    case 'server': return seed.clues?.some(clue => clue.id === 'independent') ? 'Журнал платежей есть. Его можно запросить как независимую проверку, когда дойдём до данных.' : null;
    case 'scope':
    case 'goal': return seed.replies[scopeReply[skeleton.id]] || null;
    case 'test': return skeleton.id === 'experiments' ? seed.replies.test : null;
    default: return null;
  }
}

function questionsIn(text, wholeText) {
  const asked = text.split(/(?<=\?)/).map(part => part.trim()).filter(part => part.endsWith('?'));
  return asked.length ? asked : wholeText ? [text] : [];
}

const shorten = (text, size = 70) => text.length > size ? `${text.slice(0, size).replace(/\s+\S*$/, '')}…` : text;

// Отвечает на каждый вопрос кандидата. Если данных нет — так и говорит, а не молчит.
export function answerQuestions(run, move, text, alreadySaid = '') {
  const scoping = (move.scoping || move.reply === 'scope') && move.kind !== 'CLARIFY';
  const answers = [];
  for (const question of questionsIn(text, scoping && !move.options)) {
    const found = topics.filter(([, pattern]) => pattern.test(question)).map(([topic]) => factAnswer(run, topic));
    const known = found.filter(Boolean);
    if (known.length) answers.push(...known);
    else if (question.endsWith('?')) answers.push(`«${shorten(question.replace(/\?$/, ''))}» — таких данных у команды нет. Сделай допущение и озвучь его.`);
  }
  return [...new Set(answers)].filter(answer => answer !== alreadySaid).slice(0, 4);
}

// Переспрос без готового ответа: интервьюер говорит, чего не хватает, но не диктует структуру.
const probes = {
  scoping: 'Пока непонятно, что именно ты хочешь выяснить. Какие вопросы задашь команде, без ответов на которые дальше не двинуться?',
  structure: 'Пока не вижу структуры. На какие части разложишь задачу и с какой начнёшь?',
  data: 'Не понимаю, какой вывод ты делаешь из цифр. Что конкретно видно в данных?',
  hypotheses: 'Это пока мнение, а не гипотеза. Как поймёшь, что ошибаешься?',
  choice: 'Почему это лучше альтернативы? Сравни хотя бы с одним другим вариантом.',
  metrics: 'Как именно поймёшь, что получилось? Нужна конкретика.',
  risks: 'Что здесь может пойти не так и что ты тогда сделаешь?',
  communication: 'Скажи ещё раз в формате для руководителя: сначала решение, потом почему.',
};

export function probe(move) {
  if (Array.isArray(move.options) && !move.justify) return 'Этот вопрос мало что даст для решения. Что спросишь у команды вместо него?';
  if (move.scoping || move.reply === 'scope') return probes.scoping;
  return probes[move.dimension] || probes.structure;
}

const gaps = {
  structure: 'с чего начнёшь, пока не ясно',
  data: 'хорошо бы опереться на конкретные цифры',
  hypotheses: 'не хватает условия, при котором ты передумаешь',
  choice: 'цена выбора пока не названа',
  metrics: 'порог пока размытый',
  risks: 'что делать, если риск сработает, пока не ясно',
  communication: 'решение стоит назвать первым',
};
const good = {
  structure: ['Структура понятна.', 'Хорошо разложено.'],
  data: ['Да, цифры это подтверждают.', 'Хорошо, опираешься на данные.'],
  hypotheses: ['Принято, условие понятное.', 'Хорошо, это проверяемо.'],
  choice: ['Выбор понятен.', 'Понятно, чем этот вариант лучше.'],
  metrics: ['Понятный порог.', 'Хорошо, это можно измерить.'],
  risks: ['Риск назван, понятно.', 'Хорошо, план на этот случай есть.'],
  communication: ['Чётко.', 'Понятно.'],
};

const pick = (list, key) => list[[...key].reduce((sum, ch) => sum + ch.charCodeAt(0), 0) % list.length];

// Версия кандидата, которую стоит держать в голове до проверки данными.
export function hypothesisIn(text) {
  const match = text.match(/(?:скорее всего|думаю,? что|предполагаю,? что|подозреваю,? что|вероятно,?|моя гипотеза[:\s—-]+|гипотеза[:\s—-]+)\s*([^.!?\n]{8,})/i);
  return match ? shorten(match[1].trim().replace(/[,;:—-]+$/, ''), 80) : '';
}

// Одна строка живой реакции на ответ.
export function reaction(run, move, assessment, text, choice, label) {
  if (move.options && !move.justify && !run.configured) {
    return choice === move.options[0] ? '' : 'Это сейчас мало что меняет в решении. Вернёмся к сути.';
  }
  // На запрос данных отвечает сама таблица и пометка о том, каких срезов нет.
  if (assessment.grade <= 1 || move.evidence) return '';
  const parts = [];
  const hypothesis = hypothesisIn(text);
  const gap = `${gaps[move.dimension] || gaps.structure}.`;
  // Называем конкретный оставшийся пробел или признаём сделанное, а не повторяем общий совет
  const remaining = remainingGap(move.dimension, extract(text), run.history);
  if (choice && label) parts.push(assessment.grade >= 3 || remaining.done ? `${label} — принято.` : `${label} — принято. ${remaining.gap || gap}`);
  if (hypothesis) parts.push(`Версию «${hypothesis}» запомню, проверим на данных.`);
  else if (!parts.length && !move.scoping && !move.reply) {
    if (remaining.done) parts.push(remaining.done);
    else if (remaining.gap) parts.push(remaining.gap);
    else parts.push(assessment.grade >= 3 ? pick(good[move.dimension] || good.structure, `${run.id}:${move.id}`) : `Ок, но ${gap}`);
  }
  return parts.join(' ');
}

const slices = [
  [/категор|товар|ассортимент|\bsku\b/i, 'по категориям товаров'],
  [/регион|город|географ/i, 'по регионам'],
  [/устройств|платформ|\bios\b|android|браузер|десктоп/i, 'по устройствам'],
  [/канал|источник|реклам|органик|трафик/i, 'по каналам привлечения'],
  [/возраст|демограф/i, 'по демографии'],
  [/доставк|логистик/i, 'по затратам на доставку'],
  [/возврат/i, 'по возвратам'],
  [/времен[а-яё]* суток|по часам|дн[а-яё]* недел/i, 'по времени'],
  [/когорт|удержан|отток|остаётся|остается/i, 'по удержанию'],
  [/стоимост[а-яё]* привлеч|\bcac\b|окупаемост/i, 'по стоимости привлечения'],
];

const clueText = clue => [clue.title, ...(clue.headers || []), ...(clue.rows || []).map(row => row[0]), clue.pattern].join(' ');

// Какие срезы из запроса кандидата у команды есть, а каких нет.
export function describeRequest(run, move, text, matches) {
  const available = run.seed.clues.filter(clue => move.evidence?.includes(clue.id));
  const missing = slices.filter(([pattern]) => pattern.test(text) && !available.some(clue => pattern.test(clueText(clue)))).map(([, label]) => label);
  const unique = [...new Set(missing)];
  const titles = available.map(clue => clue.title);
  const anonymous = /\s[A-ZА-Я]$/u.test(run.seed.groups[0]) && unique.includes('по устройствам');
  const none = unique.length ? `Разреза ${unique.join(', ')} у команды нет.${anonymous ? ` Группы ${run.seed.groups.map(group => group.split(' ').at(-1)).join(', ')} — группы эксперимента, а не платформы.` : ''}` : '';
  if (matches.length) {
    return { note: [none, `${none ? 'Есть' : 'Открываю'}: ${matches.map(clue => clue.title.toLowerCase()).join(', ')}.`].filter(Boolean).join(' ') };
  }
  const misses = (run.misses?.[move.id] || 0) + 1;
  const error = [none || 'Такой выгрузки у команды нет.', 'Уточни, какой срез нужен и что с чем сравнишь.', misses >= 2 ? `Из того, что есть: ${titles.map(title => title.toLowerCase()).join(', ')}.` : ''].filter(Boolean).join(' ');
  return { error, misses };
}
