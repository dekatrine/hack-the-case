import { describe, expect, it } from 'vitest';
import { advance, createRun, currentTurn, plan, skeletons } from './engine.js';

const skeleton = id => skeletons.find(item => item.id === id);
const active = id => ({ ...createRun(skeleton(id), []), status: 'active' });

describe('интервьюер отвечает на вопросы кандидата', () => {
  it('отвечает на каждый заданный вопрос, включая выручку и средний чек', () => {
    const run = active('strategy');
    const next = advance(run, 'Какую прибыль растим — операционную или чистую? Какой горизонт и сколько бюджета? Какая сейчас выручка и средний чек?', '', 1000);
    expect(next.lastReply).toBe(run.seed.replies.scope);
    expect(next.answers.join(' ')).toContain(run.seed.facts.revenue);
    expect(next.answers.join(' ')).toContain(run.seed.facts.check);
    expect(next.answers).not.toContain(run.seed.replies.scope);
  });

  it('честно говорит, если данных нет, а не молчит', () => {
    const next = advance(active('strategy'), 'Какой NPS у корпоративных клиентов? Какая выручка?', '', 1000);
    expect(next.answers.some(answer => /NPS.*данных у команды нет/.test(answer))).toBe(true);
  });

  it('отвечает на выбранный вопрос-вариант', () => {
    let run = active('strategy');
    run = advance(run, 'Растим операционную прибыль за год, уточню бюджет, срок и цель по прибыли. Какая выручка?', '', 1000);
    run = advance(run, 'Прибыль это выручка минус переменные минус постоянные затраты, первым проверю переменные затраты.', '', 1000);
    expect(currentTurn(run).id).toBe('weak_spot');
    const next = advance(run, '', currentTurn(run).options[0], 1000);
    expect(next.lastReply).toMatch(/маржа отличается/);
  });
});

describe('запрос данных', () => {
  it('говорит, каких срезов нет, и открывает то, что есть', () => {
    let run = active('strategy');
    run = { ...run, queue: run.queue.slice(plan(run.skeleton).findIndex(turn => turn.id === 'trust')) };
    const next = advance(run, 'Маржа по категориям товаров: выручка, доля возвратов, стоимость доставки на заказ, сравню вклад каждой', '', 1000);
    expect(next.dataNote).toMatch(/по категориям товаров/);
    expect(next.dataNote).toMatch(/по возвратам/);
    expect(next.opened).toContain('margin');
  });

  it('после второго промаха подсказывает, какие выгрузки есть', () => {
    let run = active('strategy');
    run = { ...run, queue: run.queue.slice(plan(run.skeleton).findIndex(turn => turn.id === 'trust')) };
    const first = advance(run, 'Покажите NPS по регионам', '', 1000);
    expect(first.requestError).toMatch(/по регионам/);
    expect(first.requestError).not.toMatch(/Из того, что есть/);
    const second = advance({ ...first, requestError: '' }, 'Покажите NPS по регионам', '', 1000);
    expect(second.requestError).toMatch(/Из того, что есть: маржа по группам/);
  });
});

describe('формулировки и варианты', () => {
  it('первый вопрос не перечисляет ответ', () => {
    for (const item of skeletons) {
      const first = plan(item)[0];
      if (first.options) continue;
      expect(first.prompt).not.toMatch(/за какой срок|какой бюджет|какая метрика главная|в какой стране/i);
    }
  });

  it('нет нелепых вариантов-пустышек', () => {
    for (const item of skeletons) {
      for (const turn of plan(item)) {
        for (const label of turn.optionLabels || []) expect(label).not.toMatch(/сотрудник|открывают приложение/i);
        if (Array.isArray(turn.options) && !turn.justify) expect(turn.options.length).toBeGreaterThanOrEqual(3);
      }
    }
  });

  it('переспрос после слабого ответа не выдаёт подсказку', () => {
    const run = active('strategy');
    const after = advance(advance(run, 'Растим операционную прибыль за год, уточню бюджет, срок и цель по прибыли.', '', 1000), 'не знаю, наверное выручка', '', 1000);
    const move = currentTurn(after);
    expect(move.kind).toBe('CLARIFY');
    expect(move.prompt).not.toBe(move.hint);
    expect(move.prompt).not.toMatch(/переменные затраты/);
  });
});

describe('реакция на ответ', () => {
  it('реагирует на выбор и запоминает версию кандидата', () => {
    let run = active('strategy');
    run = advance(run, 'Растим операционную прибыль за год, уточню бюджет, срок и цель по прибыли.', '', 1000);
    const next = advance(run, 'Прибыль это выручка минус переменные минус постоянные затраты. Первым проверю переменные: скорее всего течёт логистика и возвраты.', '', 1000);
    expect(next.lastReaction).toMatch(/Версию «течёт логистика и возвраты» запомню/);
    expect(next.map.some(entry => entry.label === 'Версия')).toBe(true);
  });

  it('длинная цитата в карте обрезается с многоточием', () => {
    const run = active('strategy');
    const long = `Растим операционную прибыль за год, уточню бюджет, срок и цель по прибыли. ${'Дополнительно проверю структуру затрат по группам клиентов. '.repeat(4)}`;
    const next = advance(run, long, '', 1000);
    expect(next.map[0].quote.endsWith('…')).toBe(true);
  });
});

it('вопрос с вариантами не повторяет правильный вариант', () => {
  const words = text => new Set(text.toLowerCase().match(/[а-яё]{5,}/g) || []);
  for (const item of skeletons) {
    for (const turn of plan(item)) {
      if (!Array.isArray(turn.options) || turn.justify) continue;
      const right = words(turn.optionLabels?.[0] || turn.options[0]);
      const shared = [...words(turn.prompt)].filter(word => right.has(word) && !['спросишь', 'команды'].includes(word));
      expect(shared.length, `${item.id}/${turn.id}: ${shared}`).toBeLessThanOrEqual(1);
    }
  }
});

it('условие начинается с продукта, а не с «отрасли», и проходит проверку сида', async () => {
  const { chooseSeed } = await import('./seeds.js');
  const { vi } = await import('vitest');
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  for (const item of skeletons) {
    for (let i = 0; i < 40; i += 1) {
      const seed = chooseSeed(item, []);
      expect(seed.intro).not.toMatch(/из отрасли/);
      expect(seed.intro.length).toBeLessThanOrEqual(220);
    }
  }
  expect(warn).not.toHaveBeenCalled();
  warn.mockRestore();
});
