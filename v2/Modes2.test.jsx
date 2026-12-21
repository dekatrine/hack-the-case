import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

vi.mock('../api/analytics.js', () => ({ track: vi.fn() }));
vi.mock('../api/client.js', () => ({ api2: {
  cases: vi.fn(), start: vi.fn(), attempt: vi.fn(), turn: vi.fn(), finish: vi.fn(), retry: vi.fn(), attempts: vi.fn(),
  industries: vi.fn(), generate: vi.fn(), shared: vi.fn(), hint: vi.fn(), material: vi.fn(), draft: vi.fn(), learn: vi.fn(),
  defense: vi.fn(), defenseAnswer: vi.fn(),
} }));

import { api2 } from '../api/client.js';
import { track } from '../api/analytics.js';
import Practice2 from './Practice2.jsx';
import { Countdown } from './Modes2.jsx';

const caseCard = { id: 'school', title: 'Почему ученики не возвращаются', industry: 'Образование', company: '', minutes: 30, types: ['diagnostics'],
  grades: ['junior', 'middle', 'senior'], source: { kind: 'author', label: 'Авторский кейс' }, skillLabels: ['Метрики'],
  brief: { narrative: 'Ты продакт.\n\nС чего начнёшь?' }, openFacts: [] };
const base = { id: 'q1', case: caseCard, grade: 'middle', status: 'active', turns: [], revealed: [], map: [], events: [], retries: [], evaluation: null,
  materials: [], rubric: [{ id: 'K8', label: 'Метрики', required: true }], settings: { hints: true }, hints: 0, deadline: null,
  learning: null, learningLog: [], draft: '', defense: null };
const evaluation = { version: { rubric: '2.0', source: 'local' }, total: 87.5, coverage: 100, preliminary: false, label: '', hints: 0, grade: 'middle',
  duration_ms: 120000, completeness: '1 ход', strengths: [], main_error: null, learning: {}, strong_approach: '', mechanism: '',
  criteria: [{ criterion_id: 'K8', label: 'Метрики', status: 'observed', score: 4, weight: 1, evidence_quotes: [] },
             { criterion_id: 'K4', label: 'Аналитика', status: 'not_required', score: null, weight: 0, evidence_quotes: [], note: 'В быстрой практике проверяется один навык' }] };

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('htc_consent_v1', '1');
  api2.cases.mockResolvedValue({ cases: [caseCard] });
  api2.attempts.mockResolvedValue({ attempts: [] });
  api2.industries.mockResolvedValue({ industries: [] });
});
afterEach(() => { cleanup(); vi.clearAllMocks(); vi.useRealTimers(); });

async function pickMode(name) {
  fireEvent.click(await screen.findByRole('button', { name: new RegExp(name) }));
  fireEvent.click(screen.getByRole('button', { name: /Почему ученики/ }));
}

