import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, BookOpen, Check, Clock3, FileText, X } from 'lucide-react';
import { api2 } from '../api/client.js';
import { track } from '../api/analytics.js';
import '../interviews/interview.css';
import './practice2.css';

// Hack the Case 2.0: собес по зафиксированному миру кейса.
// Скрытая причина и сильный подход приходят с сервера только после завершения.

const MODES = [
  { id: 'interview', label: 'Собеседование', hint: 'Свободный диалог, подробный разбор в конце' },
  { id: 'full', label: 'Полный кейс', hint: 'Самостоятельная проработка с материалами' },
  { id: 'quick', label: 'Быстрая практика', hint: 'Один навык, ответ и разбор за 3–7 минут' },
];
const GRADES = [['junior', 'Junior'], ['middle', 'Middle'], ['senior', 'Senior']];
const DRAFT_KEY = id => `htc2_draft_${id}`;
const LAST_KEY = 'htc2_last_attempt';

function event(name, attempt, details = {}) {
  if (!attempt) return track(name, details);
  track(name, { attemptId: attempt.id, caseId: attempt.case?.id, mode: attempt.mode, grade: attempt.grade,
    rubricVersion: attempt.evaluation?.version?.rubric || '2.0', turn: attempt.turns?.length || 0, ...details });
}

function readDraft(id) {
  try { return localStorage.getItem(DRAFT_KEY(id)) || ''; } catch { return ''; }
}
function writeDraft(id, text) {
  try { text ? localStorage.setItem(DRAFT_KEY(id), text) : localStorage.removeItem(DRAFT_KEY(id)); } catch { /* приватный режим */ }
}

export function Narrative({ text }) {
  return <div className="p2-narrative">{(text || '').split(/\n{2,}/).map((p, i) => <p key={i}>{p}</p>)}</div>;
}

export function FactView({ fact }) {
  return <section className="iv-data p2-fact" aria-label={fact.title}>
    <p className="p2-fact-label"><strong>{fact.title}</strong> <small>· {[fact.source, fact.period].filter(Boolean).join(', ')}</small></p>
    {fact.text && <p>{fact.text}</p>}
    {fact.rows?.length > 0 && <div className="p2-table-wrap"><table aria-label={fact.title}>
      {fact.columns?.length > 0 && <thead><tr>{fact.columns.map(c => <th key={c} scope="col">{c}</th>)}</tr></thead>}
      <tbody>{fact.rows.map((row, i) => <tr key={i}>{row.map((cell, j) => j === 0
        ? <th key={j} scope="row">{String(cell)}</th> : <td key={j}>{typeof cell === 'number' ? cell.toLocaleString('ru-RU') : cell}</td>)}</tr>)}</tbody>
    </table></div>}
    {fact.base && <small>База: {fact.base}</small>}
  </section>;
}

function ReplyView({ reply }) {
  return <>
    {reply.items.map((item, i) => {
      if (item.kind === 'fact') return <FactView key={i} fact={item.fact}/>;
      if (item.kind === 'respondent') return <div key={i} className="iv-bubble p2-respondent">
        <span className="iv-tag">Респондент · симуляция</span><p className="p2-who">{item.who}</p><p>{item.text}</p></div>;
      if (item.kind === 'simulation') return <div key={i} className="iv-bubble p2-sim">
        <span className="iv-tag">Результат симуляции</span><p>{item.simulation.text}</p>
        {item.simulation.caveats?.length > 0 && <ul>{item.simulation.caveats.map(c => <li key={c}>{c}</li>)}</ul>}</div>;
      if (item.kind === 'event') return <div key={i} className="iv-bubble p2-event"><span className="iv-tag">Новая информация · ход {reply.turn}</span><p>{item.text}</p></div>;
      return <p key={i} className="p2-note">{item.text}</p>;
    })}
    {reply.followup && <div className="iv-bubble p2-ask"><small>Интервьюер</small><p>{reply.followup.text}</p></div>}
  </>;
}

