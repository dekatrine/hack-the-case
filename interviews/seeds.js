import { groupMentions } from './numbers.js';
const industries = [
  ['delivery', 'Быстрая доставка', 'заказ продуктов', 'Сервис доставки продуктов за 30 минут'],
  ['retail', 'Интернет-магазин', 'покупка товаров для дома', 'Интернет-магазин товаров для дома'],
  ['fintech', 'Финтех', 'оплата счёта', 'Мобильный банк для малого бизнеса'],
  ['marketplace', 'Маркетплейс', 'заказ у продавца', 'Маркетплейс электроники и бытовой техники'],
  ['edtech', 'EdTech', 'покупка занятия', 'Онлайн-школа английского для взрослых'],
  ['mobility', 'Городская мобильность', 'бронирование поездки', 'Сервис аренды электросамокатов'],
  ['streaming', 'Стриминг', 'аренда фильма', 'Онлайн-кинотеатр'],
  ['saas', 'B2B SaaS', 'покупка пакета обработок', 'Сервис распознавания документов для бухгалтерий'],
  ['travel', 'Путешествия', 'бронирование жилья', 'Сервис бронирования жилья для поездок'],
  ['fitness', 'Фитнес', 'запись на тренировку', 'Сеть фитнес-клубов с приложением для записи'],
];
const twists = [
  ['capacity', 'Команда может выделить двух разработчиков на три недели.'],
  ['access', 'Команда временно не может менять серверную часть.'],
  ['metric', 'До следующего обновления команда может следить только за двумя показателями. Один должен показывать пользу, другой — возможный вред.'],
  ['priority', 'Команда просит сохранить текущую выручку, даже если рост замедлится.'],
];
const traps = ['partial', 'confounder', 'tracking'];
// Факты о бизнесе, которыми интервьюер отвечает на вопросы кандидата. Скрытую причину они не выдают.
const businessFacts = [
  [18, 1800, 24], [9.6, 3200, 5], [6.2, 1500, 12], [42, 2100, 9], [3.1, 2500, 6],
  [7.4, 450, 30], [4.8, 399, 8], [1.9, 24000, 4], [12.5, 14000, 2], [2.2, 1200, 10],
];
const names = ['Марина Орлова', 'Саша Волкова', 'Алексей Соколов'];
const pp = value => value.toLocaleString('ru-RU', { maximumFractionDigits: 2 });
const percent = (value, digits = 2) => value.toLocaleString('ru-RU', { maximumFractionDigits: digits }) + '%';
const mean = (shares, rates) => rates.reduce((sum, rate, i) => sum + rate * shares[i] / 100, 0);
const table = (title, headers, rows) => ({ title, headers, rows });
const evidence = (id, pattern, details, supportsTruth = false) => ({ id, pattern, ...details, supportsTruth });

// Аналитика (P0 3.3): каталог данных с уровнями агрегации. Общая таблица по группам не подсвечивает ответ,
// детализация группы — только той, которую назвал кандидат. Версии причины согласованы с журналом и составом трафика.
const DIAGNOSIS_VERSIONS = {
  ranking: { journal: 'Оплаченные заказы в журнале платежей тоже снизились — потеря реальная', fixed: 'вернули прежнюю сортировку для части визитов группы', proof: 'журнал подтверждает потерю заказов, а контролируемый возврат сортировки вернул большую часть падения' },
  tracking: { journal: 'Оплаченные заказы в журнале платежей стабильны, аналитика теряет события до отправки', fixed: 'починили отправку событий в группе', proof: 'журнал платежей стабилен — падение в аналитике, а не в заказах' },
  release: { journal: 'Оплаченные заказы в журнале платежей тоже снизились — потеря реальная', fixed: 'откатили новую версию для части визитов группы', proof: 'журнал подтверждает потерю, ошибки новой версии выросли только в этой группе, откат вернул большую часть падения' },
  season: { journal: 'Оплаченные заказы в журнале платежей тоже снизились — потеря реальная', fixed: 'перенастроили ассортимент под спрос', proof: 'журнал подтверждает потерю, поисковый спрос в группе упал раньше' },
  channel: { journal: 'Оплаченные заказы в журнале платежей тоже снизились — потеря реальная', fixed: 'отключили новый рекламный источник для группы', proof: 'журнал подтверждает потерю, внутри органики просадки нет' },
  price: { journal: 'Оплаченные заказы в журнале платежей тоже снизились — потеря реальная', fixed: 'выровняли цены на ключевые товары', proof: 'журнал подтверждает потерю, ценовой разрыв с конкурентом вырос в этой группе' },
  insufficient: { journal: 'Журнал платежей за эти недели недоступен: выгрузка будет через две недели', fixed: 'вернули прежнюю версию для части визитов группы', proof: '' },
};

