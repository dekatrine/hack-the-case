import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, BookOpen, Check, Clock3, FileText, X } from 'lucide-react';
import { api2 } from '../api/client.js';
import { FactView, Narrative } from './Facts.jsx';
import { Countdown, DefenseView, HintButton, LearningView, Materials, QuickView, Rating, TakehomeEditor } from './Modes2.jsx';

export { FactView, Narrative };
import { track2 as track } from './track2.js';
import '../interviews/interview.css';
import './practice2.css';

// Hack the Case 2.0: собес по зафиксированному миру кейса.
// Скрытая причина и сильный подход приходят с сервера только после завершения.

const MODES = [
  { id: 'quick', label: 'Быстрая практика', time: '3–7 мин', hint: 'Один навык: ответ, разбор, исправление' },
  { id: 'learning', label: 'Обучение', time: '10–20 мин', hint: 'Выбор, последствия, объяснение, ещё попытка' },
  { id: 'full', label: 'Полный кейс', time: '20–40 мин', hint: 'Сам проходишь кейс с материалами' },
  { id: 'interview', label: 'Собеседование', time: '20–45 мин', hint: 'Свободный диалог, подробный разбор в конце' },
  { id: 'takehome', label: 'Тестовое', time: 'Без таймера', hint: 'Развёрнутое решение, затем защита' },
  { id: 'research', label: 'Интервью с пользователем', time: '10–15 мин', hint: 'Вопросы респонденту. Есть не во всех кейсах' },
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

function ReplyView({ reply }) {
  return <>
    {reply.lead && <p className="p2-note">{reply.lead}</p>}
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
    {e.preliminary && <p className="iv-warning">{e.label && e.label !== 'Предварительная оценка' ? `${e.label}. ` : 'Предварительная оценка. '}Проявлено {fmt(e.coverage)}% навыков кейса, остальные не оценивались, потому что до них не дошли.</p>}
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
          <summary><span>{c.label}</span><b>{c.status === 'observed' ? `${c.score} из 4` : c.status === 'not_required' ? 'не требуется' : 'не проявлен'}</b><small>{c.weight ? `вес ${fmt(c.weight * 100)}%` : ''}</small></summary>
          {c.evidence_quotes.map((q, qi) => <blockquote key={qi}>«{q.quote}» <small>ход {q.turn_id}</small></blockquote>)}
          {c.status === 'not_observed' && <p className="p2-muted">Не было возможности проявить этот навык — в итог не входит.</p>}
          {c.status === 'not_required' && <p className="p2-muted">{c.note || 'Не требуется'} — в итог не входит.</p>}
          {c.gap && <p>Чего не хватило: {c.gap}</p>}
          {c.improvement && <p>Как усилить: {c.improvement}</p>}
        </details></li>)}</ul>
    </details>
    <details className="iv-bubble"><summary>Один из сильных подходов</summary><p>{e.strong_approach}</p></details>
    <details className="iv-bubble"><summary>Что было на самом деле</summary><p>{e.mechanism}</p></details>
    <button className="iv-primary" type="button" onClick={onNew}>Новый сценарий <ArrowRight size={18}/></button>
  </div>;
}

const TYPE_LABELS = {
  diagnostics: 'Поиск первопричин', analytics: 'Аналитика', search: 'Поиск', payments: 'Платежи', experiment: 'Эксперименты',
  growth: 'Рост', monetization: 'Монетизация', pricing: 'Цены', strategy: 'Стратегия', market_sizing: 'Оценка рынка',
  economics: 'Юнит-экономика', segmentation: 'Сегментация', retention: 'Удержание', activation: 'Активация',
  product_sense: 'Product Sense', design: 'Дизайн и улучшение продукта', generated: 'Новый сценарий',
};
const RESULTS = {
  quick: 'балл одного навыка и исправление', learning: 'объяснение каждого выбора', full: 'разбор по всем навыкам кейса',
  interview: 'подробный разбор с цитатами твоих ответов', takehome: 'оценка решения и отдельная оценка защиты',
  research: 'оценка вопросов: открытые, про прошлый опыт, без наведения, факты отдельно от выводов',
};
const GRADE_NOTES = {
  junior: 'Junior: базовые данные сразу, экономика и стратегия не оцениваются.',
  middle: 'Middle: сам уточняешь цель и сопоставляешь источники.',
  senior: 'Senior: добавлены экономика и решение при конфликте целей, новые вводные приходят раньше.',
};
const GRADE_LABELS = { junior: 'Junior', middle: 'Middle', senior: 'Senior' };