function ConditionDrawer({ attempt, onClose }) {
  const ref = useRef(null);
  useEffect(() => { ref.current?.focus(); }, []);
  useEffect(() => {
    const onKey = e => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return <div className="p2-drawer-backdrop" onClick={onClose}>
    <aside className="p2-drawer" role="dialog" aria-modal="true" aria-label="Условие кейса" onClick={e => e.stopPropagation()}>
      <div className="p2-drawer-head"><h2 tabIndex={-1} ref={ref}>Условие</h2>
        <button type="button" className="iv-icon" onClick={onClose} aria-label="Закрыть условие"><X size={18}/></button></div>
      <Narrative text={attempt.case.brief.narrative}/>
      {attempt.revealed.length > 0 && <><h3>Открытые данные ({attempt.revealed.length})</h3>
        {attempt.revealed.map(f => <FactView key={f.id} fact={f}/>)}</>}
      <p className="p2-note">Черновик ответа сохраняется, пока условие открыто.</p>
    </aside>
  </div>;
}

function fmt(value, digits = 0) {
  if (value === null || value === undefined) return '—';
  return Number(value).toLocaleString('ru-RU', { maximumFractionDigits: digits });
}

function minutes(ms) {
  const m = Math.max(1, Math.round((ms || 0) / 60000));
  return `${m} мин`;
}

function Debrief({ attempt, onRetry, retrying, onStudy, onNew }) {
  const e = attempt.evaluation;
  const [open, setOpen] = useState(false);
  const [answer, setAnswer] = useState('');
  const lastRetry = attempt.retries.at(-1);
  if (!e) return <p className="iv-warning" role="alert">Разбор не получен. Работа сохранена — нажми «Получить разбор» ещё раз.</p>;
  const error = e.main_error;
  const link = error && e.learning[error.criterion_id];
  return <div className="p2-debrief">
    <h1>Разбор</h1>
    <section className="iv-scores" aria-label="Итог">
      <div><strong>{e.total === null ? '—' : fmt(e.total, 1)}</strong><span>{e.total === null ? 'Недостаточно данных' : 'Итог из 100'}</span></div>
      <div><strong>{fmt(e.coverage)}%</strong><span>Покрытие навыков</span></div>
      <div><strong>{e.hints || 0}</strong><span>Подсказок</span></div>
    </section>
    <p className="p2-meta">{[e.grade && `Грейд ${e.grade}`, minutes(e.duration_ms), e.completeness, e.version.source === 'local' ? 'Проверка без модели: правила и арифметика кодом' : 'Проверка моделью с проверкой цитат'].filter(Boolean).join(' · ')}</p>
    {e.preliminary && <p className="iv-warning">Предварительная оценка: проявлено {fmt(e.coverage)}% навыков кейса. Остальные не оценивались, потому что до них не дошли.</p>}
    {e.strengths.length > 0 && <section className="iv-bubble"><h2>Что получилось</h2><ul>{e.strengths.map(s => <li key={s.criterion_id}>
      <strong>{s.label}.</strong> {s.text}{s.quote && <blockquote>«{s.quote.quote}» <small>ход {s.quote.turn_id}</small></blockquote>}</li>)}</ul></section>}
    {error ? <section className="iv-bubble p2-error">
      <h2>Главное, что стоит исправить: {error.label.toLowerCase()}</h2>
      <p>{error.gap}</p>
      {error.evidence?.[0] && <blockquote>«{error.evidence[0].quote}» <small>ход {error.evidence[0].turn_id}</small></blockquote>}
      <p className="p2-muted">{error.consequence}</p>
      <p><strong>Вопрос для исправления:</strong> {error.question}</p>
      {link && (link.lesson || link.exercise_text) && <p className="p2-learn">
        {link.lesson && <button type="button" className="iv-text-button" onClick={() => { event('theory_opened', attempt, { criterion: error.criterion_id }); onStudy('learning', { lessonId: link.lesson }); }}><BookOpen size={16}/> Урок по навыку</button>}
        {link.chapter && <button type="button" className="iv-text-button" onClick={() => { event('theory_opened', attempt, { criterion: error.criterion_id, chapter: link.chapter }); onStudy('theory', { chapter: link.chapter }); }}>Глава {link.chapter}</button>}
        {link.exercise_text && <span>Упражнение: {link.exercise_text}</span>}
      </p>}
      <form onSubmit={ev => { ev.preventDefault(); if (answer.trim()) onRetry(error.criterion_id, answer.trim()); }} className="iv-form">
        <label>Исправленный ответ
          <textarea value={answer} onChange={ev => setAnswer(ev.target.value)} rows={4} maxLength={4000} onFocus={() => event('retry_started', attempt, { criterion: error.criterion_id })}/>
        </label>
        <button className="iv-primary" type="submit" disabled={!answer.trim() || retrying}>{retrying ? 'Проверяем…' : 'Проверить исправление'} <ArrowRight size={18}/></button>
      </form>
    </section> : <section className="iv-bubble"><h2>Главной ошибки нет</h2><p>Все проявленные навыки на уровне 3–4. Попробуй тот же кейс на грейд выше или другой сценарий.</p></section>}
    {lastRetry && <section className="iv-bubble p2-retry" aria-live="polite">
      <h2>Работа над ошибкой</h2>
      <p>Балл навыка: {lastRetry.before.score ?? '—'} → {lastRetry.after.score ?? '—'} из 4 {lastRetry.improved ? '▲' : lastRetry.delta < 0 ? '▼' : '· без изменений'}</p>
      {lastRetry.fixed && <p><Check size={16}/> Исправлено: {lastRetry.fixed}</p>}
      {lastRetry.remaining && <p>Осталось: {lastRetry.remaining}</p>}
      {lastRetry.new_contradictions.length > 0 && <p className="iv-warning">В исправлении появилось новое противоречие.</p>}
      <small>Итог исходной попытки не меняется: {fmt(lastRetry.original_total_unchanged, 1)} из 100.</small>
    </section>}
    <details className="iv-bubble" open={open} onToggle={ev => setOpen(ev.currentTarget.open)}>
      <summary>Оценка по навыкам</summary>
      <ul className="p2-criteria">{e.criteria.map(c => <li key={c.criterion_id}>
        <details onToggle={ev => ev.currentTarget.open && event('evaluation_criterion_opened', attempt, { criterion: c.criterion_id })}>
          <summary><span>{c.label}</span><b>{c.status === 'observed' ? `${c.score} из 4` : 'не проявлен'}</b><small>вес {fmt(c.weight * 100)}%</small></summary>
          {c.evidence_quotes.map(q => <blockquote key={q.turn_id + q.quote}>«{q.quote}» <small>ход {q.turn_id}</small></blockquote>)}
          {c.status !== 'observed' && <p className="p2-muted">Не было возможности проявить этот навык — в итог не входит.</p>}
          {c.gap && <p>Чего не хватило: {c.gap}</p>}
          {c.improvement && <p>Как усилить: {c.improvement}</p>}
        </details></li>)}</ul>
    </details>
    <details className="iv-bubble"><summary>Один из сильных подходов</summary><p>{e.strong_approach}</p></details>
    <details className="iv-bubble"><summary>Что было на самом деле</summary><p>{e.mechanism}</p></details>
    <button className="iv-primary" type="button" onClick={onNew}>Новый сценарий <ArrowRight size={18}/></button>
  </div>;
}

export function Catalog({ cases, onStart, busy }) {
  const [filters, setFilters] = useState({ industry: '', skill: '', type: '', source: '', time: '' });
  const [mode, setMode] = useState('interview');
  const [grade, setGrade] = useState('middle');
  const options = useMemo(() => ({
    industry: [...new Set(cases.map(c => c.industry))],
    skill: [...new Set(cases.flatMap(c => c.skillLabels || []))],
    source: [...new Set(cases.map(c => c.source.label))],
  }), [cases]);
  const shown = cases.filter(c => (!filters.industry || c.industry === filters.industry)
    && (!filters.skill || (c.skillLabels || []).includes(filters.skill))
    && (!filters.source || c.source.label === filters.source)
    && (!filters.time || (filters.time === 'short' ? c.minutes <= 15 : c.minutes > 15)));
  const set = (key, value) => setFilters(f => ({ ...f, [key]: value }));
  return <div className="p2-catalog">
    <h1>Кейсы с разбором</h1>
    <p className="p2-muted">Данные кейса зафиксированы до старта: интервьюер отвечает только фактами, а разбор цитирует твои слова.</p>
    <fieldset className="p2-modes"><legend>Формат</legend>{MODES.map(m => <button type="button" key={m.id} aria-pressed={mode === m.id} onClick={() => setMode(m.id)}>
      <strong>{m.label}</strong><small>{m.hint}</small></button>)}</fieldset>
    <fieldset className="p2-grades"><legend>Грейд</legend>{GRADES.map(([id, label]) => <button type="button" key={id} aria-pressed={grade === id} onClick={() => setGrade(id)}>{label}</button>)}</fieldset>
    <div className="p2-filters" role="group" aria-label="Фильтры">
      <select aria-label="Отрасль" value={filters.industry} onChange={e => set('industry', e.target.value)}><option value="">Все отрасли</option>{options.industry.map(v => <option key={v}>{v}</option>)}</select>
      <select aria-label="Навык" value={filters.skill} onChange={e => set('skill', e.target.value)}><option value="">Все навыки</option>{options.skill.map(v => <option key={v}>{v}</option>)}</select>
      <select aria-label="Источник" value={filters.source} onChange={e => set('source', e.target.value)}><option value="">Любой источник</option>{options.source.map(v => <option key={v}>{v}</option>)}</select>
      <select aria-label="Время" value={filters.time} onChange={e => set('time', e.target.value)}><option value="">Любое время</option><option value="short">До 15 минут</option><option value="long">Больше 15 минут</option></select>
    </div>
    {shown.length === 0 && <p className="p2-muted">Под эти фильтры кейсов нет.</p>}
    <ul className="p2-cards">{shown.map(c => <li key={c.id}><button type="button" className="iv-card p2-card" disabled={busy} onClick={() => onStart(c, mode, grade)}>
      <span><small>{c.source.label} · {c.industry}{c.company ? ` · ${c.company}` : ''}</small><strong>{c.title}</strong>
        <small>{(c.skillLabels || []).slice(0, 4).join(' · ')}</small></span>
      <span className="p2-time"><Clock3 size={15}/> {c.minutes} мин</span></button></li>)}</ul>
  </div>;
}

export default function Practice2({ attemptId: initialId = null, onAttemptChange = () => {}, onStudy = () => {}, onBack = () => {} }) {
  const [cases, setCases] = useState([]);
  const [attempt, setAttempt] = useState(null);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [condition, setCondition] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const pending = useRef(false);
  const startedAt = useRef(Date.now());

  useEffect(() => {
    api2.cases().then(data => { setCases(data.cases); track('case_catalog_opened', { count: data.cases.length }); })
      .catch(err => setError(err.message));
  }, []);
  useEffect(() => {
    if (!initialId) return;
    setBusy('load');
    api2.attempt(initialId).then(data => { setAttempt(data); setDraft(readDraft(data.id)); })
      .catch(() => setError('Попытка не найдена. Начни новый сценарий.')).finally(() => setBusy(''));
  }, [initialId]);
  useEffect(() => { if (attempt) writeDraft(attempt.id, draft); }, [draft, attempt?.id]);
  useEffect(() => {
    if (!attempt || attempt.status !== 'active') return undefined;
    const onLeave = () => event('case_abandoned', attempt, { elapsedMs: Date.now() - startedAt.current });
    window.addEventListener('pagehide', onLeave);
    return () => window.removeEventListener('pagehide', onLeave);
  }, [attempt?.id, attempt?.status]);

  async function start(c, mode, grade) {
    setBusy('start'); setError('');
    event('case_selected', null, { caseId: c.id, mode, grade });
    try {
      const data = await api2.start({ caseId: c.id, mode, grade });
      setAttempt(data); setDraft(''); startedAt.current = Date.now();
      try { localStorage.setItem(LAST_KEY, data.id); } catch { /* ignore */ }
      onAttemptChange(data.id);
      event('case_started', data); event('interview_started', data);
    } catch (err) { setError(err.message); } finally { setBusy(''); }
  }

  async function send(e) {
    e?.preventDefault();
    const text = draft.trim();
    if (!text || pending.current) return;
    pending.current = true; setBusy('turn'); setError('');
    const clientTurnId = `${attempt.id}-${attempt.turns.length + 1}`;
    try {
      const { reply, attempt: next } = await api2.turn(attempt.id, text, clientTurnId);
      setAttempt(next); setDraft('');
      event('interview_answer_submitted', next, { length: text.length });
      const facts = reply.items.filter(i => i.kind === 'fact');
      if (facts.length) facts.forEach(f => event('case_data_revealed', next, { factId: f.fact.id }));
      if (reply.items.some(i => i.kind === 'missing')) event('case_data_requested', next, { result: 'missing' });
      if (reply.followup) event('interview_followup_received', next, { followup: reply.followup.id });
    } catch (err) {
      setError(`${err.message} Ответ сохранён в черновике — отправь ещё раз.`);
    } finally { pending.current = false; setBusy(''); }
  }

  async function finish() {
    setBusy('finish'); setError('');
    event('evaluation_started', attempt);
    try {
      const data = await api2.finish(attempt.id);
      setAttempt(data); writeDraft(data.id, '');
      event('case_completed', data); event('interview_completed', data);
      event('evaluation_completed', data, { total: data.evaluation?.total, coverage: data.evaluation?.coverage });
      event('evaluation_feedback_viewed', data);
      if (data.evaluation?.main_error) event('theory_recommended', data, { criterion: data.evaluation.main_error.criterion_id });
    } catch (err) {
      event('evaluation_failed', attempt);
      setError(err.message);
    } finally { setBusy(''); }
  }

  async function retry(criterionId, answer) {
    setRetrying(true); setError('');
    event('retry_submitted', attempt, { criterion: criterionId });
    try {
      const { retry: result, attempt: next } = await api2.retry(attempt.id, criterionId, answer);
      setAttempt(next);
      if (result.improved) event('retry_improved', next, { criterion: criterionId, delta: result.delta });
    } catch (err) { setError(err.message); } finally { setRetrying(false); }
  }

  function toCatalog() {
    if (attempt?.status === 'finished') event('next_practice_started', attempt);
    setAttempt(null); onAttemptChange(null);
  }

  return <div className="iv-shell"><div className="iv-panel p2-panel">
    {!attempt && <>
      <button className="iv-text-button" type="button" onClick={onBack}><ArrowLeft size={18}/> Назад</button>
      {error && <p className="iv-warning" role="alert">{error}</p>}
      {busy === 'load' ? <p role="status">Загружаем попытку…</p> : <Catalog cases={cases} busy={!!busy} onStart={start}/>}
    </>}
    {attempt && <>
      <div className="p2-top">
        <button className="iv-text-button" type="button" onClick={toCatalog}><ArrowLeft size={18}/> Кейсы</button>
        <button className="iv-text-button" type="button" onClick={() => { setCondition(true); event('case_brief_opened', attempt); }}><FileText size={16}/> Условие</button>
      </div>
      <h1 className="p2-title">{attempt.case.title}</h1>
      <p className="p2-meta">{attempt.case.source.label} · {attempt.case.industry} · {MODES.find(m => m.id === attempt.mode)?.label || attempt.mode} · {attempt.grade}</p>
      {attempt.status !== 'finished' && <>
        <div className="iv-bubble p2-ask p2-opening"><small>Интервьюер</small><Narrative text={attempt.case.brief.narrative}/></div>
        {attempt.case.openFacts.length > 0 && <details className="iv-opened"><summary>Исходные данные ({attempt.case.openFacts.length})</summary>
          {attempt.case.openFacts.map(f => <FactView key={f.id} fact={f}/>)}</details>}
        <ol className="p2-turns" aria-label="Ход собеседования">{attempt.turns.map(t => <li key={t.id}>
          <div className="p2-me"><small>Ты · ход {t.id}</small><p>{t.text}</p></div>
          <ReplyView reply={t.reply}/>
        </li>)}</ol>
        {attempt.map.length > 0 && <details className="iv-map p2-map"><summary>Карта решений ({attempt.map.length})</summary>
          <dl>{attempt.map.map((row, i) => <div key={i}><dt>{row.kind}{row.status === 'replaced' ? ' · заменено' : ''} · ход {row.turn}</dt><dd>{row.text}</dd></div>)}</dl></details>}
        {error && <p className="iv-warning" role="alert">{error}</p>}
        <form className="iv-form p2-form" onSubmit={send}>
          <label>Твой ответ
            <textarea value={draft} rows={5} maxLength={4000} onChange={e => setDraft(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) send(e); }}
              placeholder="Можно сразу несколько действий: уточнить цель, запросить данные, предложить версию"/>
          </label>
          <button className="iv-primary" type="submit" disabled={!draft.trim() || !!busy}>{busy === 'turn' ? 'Отправляем…' : 'Ответить'} <ArrowRight size={18}/></button>
          <button className="iv-card p2-finish" type="button" disabled={!!busy || attempt.turns.length === 0} onClick={finish}>{busy === 'finish' ? 'Проверяем ответы…' : 'Завершить и получить разбор'}</button>
        </form>
      </>}
      {attempt.status === 'finished' && <>
        {error && <p className="iv-warning" role="alert">{error}</p>}
        {!attempt.evaluation && <button className="iv-primary" type="button" onClick={finish} disabled={!!busy}>Получить разбор</button>}
        <Debrief attempt={attempt} onRetry={retry} retrying={retrying} onStudy={onStudy} onNew={toCatalog}/>
        <details className="iv-bubble"><summary>История ходов ({attempt.turns.length})</summary>
          <ol className="p2-turns">{attempt.turns.map(t => <li key={t.id}><div className="p2-me"><small>Ход {t.id}</small><p>{t.text}</p></div></li>)}</ol></details>
      </>}
      {condition && <ConditionDrawer attempt={attempt} onClose={() => setCondition(false)}/>}
    </>}
  </div></div>;
}