export function diagnosisVersion(truthId) {
  return DIAGNOSIS_VERSIONS[truthId] || DIAGNOSIS_VERSIONS.ranking;
}

function diagnosisClues({ groups, shares, base, rates, focus, truthId, voice, diagnosticSignal }) {
  const version = diagnosisVersion(truthId);
  const channelTruth = truthId === 'channel';
  const detail = groups.map((group, i) => evidence(`detail_${i}`, '', table(`Детализация: ${group}`, ['Показатель', 'До', 'После'], [
    ['Конверсия из визита в заказ', percent(base[i]), percent(rates[i])],
    ['Что изменилось', '—', i === focus ? diagnosticSignal[0].toUpperCase() + diagnosticSignal.slice(1) : 'Сопоставимого сдвига нет'],
  ]), i === focus));
  return [
    evidence('segments', 'групп|сегмент|разбивк|по группам|эксперимент|доли визит|долю визит', table('Конверсия и доли визитов по группам',
      ['Группа', 'Доля визитов до', 'Доля визитов после', 'Конверсия до', 'Конверсия после'],
      groups.map((group, i) => [group, percent(shares[i]), percent(shares[i]), percent(base[i]), percent(rates[i])])), false),
    evidence('independent', 'независим|журнал|лог|сервер|событи|оплат|платеж|платёж|подтвержд|сверк|бэкенд|backend|реальн[а-яё]* заказ', table('Независимая проверка', ['Источник', groups[focus], 'Остальные группы'], [
      ['Журнал платежей', version.journal, truthId === 'insufficient' ? 'Недоступен' : 'Сопоставимого сдвига нет'],
    ]), true),
    evidence('channels', 'канал|реклам|органик|источник|трафик|состав|микс', table('Проверка состава трафика', ['Канал', 'Доля визитов до', 'Доля визитов после', `Конверсия в ${groups[focus].toLowerCase()}`], [
      ['Платный', '45%', '45%', channelTruth ? 'Просела после запуска нового источника' : 'Просела так же, как в органике'],
      ['Органический', '55%', '55%', channelTruth ? 'Без просадки' : 'Просела так же, как в платном'],
    ]), channelTruth),
    ...detail,
  ];
}

