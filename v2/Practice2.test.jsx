import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

vi.mock('../api/analytics.js', () => ({ track: vi.fn() }));
vi.mock('../api/client.js', () => ({ api2: {
  cases: vi.fn(), start: vi.fn(), attempt: vi.fn(), turn: vi.fn(), finish: vi.fn(), retry: vi.fn(),
  attempts: vi.fn(), industries: vi.fn(), generate: vi.fn(), shared: vi.fn(),
} }));

import { api2 } from '../api/client.js';
import { track } from '../api/analytics.js';
import Practice2 from './Practice2.jsx';

const narrative = 'Ты продакт в онлайн-школе.\n\nЗа квартал 18,56% оплатили второй урок.\n\nС чего начнёшь?';
const caseCard = { id: 'school', title: 'Почему ученики не возвращаются', industry: 'Образование', company: '', minutes: 30,
  source: { kind: 'author', label: 'Авторский кейс' }, skillLabels: ['Аналитика', 'Гипотезы'], brief: { narrative },
  types: ['diagnostics'], grades: ['junior', 'middle', 'senior'],
  openFacts: [{ id: 'F_base', title: 'Вторые оплаты', text: '928 из 5 000', source: 'Аналитика' }] };
const bankCard = { ...caseCard, id: 'bank', title: 'Клиенты не доходят до подписания', industry: 'Банк', types: ['experiment'], minutes: 40 };
const base = {
  materials: [], rubric: [], settings: { hints: true }, hints: 0, deadline: null, learning: null, learningLog: [], draft: '', defense: null, id: 'a1', case: caseCard, mode: 'interview', grade: 'middle', status: 'active', turns: [], revealed: [], map: [], events: [], retries: [], evaluation: null };
