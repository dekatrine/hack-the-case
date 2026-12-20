import { describe, expect, it } from 'vitest';
import { advance } from './engine.js';
import { applyLiveReply, configuredReviewPayload, liveReplyPayload, revealedSlices } from './configured.js';

function run() {
  const graph = {
    goal: { id: 'goal', phase: '1', kind: 'ASK', prompt: 'Какую метрику меняем?', label: 'Какую метрику меняем?', nextStepId: 'assumption' },
    assumption: { id: 'assumption', phase: '1', kind: 'ASK', prompt: 'Какое допущение главное?', label: 'Какое допущение главное?', nextStepId: 'read' },
    read: { id: 'read', phase: '2', kind: 'DATA', prompt: 'Что видно в воронке?', label: 'Что видно в воронке?', caseEvidence: 'Корзина 40%, оплата 22%', nextStepId: 'variant_final' },
    variant_final: { id: 'variant_final', phase: '3', kind: 'DEMAND', prompt: 'Что запускаешь?', label: 'Что запускаешь?' },
  };
  return {
    id: 'r1', configured: { graph }, skeleton: { id: 'configured', phases: [{ id: '1' }, { id: '2' }, { id: '3' }] },
    seed: { intro: 'Новые покупатели редко делают первый заказ.', profile: 'Марина Орлова', groups: [], scenes: {}, clues: [] },
    settings: { interviewType: 'product_sense' },
    queue: [graph.goal], history: [], map: [], opened: [], hints: {}, clarified: [],
    choice: '', draft: '', elapsed: 0, status: 'active', updatedAt: 0, createdAt: 0,
  };
}

const silent = { reaction: '', answers: [], reveal: [], newFacts: [], probe: '', covered: false };

describe('живой интервьюер в ИИ-собесе', () => {
  it('отдаёт модели вопрос, ответ, следующий вопрос и комнату данных', () => {
    const before = run();
    const after = advance(before, 'Долю новых с первым заказом. Есть воронка?', '', 1000);
    const payload = liveReplyPayload(before, before.queue[0], after);
    expect(payload.question).toBe('Какую метрику меняем?');
    expect(payload.nextQuestion).toBe('Какое допущение главное?');
    expect(payload.dataRoom.map(item => item.id)).toEqual(['read']);
    expect(payload.opened).toEqual([]);
  });

  it('показывает ответ, реакцию и данные, которые кандидат попросил раньше времени', () => {
    const before = run();
    const after = advance(before, 'Долю новых с первым заказом. Есть воронка?', '', 1000);
    const patched = applyLiveReply(after, before.queue[0], 'assumption', {
      ...silent, reaction: 'Метрика понятная.', answers: ['Да, держи воронку.'], reveal: ['read'], newFacts: ['Новых 30% заказов'],
    });
    expect(patched.lastReaction).toBe('Метрика понятная.');
    expect(patched.answers).toEqual(['Да, держи воронку.']);
    expect(revealedSlices(patched).map(step => step.id)).toEqual(['read']);
    expect(patched.lastRevealed).toEqual(['read']);
    expect(patched.facts).toEqual(['Новых 30% заказов']);
    expect(configuredReviewPayload({ ...patched, history: patched.history }).caseText).toContain('Новых 30% заказов');
  });

  it('задаёт одно уточнение на фазу, а потом возвращается к маршруту', () => {
    const before = run();
    const after = advance(before, 'Посмотрю метрики', '', 1000);
    const patched = applyLiveReply(after, before.queue[0], 'assumption', { ...silent, probe: 'Какую именно метрику?' });
    expect(patched.queue[0]).toMatchObject({ kind: 'CLARIFY', prompt: 'Какую именно метрику?', nextStepId: 'assumption' });
    const answered = advance(patched, 'Долю новых с первым заказом за 7 дней', '', 1000);
    expect(answered.queue[0].id).toBe('assumption');
    const again = applyLiveReply(answered, patched.queue[0], 'assumption', { ...silent, probe: 'А порог?' });
    expect(again.queue[0].id).toBe('assumption');
  });

  it('пропускает вопрос, на который кандидат уже ответил, но не вопрос с данными', () => {
    const before = run();
    const after = advance(before, 'Метрика - первый заказ за 7 дней, главное допущение - мешает оформление', '', 1000);
    const skipped = applyLiveReply(after, before.queue[0], 'assumption', { ...silent, covered: true });
    expect(skipped.queue[0].id).toBe('read');
    expect(skipped.skipped).toEqual(['assumption']);
    const atData = { ...after, queue: [after.configured.graph.read] };
    expect(applyLiveReply(atData, before.queue[0], 'read', { ...silent, covered: true }).queue[0].id).toBe('read');
  });

  it('игнорирует устаревший ответ, если кандидат уже ушёл дальше', () => {
    const before = run();
    const after = advance(before, 'Долю новых с первым заказом', '', 1000);
    expect(applyLiveReply(after, before.queue[0], 'другой-ход', { ...silent, reaction: 'Поздно' })).toBe(after);
  });
});

import { repeatsEarlier } from './rubric.js';

describe('повтор в уточнении', () => {
  it('не штрафует, если интервьюер сам попросил уточнить этот ход', () => {
    const answer = 'Если разница меньше трёх пунктов при большей пустой выдаче у новых, иду в поиск и ассортимент';
    const state = { history: [{ id: 'result', assessment: { quote: answer } }] };
    expect(repeatsEarlier(state, answer, { kind: 'CLARIFY', target: 'result' })).toBe(false);
    expect(repeatsEarlier(state, answer, { kind: 'ASK' })).toBe(true);
  });
});

import { keySentence } from './engine.js';

describe('карта решений', () => {
  it('берёт суть ответа, а не вводную фразу', () => {
    expect(keySentence('Я уже объяснила по марже. Выбор поменяю, если постоянные на пределе частоты.')).toBe('Выбор поменяю, если постоянные на пределе частоты.');
    expect(keySentence('Хочу уточнить: растим операционную прибыль? Беру операционную прибыль за 12 месяцев.')).toBe('Беру операционную прибыль за 12 месяцев.');
    expect(keySentence('Подписка для постоянных. Отток с 39% до 30% за год.')).toBe('Отток с 39% до 30% за год.');
  });
});

describe('ответ модели неожиданной формы', () => {
  it('строка вместо списка остаётся одним ответом, а не буквами', () => {
    const before = run();
    const after = advance(before, 'Долю новых с первым заказом. Есть воронка?', '', 1000);
    const patched = applyLiveReply(after, before.queue[0], 'assumption', { reaction: 'Ок', answers: 'Воронка есть.', reveal: 'read' });
    expect(patched.answers).toEqual(['Воронка есть.']);
    expect(patched.revealed).toEqual(['read']);
  });
});
