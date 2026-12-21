// Итог аналитического собеса (P0 3.3): что доказано открытыми данными, что осталось гипотезой
// и какая проверка различит версии. Кандидата не наказываем за скрытый факт, который он не мог увидеть.
import { analyzeShift, fmt } from './numbers.js';
import { diagnosisVersion } from './seeds.js';

const CAUSE_CLAIM = /(причин[аы]?\s*(—|-|:|в том|в\s)|из-за|доказан|точно|однозначно|очевидно|подтвердил|объясняется тем|виноват)/i;
const HEDGE = /(гипотез|верси|предполож|скорее|возможно|вероятно|пока не|нужно провер|проверю|если подтвердится|не доказ)/i;
const ORDERS_STABLE = /(заказ\p{L}*|оплат\p{L}*|продаж\p{L}*)[^.]{0,30}(стабильн|не измен|не упал|на месте|не просел)/iu;

export function causalSummary(run) {
  const { seed } = run;
  if (!seed?.numbers?.base || !seed.clues?.some(clue => clue.id === 'independent')) return null;
  const truthId = seed.id.split(':')[1];
  const version = diagnosisVersion(truthId);
  const analysis = analyzeShift(seed.numbers);
  const focus = seed.groups.indexOf(seed.focusGroup);
  const g = analysis.groups[focus];
  const opened = new Set(run.opened || []);
  const pilotSeen = (run.history || []).some(entry => entry.id === 'fact');
  const proven = [`Падение сосредоточено в группе ${seed.focusGroup.split(' ').at(-1)}: вклад ${fmt(g.contribution)} п.п. из ${fmt(analysis.change)} п.п. при неизменных долях визитов. Это локализация, а не причина.`];
  if (opened.has('independent')) proven.push(truthId === 'insufficient' ? 'Журнал платежей недоступен — подтвердить реальную потерю заказов нельзя.' : `${version.journal}.`);
  if (opened.has('channels')) proven.push(truthId === 'channel' ? 'Внутри органики просадки нет — дело в новом источнике.' : 'Доли каналов не менялись, просадка одинаковая внутри каналов — состав трафика падение не объясняет.');
  const causeProven = truthId !== 'insufficient' && opened.has('independent') && (truthId === 'tracking' || pilotSeen);
  if (causeProven) proven.push(`Механизм: ${version.proof}.`);
  return {
    proven,
    hypothesis: causeProven ? '' : truthId === 'insufficient'
      ? 'Причину нельзя назвать уверенно: без журнала платежей не отличить реальную потерю от потери событий.'
      : `Версия «${seed.truth.replace(/\.$/, '')}» остаётся гипотезой, пока ${opened.has('independent') ? 'не проверен механизм контролируемым сравнением' : 'не сверены аналитика и журнал платежей'}.`,
    check: truthId === 'tracking' || !opened.has('independent')
      ? 'Сверить заказы в аналитике с журналом платежей по группе за обе недели: реальная потеря видна в обоих источниках, потеря событий — только в аналитике.'
      : `Контролируемое сравнение: ${version.fixed} и сравнить конверсию с остальной частью группы за те же дни.`,
    fixed: version.fixed,
    outcome: truthId === 'insufficient' ? 'Данных недостаточно для уверенного вывода' : truthId === 'tracking' ? 'Теряются события аналитики, реальные заказы стабильны' : 'Реальная потеря заказов',
  };
}

// Утверждение о причине как о доказанном факте без открытой проверки — это гипотеза, а не вывод.
export function causalCheck(run, text) {
  const summary = causalSummary(run);
  if (!summary) return null;
  const opened = new Set(run.opened || []);
  if (ORDERS_STABLE.test(text) && !(opened.has('independent') && seed(run).truthId === 'tracking')) {
    return 'Стабильность заказов пока не доказана: расхождение источников само по себе не показывает, где правда. Нужна сверка с журналом платежей.';
  }
  if (CAUSE_CLAIM.test(text) && !HEDGE.test(text) && !opened.has('independent')) {
    return 'Локализация падения в группе ещё не доказывает причину. Назови это гипотезой и скажи, какая проверка её подтвердит.';
  }
  return null;
}

const seed = run => ({ truthId: run.seed.id.split(':')[1] });