function makeSeed(skeleton, axes) {
  const { industryIndex, truthIndex, twistIndex, trapIndex } = axes;
  const [industry, label, transaction, product] = industries[industryIndex];
  const [truthId, truth, voice, diagnosticSignal] = skeleton.truths[truthIndex];
  const [twistId, twist] = twists[twistIndex];
  const discovery = skeleton.id === 'discovery' || skeleton.id === 'segmentation';
  const experiments = skeleton.id === 'experiments';
  const market = skeleton.id === 'market';
  const strategy = skeleton.id === 'strategy';
  const groups = strategy ? ['Новые клиенты', 'Постоянные клиенты', 'Корпоративные'] : market ? ['Частные клиенты', 'Малый бизнес', 'Крупные компании'] : experiments ? ['Новые', 'Вернувшиеся', 'Постоянные'] : discovery ? ['Разовые', 'Периодические', 'Регулярные'] : ['Группа A', 'Группа B', 'Группа C'];
  const shares = [40 + industryIndex % 5, 34 - industryIndex % 5, 26];
  const focus = truthIndex % groups.length;
  const marketRates = [12, 6, 3].map(rate => rate + industryIndex % 3);
  const topDown = [2, 1.8, 2.4][trapIndex];
  const strategyRates = [26, 32, 22].map((rate, i) => Math.round((rate + industryIndex % 3) * (i === truthIndex % 3 ? 0.45 : 1) * 10) / 10);
  const reported = [1.4, 1.25, 1.6][trapIndex];
  const base = strategy ? strategyRates.map(rate => Math.round(rate * reported * 10) / 10) : market ? marketRates.map(rate => rate * topDown) : experiments ? [3.2, 6.1, 9.4].map(rate => rate + industryIndex / 20) : discovery ? [6, 22, 32].map(rate => rate + industryIndex % 3) : [4, 4.5, 4.15].map(rate => rate + industryIndex / 10);
  const effect = [1.6, 2.1, 1.2][trapIndex];
  const rates = strategy ? strategyRates : market ? marketRates : experiments ? base.map((rate, i) => i === focus ? rate + effect : rate) : discovery ? base : base.map((rate, i) => i === focus ? rate - 1.5 : rate);
  const before = strategy ? Math.round(mean(shares, base) * 10) / 10 : mean(shares, base);
  const current = strategy ? Math.round(mean(shares, rates) * 10) / 10 : mean(shares, rates);
  const recovery = [87, 80, 92][trapIndex];
  const pilot = current + (before - current) * recovery / 100;
  const goal = Math.round(before) + 6;
  const lift = [2, 3, 1][trapIndex];
  const guardrail = [8, 12, 6][trapIndex];
  const margin = [4, 6, 2][trapIndex];
  const audience = 5 + industryIndex;
  const yearly = [600, 900, 1500][trapIndex];
  const billions = value => (audience * value / 100 * yearly / 1000).toLocaleString('ru-RU', { maximumFractionDigits: 1 });
  const trapNote = strategy ? [
    'Часть общих затрат отнесена к самой маленькой группе.',
    'Тест скидок шёл в сезон высокого спроса.',
    'Данные по затратам на привлечение за прошлый квартал неполные.',
  ][trapIndex] : market ? [
    'Оценка сверху складывает группы, которые частично пересекаются.',
    'В расчёт вошли регионы, где услуга пока недоступна.',
    'Опрос охватил только тех, кто уже пользуется услугой.',
  ][trapIndex] : experiments ? [
    'Часть пользователей могла видеть оба варианта после смены устройства.',
    'Тест шёл в неделю распродажи, когда спрос выше обычного.',
    'Журнал назначения групп и аналитика показывают разное число людей.',
  ][trapIndex] : [
    'В выборке нет пользователей без согласия на аналитику. Проверь, можно ли ожидать такой же результат у остальных.',
    'В тот же период команда запустила рекламную кампанию. Проверь, изменился ли состав визитов.',
    'Аналитика считает заказ по событию в приложении, журнал платежей — по оплате. Сверь, что считает каждый источник.',
  ][trapIndex];
  const scenes = {
    // Аналитика: доли визитов — та же единица, что и в конверсии «из визита». Доли одинаковы в обоих периодах.
    segments: table('Показатели по группам', strategy ? ['Группа', 'Доля выручки', 'Маржа по отчёту'] : market ? ['Группа', 'Доля аудитории', 'Готовы платить'] : experiments ? ['Группа', 'Доля пользователей', 'Контроль', 'Вариант'] : discovery ? ['Группа', 'Доля покупателей', 'Купили снова'] : ['Группа', 'Доля визитов до', 'Доля визитов после', 'Конверсия до', 'Конверсия после'],
      groups.map((group, i) => strategy ? [group, percent(shares[i]), percent(base[i])] : market ? [group, percent(shares[i]), percent(rates[i])] : discovery || experiments ? [group, percent(shares[i]), percent(base[i]), ...(!discovery ? [percent(rates[i])] : [])] : [group, percent(shares[i]), percent(shares[i]), percent(base[i]), percent(rates[i])])),
    voice,
    experiment: `По сравнению с группой без изменений доля повторных заказов выросла на ${lift} п.п., а отписок стало на ${guardrail}% больше. Заработок с одного заказа снизился на ${margin}%. ${trapNote}`,
    pilot: table('Конверсия до и после исправления', ['До падения', 'На минимуме', 'После пробного исправления'], [[percent(before, 4), percent(current, 4), percent(pilot, 4)]]),
    channels: trapNote,
    result: strategy ? `Отчётная маржа: ${percent(before)}. С учётом всех затрат: ${percent(current)}. Самая слабая группа: ${groups[focus]} с маржой ${percent(rates[focus])}. ${trapNote}` : market ? `Оценка сверху: ${billions(before)} млрд ₽ в год. Оценка снизу по данным: ${billions(current)} млрд ₽ в год. ${trapNote}` : `Вариант: ${percent(current)} против ${percent(before)} в контроле, разница ${pp(current - before)} п.п. Заработок с одного заказа в варианте ниже на ${margin}%. ${trapNote}`,
  };
  const sizeA = truthId === 'srm' ? 54 : 50;
  const days = truthId === 'novelty' ? [2.4, 0.9, 0.1] : [current - before, current - before, current - before];
  const clues = strategy ? [
    evidence('margin', 'маржа|прибыл|затрат|расход|отчёт|с учётом|реальн', table('Маржа по группам', ['Группа', 'По отчёту', 'С учётом всех затрат'],
      groups.map((group, i) => [group, percent(base[i]), percent(rates[i])])), true),
    evidence('cohort', 'удержан|остаётся|остается|отток|уход|когорт|как долго', table('Сколько клиентов остаётся', ['Срок', 'Остаётся'], [
      ['Через 6 месяцев', truthId === 'churn' ? '48%' : '74%'], ['Через 12 месяцев', truthId === 'churn' ? '31%' : '61%'],
    ]), true),
    evidence('cac', 'привлеч|стоимост|окупа|cac|реклам', table('Привлечение и доход', ['Показатель', 'Значение'], [
      ['Стоимость привлечения, ₽', truthId === 'cac' ? '2 400' : '900'], ['Доход с клиента за год, ₽', '1 500'],
    ])),
  ] : market ? [
    evidence('funnel', 'воронк|доля|шаг|сколько|аудитор|доступн', table('Воронка до платящих клиентов', ['Шаг', 'Доля аудитории'], [
      ['Вся аудитория', '100%'], [truthId === 'sam' ? 'Доступно в регионе' : 'Знают о продукте', truthId === 'sam' ? '35%' : '70%'], ['Готовы платить', percent(current)],
    ]), true),
    evidence('prices', 'цена|платят|чек|стоимост|платёж|платеж', table('Сколько платят на деле', ['Показатель', 'В расчёте', 'На деле'], [
      ['Платёж в год, ₽', String(yearly), String(Math.round(yearly * (truthId === 'price' ? .6 : .95)))],
    ]), true),
    evidence('free', 'заменител|бесплатн|конкурент|аналог', table('Чем пользуются вместо продукта', ['Вариант', 'Доля аудитории'], [
      ['Бесплатное приложение', truthId === 'substitute' ? '35%' : '8%'],
    ])),
  ] : experiments ? [
    evidence('split', 'дол|размер|групп|поровну|соотношен|назнач|числ', table('Размер групп в тесте', ['Группа', 'Попало в тест', 'По плану'], [
      ['Контроль', `${sizeA}%`, '50%'], ['Вариант', `${100 - sizeA}%`, '50%'],
    ]), true),
    evidence('daily', 'динамик|по дням|день|дни|недел|ход теста', table('Разница вариант минус контроль по дням', ['День', 'Разница, п.п.'], [
      ['День 1', pp(days[0])], ['День 7', pp(days[1])], ['День 14', pp(days[2])],
    ]), true),
    evidence('aov', 'чек|заработ|выруч|стоимост', table('Заработок с одного заказа', ['Показатель', 'Контроль', 'Вариант'], [
      ['Заработок с заказа', '100%', `${100 - margin}%`],
    ])),
  ] : discovery ? [
    evidence('channel', 'канал|источник', table('Повтор по каналу привлечения', ['Канал', 'Повтор', 'Где теряется покупатель'], [
      ['Органика', percent(before + 2), truth], ['Платное привлечение', percent(before - 2), truth],
    ]), true),
    evidence('categories', 'категори|разов|периодическ|регуляр|сегмент', table('Повтор по первой категории', ['Первая покупка', 'Наблюдение'], [
      [transaction, `${groups[focus]} чаще сталкиваются с препятствием: ${truth.toLowerCase()}.`],
      ['Другие категории', 'Сильного разрыва внутри категории нет.'],
    ]), true),
  ] : diagnosisClues({ groups, shares, base, rates, focus, truthId, voice, diagnosticSignal, transaction });
  return {
    ...axes, id: `${industry}:${truthId}:${twistId}:${traps[trapIndex]}`,
    pair: `${industry}:${truthId}`, industry: label, transaction, groups,
    truth: discovery || experiments || market || strategy ? truth : voice,
    example: discovery || experiments || market || strategy ? diagnosticSignal : '',
    focusGroup: groups[focus], twist, trapNote, recovery,
    profile: names[(industryIndex + truthIndex) % names.length],
    intro: strategy
      ? `${product}. Команда хочет вырасти в прибыли при ограниченном бюджете. По отчёту маржа ${percent(before)}. Нужно решить, куда направить деньги.`
      : market
      ? `${product}. Команда хочет запустить новый платный сервис. Сверху рынок оценили в ${billions(before)} млрд ₽ в год. Нужно решить, стоит ли входить.`
      : experiments
      ? `${product}. Команда провела A/B-тест нового шага «${transaction}»: ${percent(current)} в варианте против ${percent(before)} в контроле. Решаем, раскатывать ли.`
      : discovery
      ? `${product}. За второй покупкой возвращаются ${percent(before)} новых клиентов. Команда хочет, чтобы возвращались чаще, но без потери заработка с заказа.`
      : `${product}. Конверсия из визита в действие «${transaction}» упала с ${percent(before)} до ${percent(current)} за неделю. Помоги команде найти причину.`,
    replies: {
      repeat: `Считаем второй оплаченный заказ в течение 30 дней. Цель на квартал — ${goal}%.`,
      discount: 'Со скидкой 10% доля повторных покупок выросла на 1 процентный пункт, а с заказа стали зарабатывать меньше.',
      competitors: 'У двух конкурентов легко найти прошлую покупку из истории. У нашего продукта история спрятана глубже.',
      test: 'Главная метрика — доля оформивших заказ среди всех зашедших. Тест шёл две недели, пользователей делили между контролем и вариантом по плану поровну.',
      leverage: strategy ? `Зависит от группы: по отчёту маржа отличается от ${percent(Math.min(...base))} до ${percent(Math.max(...base))}. В низкомаржинальной группе рост выручки почти не добавляет прибыли.` : '',
      assumption: market ? 'Сильнее всего итог зависит от доли тех, кто реально заплатит, и от размера платежа. Обе цифры команда взяла из отчёта и на деле не проверяла.' : '',
      guard: experiments ? 'Нельзя уронить заработок с одного заказа и долю отмен. Это команда смотрит каждую неделю.' : '',
      scope: strategy ? 'Растим операционную прибыль за ближайшие 12 месяцев. Дополнительный бюджет не больше 10% выручки.' : market ? 'Считаем годовую выручку в одной стране от частных клиентов и малого бизнеса.' : `Считаем долю визитов, которые закончились действием «${transaction}». Сравниваем две полные соседние недели. Визиты разделены на группы эксперимента ${groups.map(group => group.split(' ').at(-1)).join(', ')}.`,
    },
    scenes, clues, numbers: { shares, rates, base, before, current, pilot },
    facts: (() => {
      const [revenue, check, frequency] = businessFacts[industryIndex];
      const customers = revenue * 1e9 / (check * frequency) / 1e6;
      return {
        revenue: `${pp(revenue)} млрд ₽ в год`, check: `${check.toLocaleString('ru-RU')} ₽`, frequency,
        customers: `${customers.toLocaleString('ru-RU', { maximumFractionDigits: 1 })} млн`,
        margin: strategy ? percent(before) : '', marginRange: strategy ? [Math.min(...base), Math.max(...base)].map(value => percent(value)) : [],
      };
    })(),
  };
}

