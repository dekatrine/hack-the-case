// Синхронизация прогресса с сервером.
//
// Прогресс по-прежнему живёт в localStorage (ничего в приложении менять
// не нужно), но известные ключи зеркалируются на сервер:
//   - при старте: pull (сервер новее -> перезаписываем локально)
//   - дальше: автопуш каждые 30 сек при изменениях + при уходе со страницы
//
// Аккаунт анонимный (создаётся автоматически). Перенос на другое
// устройство — через короткий код (см. getLinkCode / claimLinkCode).
// Завершённые собесы синхронизируются отдельно (interviews/storage.js).

const TOKEN_KEY = 'htc_token';
const SYNC_TS_KEY = 'htc_sync_ts';

// Все ключи прогресса приложения. Добавляй сюда новые ключи localStorage.
const CASES_KEY = 'htc_mvp_cases_v1';
const THEORY_KEY = 'htc_saved_theory_v1';
const SYNC_KEYS = [
  CASES_KEY,
  'htc_onboarding_v1',
  'htc_skill_review_v1',
  THEORY_KEY,
  'htc_learning_path_v1',
  'pmquest-progress-v1',
  'pmquest-saved-cases-v1',
  'hc_fc_v2',
  'hc_saved_q_v2',
  'hack-the-case-quiz-progress-v1',
  'htc_skill_history_v1',
];

const configuredApiBaseUrl = import.meta.env.VITE_API_BASE_URL?.trim();
const API_BASE_URL =
  configuredApiBaseUrl?.replace(/\/+$/, '') ||
  (import.meta.env.DEV ? '' : 'https://hack-the-case-api-7ekw.onrender.com');

let lastPushedSnapshot = null;

function readSnapshot() {
  const data = {};
  for (const key of SYNC_KEYS) {
    const value = localStorage.getItem(key);
    if (value !== null) data[key] = value;
  }
  return JSON.stringify(data);
}

const parse = (value, fallback) => { try { return JSON.parse(value); } catch { return fallback; } };
const stamp = item => String(item?.updatedAt || item?.createdAt || '');

// Кейсы объединяем по id: кейс, созданный на одном устройстве, не затирает кейс с другого.
export function mergeValue(key, local, remote) {
  if (local === null || local === undefined) return remote;
  if (key === CASES_KEY) {
    const mine = parse(local, []);
    const theirs = parse(remote, []);
    if (!Array.isArray(mine) || !Array.isArray(theirs)) return remote;
    const byId = new Map(mine.map(item => [item.id, item]));
    for (const item of theirs) {
      const current = byId.get(item.id);
      if (!current || stamp(item) > stamp(current)) byId.set(item.id, item);
    }
    return JSON.stringify([...byId.values()].sort((a, b) => stamp(b).localeCompare(stamp(a))));
  }
  if (key === THEORY_KEY) {
    const union = [...new Set([...parse(local, []), ...parse(remote, [])])];
    return JSON.stringify(union);
  }
  return remote;
}

// Возвращает true, если что-то в localStorage поменялось.
function applySnapshot(json) {
  const data = parse(json, null);
  let changed = false;
  for (const [key, value] of Object.entries(data || {})) {
    if (!SYNC_KEYS.includes(key) || typeof value !== 'string') continue;
    const local = localStorage.getItem(key);
    const next = mergeValue(key, local, value);
    if (next !== local) { localStorage.setItem(key, next); changed = true; }
  }
  return changed;
}

export async function apiFetch(path, options = {}) {
  const token = localStorage.getItem(TOKEN_KEY);
  const response = await fetch(`${API_BASE_URL}${path}`, {
    headers: {
      'Content-Type': 'application/json',
      ...(localStorage.getItem('htc_client_id') ? { 'X-Client-Id': localStorage.getItem('htc_client_id') } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    ...options,
  });
  if (!response.ok) throw Object.assign(new Error(`sync: ${response.status}`), { status: response.status });
  return response.json();
}

export async function ensureAuth() {
  if (localStorage.getItem(TOKEN_KEY)) return;
  const { token } = await apiFetch('/api/auth/anonymous', { method: 'POST' });
  localStorage.setItem(TOKEN_KEY, token);
}

export async function pullProgress() {
  const { data, updatedAt } = await apiFetch('/api/progress');
  const localTs = Number(localStorage.getItem(SYNC_TS_KEY) || 0);
  let changed = false;
  if (data && updatedAt > localTs) {
    changed = applySnapshot(data);
    localStorage.setItem(SYNC_TS_KEY, String(updatedAt));
  }
  // После слияния локальная копия может быть полнее серверной — тогда её надо отправить.
  lastPushedSnapshot = data && !changed && updatedAt > localTs ? readSnapshot() : null;
  if (changed && typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('htc:synced'));
  return changed;
}

export async function pushProgress() {
  if (readSnapshot() === lastPushedSnapshot) return;
  // Другое устройство могло записать прогресс позже нас: сначала забираем и сливаем его.
  const remote = await apiFetch('/api/progress');
  if (remote.data && remote.updatedAt > Number(localStorage.getItem(SYNC_TS_KEY) || 0) && applySnapshot(remote.data)) {
    window.dispatchEvent(new CustomEvent('htc:synced'));
  }
  const snapshot = readSnapshot();
  const updatedAt = Date.now();
  await apiFetch('/api/progress', {
    method: 'PUT',
    body: JSON.stringify({ data: snapshot, updatedAt }),
  });
  lastPushedSnapshot = snapshot;
  localStorage.setItem(SYNC_TS_KEY, String(updatedAt));
}

export function startAutoSync() {
  setInterval(() => {
    pushProgress().catch(() => {});
  }, 30_000);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') pushProgress().catch(() => {});
  });
}

// Инициализация целиком: не валим приложение, если backend недоступен.
export async function initSync() {
  try {
    await ensureAuth();
    await pullProgress();
    await pushProgress();
    startAutoSync();
  } catch {
    // офлайн или backend лежит — работаем на localStorage как раньше
  }
}

// ── Перенос на другое устройство ────────────────────────────────────────

export async function getLinkCode() {
  await ensureAuth();
  await pushProgress();
  const { code, expiresIn } = await apiFetch('/api/auth/link-code', { method: 'POST' });
  return { code, expiresIn };
}

export async function claimLinkCode(code) {
  const { token } = await apiFetch('/api/auth/claim-code', {
    method: 'POST',
    body: JSON.stringify({ code: code.trim().toUpperCase() }),
  });
  localStorage.setItem(TOKEN_KEY, token);
  localStorage.setItem(SYNC_TS_KEY, '0'); // заставляем pull слить серверный прогресс с локальным
  await pullProgress();
  await pushProgress();
  return true;
}
