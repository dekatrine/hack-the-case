import { describe, expect, it } from 'vitest';
import { parseRoute, routePath } from './route.js';

describe('адреса экранов', () => {
  const states = [
    { screen: 'home' }, { screen: 'progress' }, { screen: 'library', tab: 'self' }, { screen: 'library', tab: 'history' },
    { screen: 'interviews', runId: null }, { screen: 'interviews', runId: 'a1b2-c3' }, { screen: 'generate' },
    { screen: 'solve', caseId: 'case-7' }, { screen: 'review', caseId: 'case-7' },
    { screen: 'learning' }, { screen: 'theory' }, { screen: 'cards' },
  ];
  it('адрес и обратно дают тот же экран', () => {
    for (const state of states) {
      const parsed = parseRoute(routePath(state));
      expect(parsed.screen).toBe(state.screen);
      if (state.tab) expect(parsed.tab).toBe(state.tab);
      if (state.caseId) expect(parsed.caseId).toBe(state.caseId);
      if (state.runId) expect(parsed.runId).toBe(state.runId);
    }
  });
  it('неизвестный адрес ведёт на главную', () => {
    expect(parseRoute('/что-то/непонятное').screen).toBe('home');
    expect(parseRoute('/case').screen).toBe('home');
  });
});
it('настройка нового собеса имеет свой адрес', () => {
  expect(routePath({ screen: 'interviews', runId: 'new' })).toBe('/interview/new');
  expect(parseRoute('/interview/new')).toEqual({ screen: 'interviews', runId: 'new' });
});