// Сид по заданным осям — для регрессионных тестов и воспроизведения случаев из аудита.
export function seedFor(skeleton, axes) {
  return validateSeed(skeleton, makeSeed(skeleton, axes));
}

export function validateSeed(skeleton, seed) {
  const { shares, rates, current, before, pilot } = seed.numbers;
  if (shares.reduce((sum, share) => sum + share, 0) !== 100
    || rates.length !== shares.length || rates.some(rate => rate < 0 || rate > 100)
    || Math.abs(mean(shares, rates) - current) > (skeleton.id === 'strategy' ? 0.06 : 0.0001)) throw new Error('Несогласованные сегменты');
  if (skeleton.id === 'diagnosis' && Math.abs((pilot - current) / (before - current) * 100 - seed.recovery) > 0.01) {
    throw new Error('Несогласованный результат пилота');
  }
  const requestable = skeleton.phases.flatMap(phase => phase.turns.flatMap(turn => turn.evidence || []));
  const requestableClue = clue => requestable.includes(clue.id) || (requestable.includes('detail') && clue.id.startsWith('detail_'));
  if (seed.clues.filter(clue => clue.supportsTruth && requestableClue(clue)).length < 2) {
    throw new Error('Не хватает двух независимых запросов к данным');
  }
  if (seed.intro.length > 220) throw new Error('Слишком длинный брифинг');
  return seed;
}