const fact = { id: 'F_funnel', title: 'Путь до второй оплаты', source: 'Аналитика', columns: ['Шаг', 'Было', 'Стало'], rows: [['Прошли урок', 4800, 5000]] };
const turn = { id: 1, text: '1. Напомнить.\n2. Бронь.', labels: ['Напомнить.', 'Бронь.'], reply: { turn: 1, items: [{ kind: 'fact', fact }], followup: { id: 'hypothesis', text: 'Какая у тебя версия причины?' } } };
const evaluation = {
  version: { rubric: '2.0', source: 'local' }, total: 62.5, coverage: 80, preliminary: false, label: '', hints: 0, grade: 'middle',
  duration_ms: 600000, completeness: '1 ходов', strengths: [],
  criteria: [{ criterion_id: 'K5', label: 'Гипотезы', status: 'observed', score: 1, weight: 0.15, evidence_quotes: [{ turn_id: 1, quote: '1. Напомнить.' }], gap: 'Нет альтернативы', improvement: 'Назови другое объяснение' },
             { criterion_id: 'K9', label: 'Эксперименты', status: 'not_observed', score: null, weight: 0.05, evidence_quotes: [], gap: '', improvement: '' }],
  main_error: { criterion_id: 'K5', label: 'Гипотезы', gap: 'Нет альтернативы', evidence: [{ turn_id: 1, quote: '1. Напомнить.' }], consequence: 'Можно уйти не туда.', question: 'Какое другое объяснение возможно?' },
  learning: { K5: { lesson: 'diagnosis', chapter: 13 } }, strong_approach: 'Сильный подход', mechanism: 'Причина', calculations: [], simulations: [],
};

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('htc_consent_v1', '1');
  api2.cases.mockResolvedValue({ cases: [caseCard, bankCard] });
  api2.attempts.mockResolvedValue({ attempts: [] });
  api2.industries.mockResolvedValue({ industries: [{ name: 'Финтех', contexts: 8, left: 24 }] });
  api2.start.mockResolvedValue(base);
  api2.turn.mockResolvedValue({ reply: turn.reply, attempt: { ...base, turns: [turn], revealed: [fact], map: [{ kind: 'Инициатива', text: 'Бронь.', turn: 1 }] } });
  api2.finish.mockResolvedValue({ ...base, status: 'finished', turns: [turn], evaluation });
  api2.retry.mockResolvedValue({ retry: { criterion_id: 'K5', before: { score: 1 }, after: { score: 3 }, improved: true, delta: 2, fixed: 'Нет альтернативы', remaining: '', new_contradictions: [], original_total_unchanged: 62.5 },
    attempt: { ...base, status: 'finished', turns: [turn], evaluation, retries: [{ criterion_id: 'K5', before: { score: 1 }, after: { score: 3 }, improved: true, delta: 2, fixed: 'Нет альтернативы', remaining: '', new_contradictions: [], original_total_unchanged: 62.5 }] } });
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe('Каталог 2.0', () => {
  it('фильтрует по типу и времени, показывает статус и лучший результат', async () => {
    api2.attempts.mockResolvedValue({ attempts: [{ id: 'old', caseId: 'school', status: 'finished', total: 71.3, turns: 6, title: 'Школа' }] });
    render(<Practice2/>);
    expect(await screen.findByText(/лучший результат 71,3 из 100/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Тип задачи'), { target: { value: 'experiment' } });
    expect(screen.queryByRole('button', { name: /Почему ученики/ })).toBeNull();
    expect(screen.getByRole('button', { name: /Клиенты не доходят/ })).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Время'), { target: { value: 'short' } });
    expect(screen.getByText('Под эти фильтры кейсов нет.')).toBeTruthy();
  });

  it('новый сценарий: генерирует и стартует, при исчерпании предлагает осознанный повтор', async () => {
    api2.generate.mockResolvedValueOnce({ exhausted: true, message: 'Новые сценарии в этой отрасли закончились.' })
      .mockResolvedValueOnce({ case: { ...caseCard, id: 'gen-1' }, generated: true });
    render(<Practice2/>);
    fireEvent.change(await screen.findByLabelText('Отрасль нового сценария'), { target: { value: 'Финтех' } });
    fireEvent.click(screen.getByRole('button', { name: /Новый кейс/ }));
    expect(await screen.findByText(/закончились/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Повторить знакомый контекст/ }));
    await waitFor(() => expect(api2.start).toHaveBeenCalledWith(expect.objectContaining({ caseId: 'gen-1', mode: 'interview', grade: 'middle' })));
    expect(api2.generate.mock.calls[1][0]).toEqual({ industry: 'Финтех', repeat: true });
  });

  it('продолжить сохранённую попытку', async () => {
    api2.attempts.mockResolvedValue({ attempts: [{ id: 'a1', caseId: 'school', status: 'active', total: null, turns: 2, title: 'Школа' }] });
    api2.attempt.mockResolvedValue({ ...base, turns: [turn] });
    render(<Practice2/>);
    const block = await screen.findByRole('region', { name: 'Продолжить' });
    fireEvent.click(within(block).getByRole('button', { name: /Школа/ }));
    expect(await screen.findByText('Какая у тебя версия причины?')).toBeTruthy();
  });

  it('публичная ссылка показывает только условие', async () => {
    api2.shared.mockResolvedValue(caseCard);
    render(<Practice2 attemptId="share:school"/>);
    expect(await screen.findByText('С чего начнёшь?')).toBeTruthy();
    expect(screen.queryByText(/Карта решений/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Решить этот кейс/ }));
    await waitFor(() => expect(api2.start).toHaveBeenCalledWith(expect.objectContaining({ caseId: 'school', mode: 'interview', grade: 'middle' })));
  });
});

