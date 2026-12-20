import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

vi.mock('./progress.js', async original => {
  const actual = await original();
  return {
    ...actual,
    summarize: () => ({ total: 4, average: 88, scores: [66, 83, 98, 97], skills: [], skillRuns: 4,
      weakest: { id: 'choice', label: 'Выбор и приоритет', percent: 67 } }),
  };
});
vi.mock('../api/analytics.js', () => ({ track: vi.fn() }));
afterEach(cleanup);

it('рядом с рекомендованным собесом даёт урок на слабый навык', async () => {
  const { default: Home } = await import('./Home.jsx');
  const onStudy = vi.fn();
  render(<Home onStart={vi.fn()} onStudy={onStudy}/>);
  expect(screen.getByText(/Слабое место по последним собесам: выбор и приоритет/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: /урок «Выбор и его цена»/ }));
  expect(onStudy).toHaveBeenCalledWith('prioritization');
});

it('Учёба показывает слабый навык с собесов и открывает уроки опытным', async () => {
  const { default: LearningPath } = await import('../learning/LearningPath.jsx');
  localStorage.clear();
  render(<LearningPath onOpenCases={vi.fn()}/>);
  expect(screen.getByText(/Слабее всего на собесах: выбор и приоритет · 67%/)).toBeTruthy();
  expect(screen.getByRole('button', { name: /Дерево метрик/ }).disabled).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: /Открыть урок/ }));
  expect(screen.getByRole('heading', { name: 'Выбор и его цена' })).toBeTruthy();
});
