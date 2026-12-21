import { describe, expect, it } from 'vitest';
import { extract, isJargonWithoutSubstance, remainingGap } from './meaning.js';

describe('Смысл ответа: обязательные примеры 3.2', () => {
  it('две самостоятельные гипотезы в одной фразе', () => {
    const m = extract('Новый ранжировщик опустил доступные товары, вторая версия — упали остатки.');
    expect(m.hypotheses.map(h => h.quote)).toEqual(['Новый ранжировщик опустил доступные товары', 'упали остатки.']);
  });

  it('условие пересмотра с интервалом названо; допустим вопрос про 0,1 п.п.', () => {
    const text = 'Если 95% интервал разницы конверсии целиком внутри ±0,1 п.п., отвергну существенный эффект ранжирования и проверю остатки.';
    const m = extract(text);
    expect(m.revisions).toHaveLength(1);
    expect(m.revisions[0].condition).toMatch(/95% интервал/);
    expect(m.revisions[0].action).toMatch(/^отвергну/);
    const gap = remainingGap('hypotheses', m);
    expect(gap.done).toMatch(/Условие пересмотра названо/);
    expect(gap.probe).toMatch(/0,1 п\.п\./);
    expect(gap.gap).toBeUndefined();
  });

  it('конкретные пороги и срок: «порог пока размытый» недопустим', () => {
    const m = extract('За 7 дней сравню тест с контролем. Цель — минимум 99% заказов с событием. При росте ошибок оплаты на 0,2 п.п. откатываю.');
    expect(m.thresholds.map(t => [t.value, t.unit])).toEqual([[99, 'pct'], [0.2, 'pp']]);
    expect(m.deadlines[0].value).toMatch(/7 дней/);
    expect(m.guardrails.length).toBeGreaterThan(0);
    expect(m.comparisons.length).toBeGreaterThan(0);
    const gap = remainingGap('metrics', m);
    expect(gap.gap).toBeUndefined();
    expect(gap.done).toMatch(/Пороги конкретные/);
    expect(gap.probe).toMatch(/порог|выборк/);
  });

  it('слабый ответ получает одно направленное уточнение', () => {
    const gap = remainingGap('metrics', extract('Посмотрю метрики.'));
    expect(gap.gap).toBe('Какой порог будет означать успех?');
  });

  it('длинный ответ из терминов без решения распознаётся', () => {
    const m = extract('Определяю North Star и дерево метрик через JTBD и CJM, смотрю retention по когортам, LTV/CAC, считаю MDE и p-value, data-driven подход.');
    expect(isJargonWithoutSubstance(m)).toBe(true);
  });

  it('данные и проверка уже названы — не повторяем совет, признаём', () => {
    const m = extract('Покажите заказы по журналу платежей. Сравню их с аналитикой по группе C за две недели.');
    expect(remainingGap('data', m).done).toBe('Данные и проверка названы.');
  });

  it('вопрос отличается от утверждения, смысл не сокращается до первого предложения', () => {
    const m = extract('Сравнимы ли недели? Предлагаю откатить сортировку в C. Если конверсия не вернётся за 3 дня, проверю остатки.');
    expect(m.questions).toHaveLength(1);
    expect(m.decisions).toHaveLength(1);
    expect(m.revisions).toHaveLength(1);
    expect(m.deadlines[0].value).toMatch(/3 дня/);
  });

  it('учитывает сказанное раньше', () => {
    const history = [{ id: 'test', answer: 'Если журнал покажет стабильные заказы, откажусь от версии про сортировку.' }];
    expect(remainingGap('hypotheses', extract('Буду смотреть.'), history).done).toMatch(/Условие пересмотра названо/);
  });
});