function caseStatus(c, attempts) {
  const mine = attempts.filter(a => a.caseId === c.id);
  const done = mine.filter(a => a.status === 'finished' && a.total !== null && a.total !== undefined);
  const best = done.length ? Math.max(...done.map(a => a.total)) : null;
  const active = mine.find(a => a.status === 'active');
  return { status: active ? 'В процессе' : done.length ? 'Пройден' : 'Не начат', best, active };
}

export function ShareView({ caseId, onStart }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => { api2.shared(caseId).then(setData).catch(() => setError('Кейс не найден.')); }, [caseId]);
  if (error) return <p className="iv-warning" role="alert">{error}</p>;
  if (!data) return <p role="status">Загружаем условие…</p>;
  return <div className="p2-share">
    <p className="p2-meta">{data.source.label} · {data.industry} · {data.minutes} мин</p>
    <h1 className="p2-title">{data.title}</h1>
    <div className="iv-bubble p2-ask"><Narrative text={data.brief.narrative}/></div>
    {data.openFacts.map(f => <FactView key={f.id} fact={f}/>)}
    <button type="button" className="iv-primary" onClick={() => onStart(data, 'interview', 'middle')}>Решить этот кейс <ArrowRight size={18}/></button>
  </div>;
}

export function Catalog({ cases, attempts = [], industries = [], onStart, onGenerate, onContinue, busy, generateNote = '', exhausted = false, onGrowth = () => {} }) {
  const [filters, setFilters] = useState({ industry: '', skill: '', type: '', source: '', time: '', grade: '', company: '' });
  const [mode, setMode] = useState('interview');
  const [grade, setGrade] = useState('middle');
  const [genIndustry, setGenIndustry] = useState('');
  const [settings, setSettings] = useState({ timeLimitMin: null, hints: true, strictness: 'normal' });
  const modeInfo = MODES.find(m => m.id === mode);
  const [copied, setCopied] = useState('');
  const options = useMemo(() => ({
    industry: [...new Set(cases.map(c => c.industry))],
    skill: [...new Set(cases.flatMap(c => c.skillLabels || []))],
    source: [...new Set(cases.map(c => c.source.label))],
    type: [...new Set(cases.flatMap(c => c.types || []))].filter(t => TYPE_LABELS[t]),
    company: [...new Set(cases.map(c => c.company).filter(Boolean))],
  }), [cases]);
  const shown = cases.filter(c => (!filters.industry || c.industry === filters.industry)
    && (!filters.skill || (c.skillLabels || []).includes(filters.skill))
    && (!filters.source || c.source.label === filters.source)
    && (!filters.type || (c.types || []).includes(filters.type))
    && (!filters.grade || (c.grades || []).includes(filters.grade))
    && (!filters.company || c.company === filters.company)
    && (!filters.time || (filters.time === 'short' ? c.minutes <= 25 : c.minutes > 25))
    && (mode !== 'research' || c.hasRespondents));
  const set = (key, value) => setFilters(f => ({ ...f, [key]: value }));
  const active = attempts.filter(a => a.status === 'active');
  async function share(c) {
    const url = `${window.location.origin}/cases2/share/${encodeURIComponent(c.id)}`;
    try { await navigator.clipboard.writeText(url); setCopied(c.id); } catch { setCopied(`${c.id}:${url}`); }
  }
  return <div className="p2-catalog">
    <h1>Кейсы с разбором</h1>
    <p className="p2-muted">Данные кейса зафиксированы до старта: интервьюер отвечает только фактами, а разбор цитирует твои слова.</p>
    {active.length > 0 && <section className="iv-bubble p2-continue" aria-label="Продолжить">
      <h2>Продолжить</h2>
      <ul>{active.slice(0, 3).map(a => <li key={a.id}><button type="button" className="iv-text-button" onClick={() => onContinue(a.id)}>
        {a.title} <small>· {a.turns} ходов</small> <ArrowRight size={16}/></button></li>)}</ul>
    </section>}
    <fieldset className="p2-modes"><legend>Формат</legend>{MODES.map(m => <button type="button" key={m.id} aria-pressed={mode === m.id} onClick={() => setMode(m.id)}>
      <strong>{m.label}</strong><small>{m.time} · {m.hint}</small></button>)}</fieldset>
    <fieldset className="p2-grades"><legend>Грейд</legend>{GRADES.map(([id, label]) => <button type="button" key={id} aria-pressed={grade === id} onClick={() => setGrade(id)}>{label}</button>)}</fieldset>
    <p className="p2-meta" aria-live="polite">До старта: {modeInfo.time}. Результат — {RESULTS[mode]}. {GRADE_NOTES[grade]}</p>
    <details className="p2-settings"><summary>Расширенная настройка</summary>
      <div className="p2-settings-grid">
        <label>Ограничение времени<select value={settings.timeLimitMin || ''} disabled={mode === 'takehome' || mode === 'learning'} onChange={e => setSettings(v => ({ ...v, timeLimitMin: e.target.value ? Number(e.target.value) : null }))}>
          <option value="">Без ограничения</option><option value="10">10 минут</option><option value="20">20 минут</option><option value="30">30 минут</option><option value="45">45 минут</option></select></label>
        <label>Строгость<select value={settings.strictness} onChange={e => setSettings(v => ({ ...v, strictness: e.target.value, hints: e.target.value === 'strict' ? false : v.hints }))}>
          <option value="normal">Обычная</option><option value="strict">Строгая: без подсказок, порог полноты 85%</option></select></label>
        <label className="p2-check"><input type="checkbox" checked={settings.hints} disabled={settings.strictness === 'strict'} onChange={e => setSettings(v => ({ ...v, hints: e.target.checked }))}/> Подсказки</label>
        <p className="p2-muted">Язык: русский. Ввод текстом.</p>
      </div>
    </details>
    <section className="iv-bubble p2-generate" aria-label="Новый сценарий">
      <h2>Новый сценарий</h2>
      <p className="p2-muted">Генератор собирает новый мир кейса: числа, причину и данные считает код до первого вопроса. Повторов прошлых сценариев не будет.</p>
      <div className="p2-gen-row">
        <select aria-label="Отрасль нового сценария" value={genIndustry} onChange={e => setGenIndustry(e.target.value)}>
          <option value="">Любая отрасль</option>
          {industries.map(i => <option key={i.name} value={i.name}>{i.name} · осталось {i.left}</option>)}
        </select>
        <button type="button" className="iv-primary" disabled={busy} onClick={() => onGenerate(genIndustry, false, mode, grade, settings)}>{busy === 'generate' ? 'Собираем…' : 'Новый кейс'} <ArrowRight size={18}/></button>
      </div>
      {generateNote && <p className="p2-note" role="status">{generateNote}</p>}
      {exhausted && <button type="button" className="iv-text-button" onClick={() => onGenerate(genIndustry, true, mode, grade, settings)}>Повторить знакомый контекст с другими числами</button>}
    </section>
    <div className="p2-filters" role="group" aria-label="Фильтры">
      <select aria-label="Отрасль" value={filters.industry} onChange={e => set('industry', e.target.value)}><option value="">Все отрасли</option>{options.industry.map(v => <option key={v}>{v}</option>)}</select>
      <select aria-label="Тип задачи" value={filters.type} onChange={e => set('type', e.target.value)}><option value="">Все типы</option>{options.type.map(v => <option key={v} value={v}>{TYPE_LABELS[v]}</option>)}</select>
      <select aria-label="Навык" value={filters.skill} onChange={e => set('skill', e.target.value)}><option value="">Все навыки</option>{options.skill.map(v => <option key={v}>{v}</option>)}</select>
      <select aria-label="Грейд кейса" value={filters.grade} onChange={e => set('grade', e.target.value)}><option value="">Любой грейд</option>{Object.entries(GRADE_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
      {options.company.length > 0 && <select aria-label="Компания" value={filters.company} onChange={e => set('company', e.target.value)}><option value="">Все компании</option>{options.company.map(v => <option key={v}>{v}</option>)}</select>}
      <select aria-label="Источник" value={filters.source} onChange={e => set('source', e.target.value)}><option value="">Любой источник</option>{options.source.map(v => <option key={v}>{v}</option>)}</select>
      <select aria-label="Время" value={filters.time} onChange={e => set('time', e.target.value)}><option value="">Любое время</option><option value="short">До 25 минут</option><option value="long">Больше 25 минут</option></select>
    </div>
    {mode === 'research' && <p className="p2-note">Показаны кейсы с респондентом. Ответы респондента — симуляция по профилю, а не реальное исследование.</p>}
    <p><button type="button" className="iv-text-button" onClick={onGrowth}>Навыки, упражнения, вакансия и своё тестовое <ArrowRight size={16}/></button></p>
    {shown.length === 0 && <p className="p2-muted">Под эти фильтры кейсов нет.</p>}
    <ul className="p2-cards">{shown.map(c => {
      const st = caseStatus(c, attempts);
      return <li key={c.id} className="p2-card-wrap"><button type="button" className="iv-card p2-card" disabled={!!busy} onClick={() => st.active ? onContinue(st.active.id) : onStart(c, mode, grade, settings)}>
        <span><small>{c.source.label} · {c.industry}{c.company ? ` · ${c.company}` : ''}</small><strong>{c.title}</strong>
          <small>{(c.types || []).filter(t => TYPE_LABELS[t]).slice(0, 2).map(t => TYPE_LABELS[t]).join(' · ')}{c.skillLabels?.length ? ' · ' + c.skillLabels.slice(0, 3).join(', ') : ''}</small>
          <small className="p2-status">{st.status}{st.best !== null ? ` · лучший результат ${fmt(st.best, 1)} из 100` : ''}</small></span>
        <span className="p2-time"><Clock3 size={15}/> {c.minutes} мин</span></button>
        <button type="button" className="iv-text-button p2-share-btn" onClick={() => share(c)}>{copied === c.id ? 'Ссылка скопирована' : 'Ссылка на условие'}</button>
        {copied.startsWith(`${c.id}:`) && <input readOnly className="p2-share-url" aria-label="Ссылка на условие" value={copied.slice(c.id.length + 1)} onFocus={e => e.target.select()}/>}
      </li>;
    })}</ul>
  </div>;
}

export default function Practice2({ attemptId: initialId = null, autoStart = null, onAttemptChange = () => {}, onStudy = () => {}, onBack = () => {}, onGrowth = () => {} }) {
  const [cases, setCases] = useState([]);
  const [attempt, setAttempt] = useState(null);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [condition, setCondition] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [attempts, setAttempts] = useState([]);
  const [industries, setIndustries] = useState([]);
  const [generateNote, setGenerateNote] = useState('');
  const [exhausted, setExhausted] = useState(false);
  const pending = useRef(false);
  const startedAt = useRef(Date.now());
  const shareId = initialId && initialId.startsWith('share:') ? initialId.slice(6) : null;

  function refreshLists() {
    api2.attempts().then(data => setAttempts(data.attempts || [])).catch(() => {});
    api2.industries().then(data => setIndustries(data.industries || [])).catch(() => {});
  }
  useEffect(() => {
    api2.cases().then(data => { setCases(data.cases); track('case_catalog_opened', { count: data.cases.length }); })
      .catch(err => setError(err.message));
    refreshLists();
  }, []);
  useEffect(() => {
    if (!initialId || shareId) return;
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

  useEffect(() => {
    if (!autoStart || initialId) return;
    api2.case(autoStart.caseId).then(c => start(c, autoStart.mode || 'interview', autoStart.grade || 'middle', {}, autoStart.focus))
      .catch(err => setError(err.message));
  }, []);

  async function start(c, mode, grade, settings = {}, focus = null) {
    setBusy('start'); setError('');
    event('case_selected', null, { caseId: c.id, mode, grade });
    try {
      const data = await api2.start({ caseId: c.id, mode, grade, settings, ...(focus ? { focus } : {}) });
      setAttempt(data); setDraft(''); startedAt.current = Date.now();
      try { localStorage.setItem(LAST_KEY, data.id); } catch { /* ignore */ }
      onAttemptChange(data.id);
      event('case_started', data);
      if (mode === 'interview') { event('interview_started', data); event('interview_question_received', data, { question: 'opening' }); }
    } catch (err) { setError(err.message); } finally { setBusy(''); }
  }

  async function generateCase(industry, repeat, mode, grade, settings) {
    setBusy('generate'); setError(''); setGenerateNote(''); setExhausted(false);
    try {
      const data = await api2.generate({ industry: industry || null, repeat });
      if (data.exhausted) { setExhausted(true); setGenerateNote(data.message); return; }
      if (data.message) setGenerateNote(data.message);
      setBusy('');
      await start(data.case, mode, grade, settings);
    } catch (err) { setError(err.message); } finally { setBusy(''); }
  }

  function continueAttempt(id) {
    setBusy('load');
    api2.attempt(id).then(data => { setAttempt(data); setDraft(readDraft(data.id)); onAttemptChange(data.id); })
      .catch(() => setError('Попытка не найдена.')).finally(() => setBusy(''));
  }

  async function send(e, textOverride) {
    e?.preventDefault();
    const text = (textOverride ?? draft).trim();
    if (!text || pending.current) return null;
    pending.current = true; setBusy('turn'); setError('');
    const clientTurnId = `${attempt.id}-${attempt.turns.length + 1}`;
    try {
      const { reply, attempt: next } = await api2.turn(attempt.id, text, clientTurnId);
      setAttempt(next); setDraft('');
      event('interview_answer_submitted', next, { length: text.length });
      const facts = reply.items.filter(i => i.kind === 'fact');
      if (facts.length) facts.forEach(f => event('case_data_revealed', next, { factId: f.fact.id }));
      if (reply.items.some(i => ['fact', 'repeat', 'missing'].includes(i.kind))) event('case_data_requested', next, { result: facts.length ? 'revealed' : 'missing_or_repeat' });
      if (next.map.filter(r => r.kind === 'Гипотеза').length > attempt.map.filter(r => r.kind === 'Гипотеза').length) event('case_hypothesis_submitted', next);
      if (reply.followup) { event('interview_followup_received', next, { followup: reply.followup.id }); event('interview_question_received', next, { question: reply.followup.id }); }
      return next;
    } catch (err) {
      setError(`${err.message} Ответ сохранён в черновике — отправь ещё раз.`);
      return null;
    } finally { pending.current = false; setBusy(''); }
  }

  async function finish(reason = 'done', current = attempt) {
    setBusy('finish'); setError('');
    event('evaluation_started', current);
    try {
      const data = await api2.finish(current.id, reason);
      setAttempt(data); writeDraft(data.id, '');
      event('case_solution_submitted', data, { reason });
      event('case_completed', data); if (data.mode === 'interview') event('interview_completed', data);
      event('evaluation_completed', data, { total: data.evaluation?.total, coverage: data.evaluation?.coverage });
      event('evaluation_feedback_viewed', data);
      if (data.evaluation?.main_error) event('theory_recommended', data, { criterion: data.evaluation.main_error.criterion_id });
      refreshLists();
    } catch (err) {
      event('evaluation_failed', current);
      setError(err.message);
    } finally { setBusy(''); }
  }

  async function quickAnswer(e) {
    const next = await send(e);
    if (next) await finish('done', next);
  }

  async function submitTakehome(text) {
    const next = await send(null, text);
    if (next) await finish('done', next);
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
    setAttempt(null); onAttemptChange(null); refreshLists();
  }

  return <div className="iv-shell"><div className="iv-panel p2-panel">
    {!attempt && <>
      <button className="iv-text-button" type="button" onClick={onBack}><ArrowLeft size={18}/> Назад</button>
      {error && <p className="iv-warning" role="alert">{error}</p>}
      {shareId ? <ShareView caseId={shareId} onStart={start}/>
        : busy === 'load' ? <p role="status">Загружаем попытку…</p>
          : <Catalog cases={cases} attempts={attempts} industries={industries} busy={busy} onStart={start} onGenerate={generateCase}
            onContinue={continueAttempt} generateNote={generateNote} exhausted={exhausted} onGrowth={onGrowth}/>}
    </>}
    {attempt && <>
      <div className="p2-top">
        <button className="iv-text-button" type="button" onClick={toCatalog}><ArrowLeft size={18}/> Кейсы</button>
        <button className="iv-text-button" type="button" onClick={() => { setCondition(true); event('case_brief_opened', attempt); }}><FileText size={16}/> Условие</button>
      </div>
      <h1 className="p2-title">{attempt.case.title}</h1>
      <p className="p2-meta">{attempt.case.source.label} · {attempt.case.industry} · {MODES.find(m => m.id === attempt.mode)?.label || attempt.mode} · {attempt.grade}</p>
      {attempt.deadline && attempt.status === 'active' && <Countdown deadline={attempt.deadline} onExpire={() => finish('time')}/>}
      {attempt.status !== 'finished' && <>
        <div className="iv-bubble p2-ask p2-opening"><small>{attempt.mode === 'interview' ? 'Интервьюер' : 'Условие'}</small><Narrative text={attempt.case.brief.narrative}/></div>
        {attempt.case.openFacts.length > 0 && <details className="iv-opened"><summary>Исходные данные ({attempt.case.openFacts.length})</summary>
          {attempt.case.openFacts.map(f => <FactView key={f.id} fact={f}/>)}</details>}
        {attempt.mode === 'quick' && <QuickView attempt={attempt}/>}
        {attempt.mode === 'learning' && <LearningView attempt={attempt} onAttempt={setAttempt} onEvent={event}
          onDone={() => start(attempt.case, 'interview', attempt.grade, attempt.settings)}/>}
        {['full', 'takehome'].includes(attempt.mode) && <Materials attempt={attempt} onAttempt={setAttempt} onEvent={event}/>}
        {!['learning', 'takehome'].includes(attempt.mode) && <ol className="p2-turns" aria-label="Ход работы">{attempt.turns.map(t => <li key={t.id}>
          <div className="p2-me"><small>Ты · ход {t.id}</small><p>{t.text}</p></div>
          <ReplyView reply={t.reply}/>
        </li>)}</ol>}
        {attempt.map.length > 0 && attempt.mode !== 'quick' && <details className="iv-map p2-map"><summary>Карта решений ({attempt.map.length})</summary>
          <dl>{attempt.map.map((row, i) => <div key={i}><dt>{row.kind}{row.status === 'replaced' ? ' · заменено' : ''} · ход {row.turn}</dt><dd>{row.text}</dd></div>)}</dl></details>}
        {error && <p className="iv-warning" role="alert">{error}</p>}
        {['interview', 'full'].includes(attempt.mode) && <HintButton attempt={attempt} onAttempt={setAttempt} onEvent={event}/>}
        {attempt.mode === 'takehome' && <TakehomeEditor attempt={attempt} onSubmit={submitTakehome} busy={!!busy}/>}
        {attempt.mode === 'quick' && <form className="iv-form p2-form" onSubmit={quickAnswer}>
          <label>Твой ответ
            <textarea value={draft} rows={5} maxLength={4000} onChange={e => setDraft(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) quickAnswer(e); }}/>
          </label>
          <button className="iv-primary" type="submit" disabled={!draft.trim() || !!busy}>{busy ? 'Проверяем…' : 'Проверить ответ'} <ArrowRight size={18}/></button>
        </form>}
        {attempt.mode === 'research' && attempt.respondent && <p className="p2-note">Ты разговариваешь с респондентом: {attempt.respondent.name}. {attempt.respondent.context}. Ответы — симуляция по профилю. Вывод для команды начни со слова «Вывод» или «Факт».</p>}
        {['interview', 'full', 'research'].includes(attempt.mode) && <form className="iv-form p2-form" onSubmit={send}>
          <label>Твой ответ
            <textarea value={draft} rows={5} maxLength={4000} onChange={e => setDraft(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) send(e); }}
              placeholder={attempt.mode === 'full' ? 'Пиши решение по частям: цель, вывод из данных, версия, решение, метрики, риски, итог' : 'Можно сразу несколько действий: уточнить цель, запросить данные, предложить версию'}/>
          </label>
          <button className="iv-primary" type="submit" disabled={!draft.trim() || !!busy}>{busy === 'turn' ? 'Отправляем…' : 'Ответить'} <ArrowRight size={18}/></button>
          <button className="iv-card p2-finish" type="button" disabled={!!busy || attempt.turns.length === 0} onClick={() => finish()}>{busy === 'finish' ? 'Проверяем ответы…' : 'Завершить и получить разбор'}</button>
        </form>}
      </>}
      {attempt.status === 'finished' && <>
        {error && <p className="iv-warning" role="alert">{error}</p>}
        {!attempt.evaluation && <button className="iv-primary" type="button" onClick={() => finish()} disabled={!!busy}>Получить разбор</button>}
        <Debrief attempt={attempt} onRetry={retry} retrying={retrying} onStudy={onStudy} onNew={toCatalog}/>
        {attempt.mode === 'takehome' && attempt.evaluation && <DefenseView attempt={attempt} onAttempt={setAttempt} onEvent={event}/>}
        {attempt.evaluation && <Rating onRate={rating => event('evaluation_rating_submitted', attempt, { rating })}/>}
        <details className="iv-bubble"><summary>История ходов ({attempt.turns.length})</summary>
          <ol className="p2-turns">{attempt.turns.map(t => <li key={t.id}><div className="p2-me"><small>Ход {t.id}</small><p>{t.text}</p></div></li>)}</ol></details>
      </>}
      {condition && <ConditionDrawer attempt={attempt} onClose={() => setCondition(false)}/>}
    </>}
  </div></div>;
}