describe('Режимы 2.0', () => {
  it('быстрая практика: вопрос, один ответ, сразу разбор одного навыка', async () => {
    api2.start.mockResolvedValue({ ...base, mode: 'quick', focus: 'K8', quick: { question: 'По какой метрике решишь, что изменение удачное?', facts: [] } });
    api2.turn.mockResolvedValue({ reply: { turn: 1, items: [], followup: null }, attempt: { ...base, mode: 'quick', quick: { question: 'q', facts: [] }, turns: [{ id: 1, text: 'Доля +3 п.п.', reply: { items: [] } }] } });
    api2.finish.mockResolvedValue({ ...base, mode: 'quick', status: 'finished', evaluation });
    render(<Practice2/>);
    await pickMode('Быстрая практика');
    await waitFor(() => expect(api2.start).toHaveBeenCalledWith(expect.objectContaining({ mode: 'quick' })));
    expect(await screen.findByText('По какой метрике решишь, что изменение удачное?')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Твой ответ'), { target: { value: 'Доля +3 п.п.' } });
    fireEvent.click(screen.getByRole('button', { name: /Проверить ответ/ }));
    expect(await screen.findByText('Разбор')).toBeTruthy();
    expect(api2.finish).toHaveBeenCalledWith('q1', 'done');
    expect(screen.getByText('не требуется')).toBeTruthy();
  });

  it('обучение: неверный выбор с объяснением, повтор, итог', async () => {
    const steps = [{ id: 'cause', question: 'Какая версия лучше объясняет данные?', options: [{ id: 'mechanism', text: 'Нет вечерних слотов.' }, { id: 'price', text: 'Дорого.' }] }];
    const learning = { ...base, mode: 'learning', learning: steps };
    api2.start.mockResolvedValue(learning);
    api2.learn.mockResolvedValueOnce({ result: {}, attempt: { ...learning, learningLog: [{ step: 'cause', option: 'price', correct: false, consequence: 'Цена не менялась.', explanation: 'Факт против.' }] } })
      .mockResolvedValueOnce({ result: {}, attempt: { ...learning, learningLog: [{ step: 'cause', option: 'price', correct: false, consequence: 'Цена не менялась.', explanation: 'Факт против.' }, { step: 'cause', option: 'mechanism', correct: true, consequence: 'Подтверждается.', explanation: 'Объясняет данные.' }] } });
    render(<Practice2/>);
    await pickMode('Обучение');
    fireEvent.click(await screen.findByRole('button', { name: /Дорого/ }));
    expect(await screen.findByText(/Цена не менялась/)).toBeTruthy();
    expect(screen.getByText('Попробуй ещё раз.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Нет вечерних слотов/ }));
    expect(await screen.findByText('Обучение пройдено')).toBeTruthy();
    expect(screen.getByText(/С первой попытки верно 0 из 1/)).toBeTruthy();
  });

  it('тестовое: черновик сохраняется, решение сдаётся, защита ссылается на тезис', async () => {
    const th = { ...base, mode: 'takehome', materials: [{ id: 'F_price', title: 'Цена', opened: false }] };
    api2.start.mockResolvedValue(th);
    api2.draft.mockResolvedValue({ saved: true });
    api2.material.mockResolvedValue({ fact: { id: 'F_price', title: 'Цена', text: 'Урок 1 600 ₽' }, attempt: { ...th, materials: [{ id: 'F_price', title: 'Цена', opened: true }] } });
    api2.turn.mockResolvedValue({ reply: { turn: 1, items: [], followup: null }, attempt: { ...th, turns: [{ id: 1, text: 'Решение', reply: { items: [] } }] } });
    const done = { ...th, status: 'finished', evaluation };
    api2.finish.mockResolvedValue(done);
    api2.defense.mockResolvedValue({ ...done, defense: { questions: [{ criterion_id: 'K8', text: 'Ты пишешь: «Решение». Какой порог успеха?', quote: { turn_id: 1, quote: 'Решение' } }], answers: [], result: null } });
    render(<Practice2/>);
    await pickMode('Тестовое');
    fireEvent.click(await screen.findByRole('button', { name: /Цена/ }));
    expect(await screen.findByText('Урок 1 600 ₽')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Решение'), { target: { value: 'Решение' } });
    await waitFor(() => expect(api2.draft).toHaveBeenCalledWith('q1', 'Решение'), { timeout: 2000 });
    fireEvent.click(screen.getByRole('button', { name: /Сдать решение/ }));
    expect(await screen.findByText('Разбор')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Начать защиту/ }));
    expect(await screen.findByText(/Ты пишешь: «Решение»/)).toBeTruthy();
  });

  it('подсказка учитывается и показывается', async () => {
    api2.start.mockResolvedValue({ ...base, mode: 'interview' });
    api2.hint.mockResolvedValue({ hint: 'Начни с пути пользователя.', attempt: { ...base, mode: 'interview', hints: 1 } });
    render(<Practice2/>);
    await pickMode('Собеседование');
    fireEvent.click(await screen.findByRole('button', { name: /Подсказка/ }));
    expect(await screen.findByText(/Начни с пути пользователя/)).toBeTruthy();
    expect(screen.getByRole('button', { name: /Подсказка \(1\)/ })).toBeTruthy();
    expect(track.mock.calls.map(c => c[0])).toContain('interview_hint_used');
  });

  it('таймер вызывает завершение по времени один раз', () => {
    vi.useFakeTimers();
    const onExpire = vi.fn();
    render(<Countdown deadline={Date.now() + 2000} onExpire={onExpire}/>);
    act(() => { vi.advanceTimersByTime(5000); });
    expect(onExpire).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('timer').textContent).toContain('0:00');
  });
});