describe('Кейсы 2.0', () => {
  it('проходит путь: каталог → легенда → ответ списком → условие без потери черновика → разбор → исправление', async () => {
    const onStudy = vi.fn();
    render(<Practice2 onStudy={onStudy}/>);
    fireEvent.click(await screen.findByRole('button', { name: /Почему ученики не возвращаются/ }));

    expect(api2.start).toHaveBeenCalledWith(expect.objectContaining({ caseId: 'school', mode: 'interview', grade: 'middle' }));
    // Легенда целиком, абзацами, без полей
    const opening = await screen.findByText('С чего начнёшь?');
    expect(opening.closest('.p2-narrative').querySelectorAll('p')).toHaveLength(3);
    expect(screen.queryByText(/Продукт:/)).toBeNull();

    const box = screen.getByLabelText('Твой ответ');
    fireEvent.change(box, { target: { value: '1. Напомнить.\n2. Бронь.' } });
    fireEvent.click(screen.getByRole('button', { name: /Ответить/ }));
    expect(await screen.findByRole('table', { name: 'Путь до второй оплаты' })).toBeTruthy();
    expect(screen.getByText('Какая у тебя версия причины?')).toBeTruthy();
    expect(api2.turn.mock.calls[0][2]).toBe('a1-1');
    expect(screen.getByText((_, el) => el?.tagName === 'P' && el.textContent === '1. Напомнить.\n2. Бронь.')).toBeTruthy();

    fireEvent.change(screen.getByLabelText('Твой ответ'), { target: { value: 'Черновик версии' } });
    fireEvent.click(screen.getByRole('button', { name: /Условие/ }));
    const drawer = screen.getByRole('dialog', { name: 'Условие кейса' });
    expect(within(drawer).getByText('Ты продакт в онлайн-школе.')).toBeTruthy();
    fireEvent.click(within(drawer).getByRole('button', { name: 'Закрыть условие' }));
    expect(screen.getByLabelText('Твой ответ').value).toBe('Черновик версии');
    expect(localStorage.getItem('htc2_draft_a1')).toBe('Черновик версии');

    fireEvent.click(screen.getByRole('button', { name: /Завершить и получить разбор/ }));
    expect(await screen.findByText('Разбор')).toBeTruthy();
    expect(screen.getByText('62,5')).toBeTruthy();
    expect(screen.getByText(/не проявлен/)).toBeTruthy();
    expect(screen.getByText(/Главное, что стоит исправить/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Исправленный ответ'), { target: { value: 'Альтернатива — цена' } });
    fireEvent.click(screen.getByRole('button', { name: /Проверить исправление/ }));
    expect(await screen.findByText(/1 → 3 из 4/)).toBeTruthy();
    expect(screen.getByText(/Итог исходной попытки не меняется/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Урок по навыку/ }));
    expect(onStudy).toHaveBeenCalledWith('learning', { lessonId: 'diagnosis' });
    const events = track.mock.calls.map(c => c[0]);
    for (const name of ['case_catalog_opened', 'case_started', 'interview_answer_submitted', 'case_data_revealed', 'case_brief_opened', 'evaluation_completed', 'retry_submitted', 'retry_improved', 'theory_opened']) {
      expect(events).toContain(name);
    }
    for (const call of track.mock.calls) expect(JSON.stringify(call[1] || {})).not.toMatch(/Напомнить|Черновик|Альтернатива/);
  });

  it('без согласия события 2.0 не отправляются', async () => {
    localStorage.removeItem('htc_consent_v1');
    render(<Practice2/>);
    await screen.findByRole('button', { name: /Почему ученики не возвращаются/ });
    expect(track).not.toHaveBeenCalled();
  });

  it('сохраняет ответ при обрыве связи и не создаёт второй ход', async () => {
    api2.turn.mockRejectedValueOnce(new Error('Сеть недоступна.'));
    render(<Practice2/>);
    fireEvent.click(await screen.findByRole('button', { name: /Почему ученики/ }));
    await screen.findByText('С чего начнёшь?');
    fireEvent.change(screen.getByLabelText('Твой ответ'), { target: { value: 'Покажите воронку?' } });
    fireEvent.click(screen.getByRole('button', { name: /Ответить/ }));
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByLabelText('Твой ответ').value).toBe('Покажите воронку?');
    fireEvent.click(screen.getByRole('button', { name: /Ответить/ }));
    await waitFor(() => expect(api2.turn).toHaveBeenCalledTimes(2));
    expect(api2.turn.mock.calls[0][2]).toBe(api2.turn.mock.calls[1][2]);
  });

  it('восстанавливает попытку и черновик после перезагрузки', async () => {
    localStorage.setItem('htc2_draft_a1', 'Недописанный ответ');
    api2.attempt.mockResolvedValue({ ...base, turns: [turn] });
    render(<Practice2 attemptId="a1"/>);
    expect(await screen.findByText('Какая у тебя версия причины?')).toBeTruthy();
    expect(screen.getByLabelText('Твой ответ').value).toBe('Недописанный ответ');
  });
});
