import { describe, expect, it } from 'vitest';
import { mergeValue } from './sync.js';

describe('слияние прогресса с двух устройств', () => {
  it('кейсы объединяются по id, побеждает более новая версия', () => {
    const local = JSON.stringify([{ id: 'a', title: 'A старый', updatedAt: '2026-11-01T10:00:00Z' }, { id: 'b', title: 'Б', updatedAt: '2026-11-02T10:00:00Z' }]);
    const remote = JSON.stringify([{ id: 'a', title: 'A новый', updatedAt: '2026-11-05T10:00:00Z' }, { id: 'c', title: 'В', updatedAt: '2026-11-03T10:00:00Z' }]);
    const merged = JSON.parse(mergeValue('htc_mvp_cases_v1', local, remote));
    expect(merged.map(item => item.id)).toEqual(['a', 'c', 'b']);
    expect(merged[0].title).toBe('A новый');
  });
  it('сохранённая теория объединяется, остальное берётся с сервера', () => {
    expect(JSON.parse(mergeValue('htc_saved_theory_v1', '["x"]', '["y","x"]'))).toEqual(['x', 'y']);
    expect(mergeValue('htc_onboarding_v1', '{"a":1}', '{"a":2}')).toBe('{"a":2}');
    expect(mergeValue('htc_onboarding_v1', null, '{"a":2}')).toBe('{"a":2}');
  });
});
