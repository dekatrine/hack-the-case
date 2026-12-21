import { describe, expect, it } from 'vitest';
import { legacyNarrative, narrativeFor, narrativeProblems } from './narrative.js';

describe('Легенда вместо шаблонного брифинга (C04a, T11)', () => {
  it('собирает цельный текст из старых полей', () => {
    const text = legacyNarrative('**Продукт** оптимизация процесса открытия инвестиционных счетов\n\n**Для кого** Клиенты банка.\n\nМесяц назад из 100 клиентов 64 доходили до подписания. Сейчас — 51.');
    expect(text[0]).toBe('Т');
    expect(text).not.toMatch(/Продукт:|Для кого|\*\*/);
    expect(text).toContain('Оптимизация процесса открытия');
    expect(text).toContain('64');
    expect(text.trim().endsWith('?')).toBe(true);
    expect(narrativeProblems(text)).toEqual([]);
  });

  it('берёт легенду модели только если она прошла проверку', () => {
    expect(narrativeFor({ narrative: 'Продукт: банк\nЗадача: рост', intro: '**Продукт** Банк.' })).toMatch(/^Ты продакт-менеджер/);
    const good = 'Ты отвечаешь за открытие счетов.\n\nСейчас 51 из 100. Что будешь делать?';
    expect(narrativeFor({ narrative: good, intro: '' })).toBe(good);
  });
});
