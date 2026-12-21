import { describe, expect, it } from 'vitest';
import { analyzeShift, checkClaims, choiceConflict, extractClaims, groupMentions, recovered, round } from './numbers.js';

// Регрессионный кейс: доставка продуктов за 30 минут, 4,21% → 3,82%
const groups = ['Группа A', 'Группа B', 'Группа C'];
const numbers = { shares: [40, 34, 26], base: [4, 4.5, 4.15], rates: [4, 4.5, 2.65] };

describe('Расчёты регрессионного кейса', () => {
  it('взвешенные значения, вклад C, относительное падение, возврат после исправления', () => {
    const a = analyzeShift(numbers);
    expect(round(a.before, 3)).toBe(4.209);
    expect(round(a.after, 3)).toBe(3.819);
    expect(round(a.groups[2].contribution, 2)).toBe(-0.39);
    expect(round(a.relativeDrop, 1)).toBe(9.3);
    expect(round(a.change, 3)).toBe(-0.39);
    const fixed = 4.1778;
    expect(Math.round(recovered(a.before, a.after, fixed))).toBe(92);
  });
});

describe('Привязка чисел к группам', () => {
  const answer = 'Группа C с долей 26% просела на 1,5 п.п., вклад −0,39 п.п. объясняет весь спад при стабильных долях. Проверю изменение позиций в выдаче';

  it('ответ кандидата из аудита проходит без ошибки и ничего не приписывает A', () => {
    const result = checkClaims(answer, groups, numbers);
    expect(result.issues).toEqual([]);
    expect(result.verified.map(v => v.what)).toEqual(expect.arrayContaining(['доля', 'изменение', 'вклад']));
    expect(extractClaims(answer, groups).every(c => c.group === 2)).toBe(true);
  });

  it('кириллическая С, точка в дробях, дефис вместо минуса', () => {
    const r = checkClaims('Группа С с долей 26% просела на 1.5 п.п., вклад -0.39 п.п.', groups, numbers);
    expect(r.issues).toEqual([]);
    expect(r.verified).toHaveLength(3);
  });

  it('«У A доля 26%» — ошибка про A', () => {
    const r = checkClaims('У A доля 26%.', groups, numbers);
    expect(r.issues).toHaveLength(1);
    expect(r.issues[0].message).toContain('«Группа A» доля 40%');
  });

  it('«Конверсия C упала на 1,5%» при абсолютном изменении — путаница единиц', () => {
    const r = checkClaims('Конверсия C упала на 1,5%.', groups, numbers);
    expect(r.issues).toHaveLength(1);
    expect(r.issues[0].unitMismatch).toBe(true);
    expect(r.issues[0].message).toMatch(/процентные пункты.*36,1%/);
  });

  it('относительное падение в процентах засчитывается', () => {
    expect(checkClaims('Конверсия C упала на 36%.', groups, numbers).issues).toEqual([]);
  });

  it('число без названной группы не приписывается A', () => {
    const r = checkClaims('Самая большая просадка на 1,5 п.п. и доля 26%.', groups, numbers);
    expect(r.issues).toEqual([]);
    expect(extractClaims('Самая большая просадка на 1,5 п.п. и доля 26%.', groups).every(c => c.group === null)).toBe(true);
  });

  it('неверный вклад объясняется расчётом', () => {
    const r = checkClaims('Вклад группы C −1,5 п.п.', groups, numbers);
    expect(r.issues[0].message).toContain('0,26 × (2,65 − 4,15) = −0,39');
  });

  it('предлоги «С», «В», «А» и A/B-тест не считаются группами', () => {
    expect(groupMentions('С учётом этого В выдаче. А/Б и A/B-тест', groups)).toEqual([]);
    expect(groupMentions('у С доля, C объясняет, в группе В', groups).map(m => m.letter)).toEqual(['C', 'C', 'B']);
    expect(groupMentions('Выберу группу с наибольшим вкладом', groups)).toEqual([]);
    expect(groupMentions('Группа С с долей 26%', groups).map(m => m.letter)).toEqual(['C']);
  });

  it('выбор в интерфейсе расходится с текстом — уточняем', () => {
    expect(choiceConflict('Группа A', 'Беру C: она просела на 1,5 п.п.', groups)).toMatch(/Какую группу берёшь/);
    expect(choiceConflict('Группа C', 'Беру C: она просела на 1,5 п.п.', groups)).toBeNull();
  });
});