export function chooseSeed(skeleton, runs, random = Math.random) {
  const recent = runs.filter(run => run.skeleton.id === skeleton.id).slice(0, 5).map(run => run.seed);
  const pairs = industries.flatMap((_, industryIndex) => skeleton.truths.map((__, truthIndex) => ({ industryIndex, truthIndex })));
  const allowed = pairs.filter(pair => !recent.some(seed => seed.industryIndex === pair.industryIndex && seed.truthIndex === pair.truthIndex));
  const varied = allowed.filter(pair => !recent.slice(0, 2).some(seed => seed.industryIndex === pair.industryIndex || seed.truthIndex === pair.truthIndex));
  const pool = varied.length ? varied : allowed;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const axes = pool[Math.floor(random() * pool.length)];
    try {
      return validateSeed(skeleton, makeSeed(skeleton, { ...axes, twistIndex: Math.floor(random() * twists.length), trapIndex: Math.floor(random() * traps.length) }));
    } catch (error) {
      console.warn('Интервью: сид отклонён', skeleton.id, error.message);
    }
  }
  return validateSeed(skeleton, makeSeed(skeleton, { ...allowed[0], twistIndex: 0, trapIndex: 0 }));
}

const normalize = text => text.toLowerCase().replace(/ё/g, 'е').replace(/[«»"'.,:;!?()]/g, ' ').replace(/\s+/g, ' ').trim();
const stems = text => new Set(normalize(text).split(' ').filter(word => word.length >= 4).map(word => word.slice(0, 5)));

const requestAliases = {
  channel: /откуда|реклам|органик/i,
  categories: /перв.{0,18}(покуп|заказ)|что.{0,14}купили/i,
  independent: /запис|подтвержд|журнал/i,
  channels: /откуда|источник.{0,14}посещ/i,
};

// Детализация группы: только для группы, которую кандидат назвал в запросе (или выбрал на предыдущем ходе).
function requestedDetails(run, request) {
  const named = groupMentions(request, run.seed.groups).map(m => m.groupIndex);
  const chosen = run.history?.find(entry => entry.id === 'isolate')?.choice;
  const chosenIndex = chosen ? run.seed.groups.indexOf(chosen) : -1;
  const wantsDetail = /детал|подробн|внутри|что изменил|что поменял|разлож/i.test(request);
  const indexes = named.length ? named : wantsDetail && chosenIndex >= 0 ? [chosenIndex] : [];
  return [...new Set(indexes)].map(i => `detail_${i}`);
}

// Запрос сопоставляется с каталогом по точному названию, по словам названия и по синонимам.
// Дословное название доступного среза работает всегда.
export function matchingClues(run, move, request) {
  const available = run.seed.clues.filter(clue => move.evidence?.includes(clue.id) || (move.evidence?.includes('detail') && clue.id.startsWith('detail_')));
  const asked = normalize(request);
  const exact = available.filter(clue => clue.title && asked.includes(normalize(clue.title)));
  if (exact.length) return exact;
  const words = stems(request);
  const byTitle = available.filter(clue => !clue.id.startsWith('detail_') && clue.title && [...stems(clue.title)].filter(word => words.has(word)).length >= 2);
  const bySynonym = available.filter(clue => !clue.id.startsWith('detail_') && clue.pattern
    && (new RegExp(clue.pattern, 'i').test(request) || requestAliases[clue.id]?.test(request)));
  const details = available.filter(clue => requestedDetails(run, request).includes(clue.id));
  const found = [...new Map([...byTitle, ...bySynonym, ...details].map(clue => [clue.id, clue])).values()];
  // Утверждение без запроса («проверю позже») не открывает данные; дословное название — открывает всегда
  if (!found.length || /^(я )?(не буду|не нужно|не надо)/i.test(asked)) return [];
  return found;
}
