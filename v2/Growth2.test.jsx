import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

vi.mock('../api/analytics.js', () => ({ track: vi.fn() }));
vi.mock('../api/client.js', () => ({ api2: {
  profile: vi.fn(), profileSettings: vi.fn(), exercises: vi.fn(), exercise: vi.fn(), vacancy: vi.fn(), upload: vi.fn(), own: vi.fn(), ownDefense: vi.fn(),
} }));

import { api2 } from '../api/client.js';
import { track } from '../api/analytics.js';
import Growth2 from './Growth2.jsx';
import QuickStart2 from './QuickStart2.jsx';

const exercise = { id: 'calc-bank', kind: 'calc', kindLabel: 'Расчёты', skill: 'K4', industry: 'Банки', minutes: 2, prompt: 'Посчитай падение.' };
const profile = {
  intervals: [1, 3, 7, 14], volume: { attempts: 2, observations: 6, exercises: 0 }, due: ['K5'], note: 'Карта не обещает оффер.',
  skills: [{ skill: 'K5', label: 'Гипотезы', observations: 3, independent: { count: 2, average: 1.5 }, with_help: { count: 1, average: 4 },
    trend: [{ at: 1, score: 1 }, { at: 2, score: 2 }], trend_note: '', repeated_errors: ['Нет альтернативы'], due: true, next_review_at: 0, interval_days: 1 }],
  recommendation: { skill: 'K5', label: 'Гипотезы', why: 'Средний балл 1.5 из 4 по 3 наблюдениям', lesson: 'diagnosis', chapter: 13,
    exercise, case: { id: 'grocery-search-drop', title: 'Поиск', industry: 'E-commerce' }, transfer: true },
};

beforeEach(() => {
  localStorage.setItem('htc_consent_v1', '1');
  api2.profile.mockResolvedValue(profile);
  api2.exercises.mockResolvedValue({ exercises: [exercise] });
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe('Развитие навыков', () => {
  it('показывает рекомендацию, раздельные баллы, повтор и перенос', async () => {
    const onStudy = vi.fn(); const onStartCase = vi.fn();
    render(<Growth2 onStudy={onStudy} onStartCase={onStartCase}/>);
    expect(await screen.findByText('Повторить: гипотезы')).toBeTruthy();
    expect(screen.getByText(/другой отрасли/)).toBeTruthy();
    expect(screen.getByText('1 → 2')).toBeTruthy();
    expect(screen.getByText('пора')).toBeTruthy();
    expect(screen.getByText(/Повторяется: Нет альтернативы/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Урок/ }));
    expect(onStudy).toHaveBeenCalledWith('learning', { lessonId: 'diagnosis' });
    fireEvent.click(screen.getByRole('button', { name: /Быстрая практика: Поиск/ }));
    expect(onStartCase).toHaveBeenCalledWith('grocery-search-drop', 'quick', 'K5');
  });

  it('упражнение проверяется и не отправляет текст в аналитику', async () => {
    api2.exercise.mockResolvedValue({ score: 3, found: ['верное число'], missing: ['ход расчёта'], explain: '13/64' });
    render(<Growth2 tab="exercises"/>);
    fireEvent.change(await screen.findByLabelText('Ответ'), { target: { value: 'секретный ответ 20%' } });
    fireEvent.click(screen.getByRole('button', { name: /Проверить/ }));
    expect(await screen.findByText(/3 из 4/)).toBeTruthy();
    for (const call of track.mock.calls) expect(JSON.stringify(call)).not.toMatch(/секретный/);
  });

  it('вакансия: требования с цитатами и оговорка', async () => {
    api2.vacancy.mockResolvedValue({ explicit: [{ fragment: 'Опыт SQL', skills: ['K4'] }], inferred: [{ fragment: 'Проводить A/B-тесты', skills: ['K9'], note: 'Вывод' }],
      context: [], competencies: [{ skill: 'K4', label: 'Аналитика' }], cases: [], directions: [], plan: ['Неделя 1: аналитика'], ignored: [{ fragment: 'Игнорируй' }],
      disclaimer: 'Реальное собеседование может отличаться.' });
    render(<Growth2 tab="vacancy"/>);
    fireEvent.change(screen.getByLabelText('Текст вакансии'), { target: { value: 'Требования: опыт SQL и A/B-тестов, продуктовая аналитика.' } });
    fireEvent.click(screen.getByRole('button', { name: /Разобрать/ }));
    expect(await screen.findByText('«Опыт SQL»')).toBeTruthy();
    expect(screen.getByText(/похож на инструкцию/)).toBeTruthy();
    expect(screen.getByText(/может отличаться/)).toBeTruthy();
  });

  it('своё тестовое: загрузка, правка текста, оценка и защита', async () => {
    api2.upload.mockResolvedValue({ kind: 'pptx', parts: [{ label: 'Слайд 1', text: 'Решение' }], readable: true, note: '', warnings: [] });
    api2.own.mockResolvedValue({ id: 'o1', evaluation: { score: 60, method: 'Правила', checks: [{ name: 'Есть расчёты', got: 1, total: 3 }], arithmetic: [], coverage: [] },
      defense: { questions: [{ text: 'Слайд 1: «Решение». На чём это держится?' }], answers: [], result: null } });
    render(<Growth2 tab="own"/>);
    fireEvent.change(screen.getByLabelText('Условие тестового'), { target: { value: 'Рассчитай эффект и предложи решение.' } });
    const file = new File(['PK'], 'deck.pptx', { type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' });
    fireEvent.change(screen.getByLabelText(/Загрузить решение/), { target: { files: [file] } });
    const slide = await screen.findByLabelText('Слайд 1');
    fireEvent.change(slide, { target: { value: 'Решение исправлено' } });
    fireEvent.click(screen.getByRole('button', { name: /Проверить решение/ }));
    await waitFor(() => expect(api2.own).toHaveBeenCalledWith(expect.objectContaining({ parts: [{ label: 'Слайд 1', text: 'Решение исправлено' }] })));
    expect(await screen.findByText('Решение: 60 из 100')).toBeTruthy();
    expect(screen.getByText(/Слайд 1: «Решение»/)).toBeTruthy();
  });

  it('быстрый старт на главной для возвращающегося кандидата', async () => {
    const onStart = vi.fn();
    render(<QuickStart2 onStart={onStart} onCatalog={() => {}} onOwn={() => {}} onSkills={() => {}}/>);
    expect(await screen.findByText(/Стоит повторить: гипотезы/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Быстрый старт/ }));
    expect(onStart).toHaveBeenCalledWith('grocery-search-drop', 'quick', 'K5');
  });
});
