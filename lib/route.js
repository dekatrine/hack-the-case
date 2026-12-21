// Адрес страницы ↔ состояние приложения. Без роутера: экраны остаются в MvpApp,
// а адрес нужен, чтобы работали «назад», обновление страницы и ссылки на собес или кейс.

const tabs = { interview: 'interviews', self: 'cases', history: 'history' };
const tabByPath = Object.fromEntries(Object.entries(tabs).map(([key, value]) => [value, key]));
const learning = { learning: '/learn', theory: '/learn/theory', cards: '/learn/cards' };

export function routePath({ screen, tab, caseId, runId, attemptId }) {
  if (screen === 'progress') return '/progress';
  if (screen === 'growth2') return tab && tab !== 'skills' ? `/skills2/${tab}` : '/skills2';
  if (screen === 'cases2') {
    if (attemptId && attemptId.startsWith('share:')) return `/cases2/share/${encodeURIComponent(attemptId.slice(6))}`;
    return attemptId ? `/cases2/${encodeURIComponent(attemptId)}` : '/cases2';
  }
  if (screen === 'library') return `/practice/${tabs[tab] || tabs.interview}`;
  if (screen === 'interviews') return runId ? `/interview/${encodeURIComponent(runId)}` : '/interview';
  if (screen === 'generate') return '/new';
  if (screen === 'solve' && caseId) return `/case/${encodeURIComponent(caseId)}`;
  if (screen === 'review' && caseId) return `/case/${encodeURIComponent(caseId)}/review`;
  if (learning[screen]) return learning[screen];
  return '/';
}

export function parseRoute(pathname = '/') {
  const parts = pathname.replace(/\/+$/, '').split('/').filter(Boolean).map(part => {
    try { return decodeURIComponent(part); } catch { return part; }
  });
  const [first, second, third] = parts;
  if (!first) return { screen: 'home' };
  if (first === 'progress') return { screen: 'progress' };
  if (first === 'skills2') return { screen: 'growth2', tab: ['exercises', 'vacancy', 'own'].includes(second) ? second : 'skills' };
  if (first === 'cases2' && second === 'share') return { screen: 'cases2', attemptId: third ? `share:${third}` : null };
  if (first === 'cases2') return { screen: 'cases2', attemptId: second || null };
  if (first === 'practice') return { screen: 'library', tab: tabByPath[second] || 'interview' };
  if (first === 'interview') return { screen: 'interviews', runId: second || null };
  if (first === 'new') return { screen: 'generate' };
  if (first === 'case' && second) return { screen: third === 'review' ? 'review' : 'solve', caseId: second };
  if (first === 'learn') return { screen: second === 'theory' ? 'theory' : second === 'cards' ? 'cards' : 'learning' };
  return { screen: 'home' };
}
