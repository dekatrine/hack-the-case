import { describe, expect, it } from 'vitest';
import { advance, createRun, plan, skeletons } from './engine.js';
import { seedFor } from './seeds.js';
import { debrief, unresolvedErrors } from './rubric.js';
import { causalSummary } from './causality.js';

// Сквозной сценарий аналитики из аудита 21.12.2026: доставка продуктов за 30 минут, 4,21% → 3,82%, просела группа C.
const skeleton = skeletons.find(item => item.id === 'diagnosis');
const truthIndex = skeleton.truths.findIndex(t => t[0] === 'ranking');

function startRun(truth = truthIndex, trapIndex = 2) {
  const seed = seedFor(skeleton, { industryIndex: 0, truthIndex: truth, twistIndex: 0, trapIndex });
  return { ...createRun(skeleton, []), seed, status: 'active' };
}

function answer(run, text, choice = '') {
  return advance(run, text, choice, 1000);
}

describe('Регрессионный кейс аналитики', () => {
  it('сид совпадает с аудитом: доли 40/34/26, C 4,15 → 2,65, общая 4,21 → 3,82', () => {
    const run = startRun();
    expect(run.seed.numbers.shares).toEqual([40, 34, 26]);
    expect(run.seed.focusGroup).toBe('Группа C');
    expect(run.seed.intro).toContain('4,21%');
    expect(run.seed.intro).toContain('3,82%');
    expect(run.seed.recovery).toBe(92);
    expect(run.seed.scenes.pilot.rows[0][2]).toBe('4,1778%');
    expect(run.seed.scenes.segments.headers).toEqual(['Группа', 'Доля визитов до', 'Доля визитов после', 'Конверсия до', 'Конверсия после']);
  });

  it('проходит собес: не приписывает 26% группе A, данные по запросу без спойлеров, итог разделяет доказанное и гипотезу', () => {
    let run = startRun();
    run = answer(run, 'Как считаем визит и заказ? Сравнимы ли недели? Что с серверными заказами? Знаменатель — визиты, числитель — оплаченные заказы, период — две недели.');
    expect([run.lastReply, ...run.answers].join(' ')).toMatch(/долю визитов/);
    expect(run.answers.join(' ')).not.toMatch(/таких данных у команды нет/);
    if (run.queue[0].id === 'sanity') run = answer(run, 'Сверю число заказов в аналитике с журналом платежей за те же даты: если совпадает, цифре доверяю.');

    // Платформы: такого среза нет, группы не переименовываем и C не раскрываем
    const platforms = answer(run, 'Покажите конверсию по iOS, Android и вебу до и после.');
    expect(platforms.requestError).toMatch(/по устройствам у команды нет/);
    expect(platforms.requestError).toMatch(/группы эксперимента, а не платформы/);

    run = answer(run, 'Покажите конверсию и доли визитов по группам эксперимента до и после.');
    const opened = run.history.at(-1).opened;
    expect(opened).toContain('segments');
    expect(opened.some(id => id.startsWith('detail_'))).toBe(false); // детализация C не раскрыта до выбора

    expect(run.queue[0].id).toBe('isolate');
    run = answer(run, 'Группа C с долей 26% просела на 1,5 п.п., вклад −0,39 п.п. объясняет весь спад при стабильных долях. Проверю изменение позиций в выдаче', 'Группа C');
    const isolate = run.history.at(-1);
    expect(isolate.assessment.error).toBeFalsy();
    expect(isolate.assessment.grade).toBeGreaterThanOrEqual(2);

    // Дальше до запроса данных
    const filler = {
      segment_challenge: 'Средний результат смешивает группы и скрывает, что упала только C: если сравнить группы, видно отличие, которое проверю — что изменилось в C.',
      causes: '1) Изменение сортировки в C опустило нужные товары. 2) Аналитика теряет события в C. Начну со второй, потому что её быстрее проверить по журналу.',
      test: 'Сравню заказы в аналитике и журнал платежей по C: если журнал тоже показывает падение, версия про потерю событий отпадает.',
      cause_defense: 'Если журнал платежей покажет стабильные заказы в C, откажусь от версии про сортировку и проверю сбор событий.',
    };
    while (run.queue[0] && run.queue[0].id !== 'request') {
      const id = run.queue[0].id.replace('_clarify', '');
      run = answer(run, filler[id] || 'Сравню и проверю по данным, если результат изменится — пересмотрю вывод.', run.queue[0].options?.[0] || '');
    }
    // Дословное название доступного среза работает
    run = answer(run, 'Независимая проверка');
    expect(run.history.at(-1).opened).toContain('independent');
    expect(run.dataNote).not.toMatch(/стоимост/i);

    while (run.status === 'active') {
      const move = run.queue[0];
      const id = move.id.replace('_clarify', '');
      const text = id === 'fact' ? 'Пилот вернул (4,1778 − 3,819) / (4,209 − 3,819) = 92% падения.'
        : id === 'decision' ? 'Оставляю исправление сортировки у части визитов группы C, потому что журнал подтвердил потерю заказов. Риск — выручка на визит. Проверю конверсию против контроля за неделю.'
          : 'Сравню с контролем по журналу, если ошибки вырастут — откачу.';
      run = answer(run, text, move.options === 'segments' ? 'Группа C' : (move.options?.[0] || ''));
    }
    expect(unresolvedErrors(run).map(e => [e.id, e.answer, e.assessment.error])).toEqual([]);
    const result = debrief(run);
    expect(result.errors).toEqual([]);
    const summary = causalSummary(run);
    expect(summary.proven[0]).toMatch(/вклад −0,39 п\.п\. из −0,39 п\.п\..*локализация, а не причина/);
    expect(summary.proven.join(' ')).toMatch(/журнале платежей тоже снизились/);
    expect(summary.outcome).toBe('Реальная потеря заказов');
  });

  it('версия «теряются события»: журнал стабилен, причина доказана без пилота', () => {
    const tracking = skeleton.truths.findIndex(t => t[0] === 'tracking');
    const run = { ...startRun(tracking), opened: ['segments', 'independent'] };
    const summary = causalSummary(run);
    expect(summary.outcome).toMatch(/события аналитики/);
    expect(summary.hypothesis).toBe('');
  });

  it('третий исход — данных недостаточно', () => {
    const insufficient = skeleton.truths.findIndex(t => t[0] === 'insufficient');
    const run = { ...startRun(insufficient), opened: ['independent'] };
    const summary = causalSummary(run);
    expect(summary.outcome).toBe('Данных недостаточно для уверенного вывода');
    expect(summary.hypothesis).toMatch(/нельзя назвать уверенно/);
  });

  it('утверждение о причине без проверки — гипотеза, а не вывод; стабильность заказов без журнала не принимается', () => {
    let run = startRun();
    while (run.queue[0].id !== 'causal') {
      const move = run.queue[0];
      const next = answer(run, move.evidence ? 'Покажите конверсию и доли визитов по группам до и после.' : 'Сравню и проверю, если изменится — пересмотрю.', move.options === 'segments' ? 'Группа C' : (move.options?.[0] || ''));
      run = next.requestError ? answer({ ...run, hints: { ...run.hints, [move.id]: true } }, 'проверю', '') : next;
    }
    const after = answer(run, 'Причина — позиции в выдаче, это доказано, заказы стабильны.');
    expect(after.history.at(-1).assessment.causal).toBeTruthy();
    expect(after.history.at(-1).assessment.grade).toBeLessThanOrEqual(1);
  });

  it('кнопка и текст про разные группы — просим уточнить, балл не снижаем', () => {
    let run = startRun();
    while (run.queue[0].id !== 'isolate') {
      const move = run.queue[0];
      run = answer(run, move.evidence ? 'Покажите конверсию и доли визитов по группам до и после.' : 'Знаменатель — визиты, числитель — заказы, период — неделя, сверю с журналом.', move.options?.[0] || '');
    }
    const conflict = answer(run, 'Беру C: она просела на 1,5 п.п.', 'Группа A');
    expect(conflict.requestError).toMatch(/Какую группу берёшь/);
    expect(conflict.history.length).toBe(run.history.length);
  });

  it('план собеса не раздут: ходов не больше максимума сценария', () => {
    expect(plan(skeleton).length).toBeLessThanOrEqual(skeleton.max);
  });
});

