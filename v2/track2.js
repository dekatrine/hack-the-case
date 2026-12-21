import { track } from '../api/analytics.js';
import { hasConsent } from '../home/consent.js';

// События 2.0: только после согласия и только обезличенные поля (без текстов, файлов и персональных данных).
const ALLOWED = new Set(['attemptId', 'caseId', 'mode', 'grade', 'rubricVersion', 'turn', 'factId', 'result', 'followup', 'question',
  'criterion', 'delta', 'total', 'coverage', 'reason', 'rating', 'count', 'skill', 'score', 'phase', 'source', 'exerciseId',
  'chapter', 'elapsedMs', 'length', 'correct', 'stage', 'status']);

export function track2(name, params = {}) {
  if (!hasConsent()) return;
  const clean = {};
  for (const [key, value] of Object.entries(params)) {
    if (ALLOWED.has(key) && (typeof value === 'number' || typeof value === 'boolean' || (typeof value === 'string' && value.length <= 64))) clean[key] = value;
  }
  track(name, clean);
}
