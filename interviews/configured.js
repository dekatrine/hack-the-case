import { guideCaseRoute } from '../cases/caseWriting.js';

export function configuredRun(result, settings, directionLabel, now = Date.now()) {
  const intro = result.caseIntro?.trim();
  const source = result.caseRoute || [];
  if (!intro || !source.length || !source.some(step => step.evidence) || !source.some(step => step.nextByAnswer && Object.keys(step.nextByAnswer).length)) {
    throw new Error('Не удалось подготовить кейс с данными и развилками. Попробуй ещё раз.');
  }
  const title = result.caseText?.split('\n').find(line => line.trim())?.replace(/^#+\s*/, '').trim() || directionLabel;
  const phases = [...new Map(source.map(step => [step.chapter || 1, step.chapterTitle || 'Решение кейса']))]
    .map(([chapter, label]) => ({ id: String(chapter), label }));
  const detailed = intro.startsWith('**Продукт** ');
  const steps = guideCaseRoute({ title, caseIntro: intro, params: settings }, source);
  const opening = source[0];
  const closing = source.find(step => step.id === 'variant_final');
  const graph = Object.fromEntries(steps.map(step => {
    const kind = step.id === 'variant_final' ? 'DEMAND'
      : step.id === 'variant_twist' ? 'TWIST'
        : /^(variant_gap_[01]|variant_result|variant_tradeoff)$/.test(step.id) ? 'CHALLENGE'
          : step.evidence ? 'DATA' : 'ASK';
    const contextualQuestion = detailed && (step.id === opening.id ? opening : step.id === closing?.id ? closing : null);
    const prompt = contextualQuestion?.question || step.question;
    const answerFormat = (step.id === opening.id && contextualQuestion?.hint) || step.answerFormat || step.hint || '';
    return [step.id, {
      id: step.id, phase: String(step.chapter || 1), label: prompt, prompt,
      hint: step.hint || '', answerFormat,
      options: step.options?.length ? step.options : undefined,
      nextByAnswer: step.nextByAnswer, nextStepId: step.nextStepId,
      scene: step.scene, caseEvidence: step.evidence, kind, longAnswer: step.longAnswer,
    }];
  }));
  const id = crypto.randomUUID();
  return {
    id, settings, configured: { graph, variantId: result.variantId, fingerprints: result.fingerprints || [] },
    skeleton: { id: 'configured', label: directionLabel, title, phases, minutes: 25, version: 1 },
    seed: { id, industry: settings.industry, intro, narrative: result.caseNarrative || '', profile: 'Марина Орлова', groups: [], scenes: {}, clues: [] },
    queue: [graph[steps[0].id]], history: [], map: [], opened: [], hints: {}, clarified: [],
    choice: '', draft: '', elapsed: 0, status: 'briefing', updatedAt: now, createdAt: now,
  };
}

export function nextConfiguredTurn(run, move, choice) {
  const branch = move.nextByAnswer;
  const id = branch && Object.keys(branch).length
    ? (Object.hasOwn(branch, choice) ? branch[choice] : null)
    : move.nextStepId;
  return id ? run.configured.graph[id] : undefined;
}

export function configuredRemaining(run) {
  let move = run.queue[0];
  const seen = new Set();
  while (move && !seen.has(move.id)) {
    seen.add(move.id);
    move = nextConfiguredTurn(run, move, move.options?.[0]);
  }
  return seen.size;
}

export function configuredReviewPayload(run) {
  const baseSteps = run.history.filter(entry => entry.kind !== 'CLARIFY');
  const clarifications = new Map(run.history.filter(entry => entry.kind === 'CLARIFY').map(entry => [entry.targetId, entry.answer]));
  const facts = (run.facts || []).length ? `\n\nФакты, которые интервьюер назвал по ходу собеса:\n${run.facts.map(fact => `- ${fact}`).join('\n')}` : '';
  return {
    caseText: run.seed.intro + facts,
    trackId: 'product', interviewType: run.settings.interviewType, mvp: true,
    answers: Object.fromEntries(baseSteps.map(entry => {
      const detail = clarifications.get(entry.id);
      return [entry.id, detail ? `${entry.answer}\nУточнение: ${detail}` : entry.answer];
    })),
    caseRoute: baseSteps.map(entry => {
      const step = run.configured.graph[entry.id];
      return { id: entry.id, question: step.prompt, hint: step.answerFormat, scene: step.scene || '', evidence: step.caseEvidence || '' };
    }),
    hintedSteps: Object.keys(run.hints),
    hintUsage: { basic: Object.keys(run.hints).length, ai: 0 },
  };
}

// Живой интервьюер: всё, что видит модель между ходами ИИ-собеса.
export function liveReplyPayload(before, move, after) {
  const graph = before.configured.graph;
  const entry = after.history.at(-1);
  const answer = entry.choice && entry.answer === entry.choice
    ? `Выбираю: ${entry.choice}` : entry.answer;
  const revealed = new Set(after.revealed || []);
  const opened = [...new Set([...after.history.map(item => item.id), ...revealed])]
    .filter(id => graph[id]?.caseEvidence);
  return {
    caseIntro: before.seed.intro.slice(0, 4000),
    question: (move.prompt || move.label || '').slice(0, 400),
    answer: answer.slice(0, 1500),
    kind: move.kind || 'ASK',
    nextQuestion: after.status === 'active' ? (after.queue[0]?.prompt || '').slice(0, 400) : '',
    dataRoom: Object.values(graph).filter(step => step.caseEvidence).slice(0, 12)
      .map(step => ({ id: step.id, title: (step.prompt || '').slice(0, 160), text: step.caseEvidence.slice(0, 1500) })),
    opened,
    facts: (after.facts || []).slice(-40),
    history: after.history.slice(-7, -1).map(item => ({
      question: (graph[item.id]?.prompt || item.label || '').slice(0, 400), answer: (item.answer || '').slice(0, 1500),
    })),
  };
}

const SKIP_NOTE = 'Это уже есть в твоём ответе, идём дальше.';

export function applyLiveReply(current, move, nextId, reply) {
  // Кандидат уже ушёл дальше: ответ интервьюера устарел.
  if (!current || current.status !== 'active' || current.queue[0]?.id !== nextId) return current;
  const next = current.queue[0];
  const list = value => (Array.isArray(value) ? value : typeof value === 'string' && value.trim() ? [value] : [])
    .filter(item => typeof item === 'string' && item.trim());
  reply = { ...reply, answers: list(reply.answers), reveal: list(reply.reveal), newFacts: list(reply.newFacts) };
  const patch = {
    pendingReply: false,
    lastReaction: reply.reaction || '',
    answers: reply.answers || [],
    revealed: [...new Set([...(current.revealed || []), ...(reply.reveal || [])])],
    lastRevealed: (reply.reveal || []).filter(id => !(current.revealed || []).includes(id)),
    facts: [...(current.facts || []), ...(reply.newFacts || [])].slice(-30),
  };
  const canProbe = reply.probe && move.kind !== 'CLARIFY' && next.kind !== 'CLARIFY'
    && !current.clarified.includes(move.phase);
  if (canProbe) {
    return {
      ...current, ...patch, clarified: [...current.clarified, move.phase],
      queue: [{ id: `${move.id}_probe`, label: 'Уточнение интервьюера', phase: move.phase, kind: 'CLARIFY',
        prompt: reply.probe, target: move.id, nextStepId: next.id }],
    };
  }
  const skippable = reply.covered && !next.options && next.kind !== 'DEMAND' && next.kind !== 'CLARIFY'
    && next.id !== 'variant_final' && !next.caseEvidence && !next.scene;
  const after = skippable ? nextConfiguredTurn(current, next, undefined) : null;
  if (after) {
    return { ...current, ...patch, queue: [after], skipped: [...(current.skipped || []), next.id],
      lastReaction: [patch.lastReaction, SKIP_NOTE].filter(Boolean).join(' ') };
  }
  return { ...current, ...patch };
}

export function revealedSlices(run) {
  const graph = run.configured?.graph || {};
  return (run.revealed || []).map(id => graph[id]).filter(step => step?.caseEvidence);
}