describe('Интервьюер слышит смысл (3.2)', () => {
  it('конкретные пороги не называют «размытыми», условие пересмотра не требуют повторно', () => {
    let run = startRun();
    const say = {
      scope: 'Знаменатель — визиты, числитель — оплаченные заказы, сравниваем две полные недели.',
      sanity: 'Сверю заказы в аналитике с журналом платежей за те же даты.',
      split: 'Покажите конверсию и доли визитов по группам эксперимента до и после.',
      isolate: 'Группа C с долей 26% просела на 1,5 п.п., вклад −0,39 п.п. объясняет весь спад.',
      segment_challenge: 'Среднее смешивает группы и скрывает, что упала только C; если сравнить группы, видно, что проверять.',
      causes: 'Новый ранжировщик опустил доступные товары, вторая версия — упали остатки. Начну с ранжирования, потому что его быстрее проверить.',
      test: 'Если 95% интервал разницы конверсии целиком внутри ±0,1 п.п., отвергну существенный эффект ранжирования и проверю остатки.',
    };
    const seen = [];
    while (run.status === 'active' && seen.length < 8) {
      const move = run.queue[0];
      const id = move.id.replace('_clarify', '');
      if (!say[id]) break;
      seen.push(move.id);
      run = answer(run, say[id], move.options === 'segments' ? 'Группа C' : (move.options?.[0] || ''));
      if (id === 'causes') expect(run.history.at(-1).assessment.meaning.hypotheses).toBe(2);
      if (id === 'test') expect(run.lastReaction).toMatch(/Условие пересмотра названо/);
    }
    // cause_defense спрашивает ровно то, что уже сказано в «test», — его пропускаем
    expect(run.queue[0].id).not.toBe('cause_defense');
    expect(run.history.some(entry => entry.id === 'cause_defense')).toBe(false);
  });

  it('реакция на пороги из примера', async () => {
    const { reaction } = await import('./interviewer.js');
    const run = startRun();
    const text = 'За 7 дней сравню тест с контролем. Цель — минимум 99% заказов с событием. При росте ошибок оплаты на 0,2 п.п. откатываю.';
    const line = reaction(run, { id: 'monitor', dimension: 'metrics' }, { grade: 2 }, text, '', '');
    expect(line).not.toMatch(/размыт/);
    expect(line).toMatch(/Пороги конкретные/);
  });
});
