import React, { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Check, Clock3, Lock, X } from 'lucide-react';
import { api } from '../api/client.js';
import { track } from '../api/analytics.js';
import { advance, createRun, currentTurn, optionLabel, plan, skeletonLabel, skeletons, targetEntry } from './engine.js';
import { assessTurn, debrief } from './rubric.js';
import { causalSummary } from './causality.js';
import { linksForSkill } from '../learning/skillLinks.js';
import { scheduleReview, REVIEW_DAYS } from '../home/review.js';
import { downloadFile, reviewIcs } from '../home/reminder.js';
import { compareWithPrevious } from './compare.js';
import InterviewBrief, { InterviewCondition } from './InterviewBrief.jsx';
import InterviewSetup, { defaultInterviewSettings } from './InterviewSetup.jsx';
import { applyLiveReply, configuredRun, configuredRemaining, configuredReviewPayload, liveReplyPayload, revealedSlices } from './configured.js';
import CaseContent from '../CaseContent.jsx';
import {
  discardLocalDrafts, discardRemoteDrafts, mergeRuns, pullRuns, pushRun,
  readRuns, readSeenRuns, rememberRuns, saveRuns, readDraft, saveDraft, clearDraft,
} from './storage.js';
import './interview.css';

function previousRuns(runs) {
  return [...new Map([...readSeenRuns(), ...runs].map(run => [run.id, run])).values()]
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
}

function event(name, run, details = {}) {
  track(name, { schemaVersion: 1, runId: run.id, skeleton: run.skeleton.id, seed: run.seed.id, version: run.skeleton.version, ...details });
}

function Table({ value }) {
  if (!value) return null;
  if (typeof value === 'string') return <p className="iv-data">{value}</p>;
  return <div className="iv-data">
    <strong>{value.title}</strong>
    <table aria-label={value.title}>
      <thead><tr>{value.headers.map(name => <th key={name} scope="col">{name}</th>)}</tr></thead>
      <tbody>{value.rows.map(([first, ...rest]) => <tr key={first}><th scope="row">{first}</th>{rest.map((cell, i) => <td key={i}>{cell}</td>)}</tr>)}</tbody>
    </table>
  </div>;
}

function DecisionMap({ entries }) {
  const latest = entries.filter(entry => !entries.some(other => other.revises === entry.id));
  return latest.length > 0 && <details className="iv-map">
    <summary aria-label="Карта решений"><span>Карта</span>
      {latest.length > 2 && <b>+{latest.length - 2}</b>}
      {latest.slice(-2).map(entry => <b title={entry.value} key={entry.id}>{entry.label} · {entry.value}</b>)}
    </summary>
    <dl>{latest.map(entry => <div key={entry.id}><dt>{entry.label}{entry.revises ? ' · пересмотрено' : ''}</dt><dd>{entry.value}</dd></div>)}</dl>
  </details>;
}

function Drill({ run, result }) {
  const [text, setText] = useState('');
  const [checked, setChecked] = useState(null);
  const target = result.results.filter(row => row.turnId && row.grade < 2.5).sort((a, b) => a.grade - b.grade)[0];
  const entry = target && run.history.find(item => item.id === target.turnId);
  const move = entry && plan(run.skeleton).find(turn => turn.id === entry.id.replace(/_clarify$/, ''));
  if (!entry || !move) return null;
  const before = Math.round(entry.assessment.grade);
  function check(e) {
    e.preventDefault();
    const { grade, error } = assessTurn(run, move, text, '', []);
    setChecked({ grade, error });
  }
  return <section className="iv-bubble iv-drill" aria-label="Тренировка">
    <span className="iv-tag">Тренировка · {target.label}</span>
    <h2>Перепиши свой ответ из хода «{entry.label.replace(/^Уточнение · /, '')}»</h2>
    <blockquote>{entry.answer}</blockquote>
    <p className="iv-muted">{move.hint}</p>
    <form className="iv-form" onSubmit={check}>
      <textarea value={text} rows={4} maxLength={1200} onChange={e => { setText(e.target.value); setChecked(null); }} placeholder="Новая версия ответа"/>
      <button className="iv-primary" type="submit" disabled={!text.trim()}>Проверить</button>
    </form>
    {checked && <p role="status" className={checked.grade >= 2 && !checked.error ? 'iv-feedback' : 'iv-warning'}>
      {checked.error ? checked.error
        : checked.grade >= 3 ? `Было ${before} из 3, стало 3 из 3. Ответ закрывает все признаки хода.`
        : checked.grade > before ? `Было ${before} из 3, стало ${checked.grade} из 3. Ещё не хватает: ${move.hint.toLowerCase()}`
        : `Пока ${checked.grade} из 3. Попробуй так: ${move.hint.toLowerCase()}`}
    </p>}
  </section>;
}

function Debrief({ run, onNext, onBack, onReview, reviewing, reviewError, onStudy }) {
  const result = run.configured ? null : debrief(run);
  let evaluated;
  try { evaluated = JSON.parse(run.review?.evaluation || 'null'); } catch { /* Plain text feedback. */ }
  const { seed, skeleton } = run;
  const weakest = result?.results?.length ? [...result.results].sort((a, b) => a.grade - b.grade)[0] : null;
  const weakLinks = weakest && weakest.grade < 2.5 ? linksForSkill(weakest.id) : null;
  const [review, setReview] = useState(null);
  useEffect(() => {
    if (weakLinks && run.id) setReview(scheduleReview({ runId: run.id, skillId: weakest.id, label: weakest.label }));
  }, [run.id]); // eslint-disable-line react-hooks/exhaustive-deps
  let comparison = null;
  try { comparison = compareWithPrevious(run, readRuns()); } catch { comparison = null; }
  const causal = !run.configured && skeleton.id === 'diagnosis' ? causalSummary(run) : null;
  return <>
    <button className="iv-text-button" onClick={onBack}><ArrowLeft size={18}/> Практика</button>
    <h1>Разбор собеса</h1>
    {result && <><section className="iv-scores" aria-label="Оценки">
      <div><strong>{result.final}</strong><span>Итого из 100</span></div>
      <div><strong>{result.quality}</strong><span>Качество</span></div>
      <div><strong>{result.penalty ? `−${result.penalty}` : '0'}</strong><span>За подсказки</span></div>
    </section>
    {comparison && <section className="iv-bubble iv-compare" aria-label="Сравнение с прошлым собесом">
      <h2>Сравнение с прошлым собесом</h2>
      <p>{comparison.previous.label}: {comparison.previous.final} → {result.final} ({comparison.delta >= 0 ? '+' : ''}{comparison.delta})</p>
      {comparison.changes.length > 0 ? <ul>{comparison.changes.map(skill => <li key={skill.id}>
        {skill.label}: {Number(skill.from.toFixed(1))} → {Number(skill.to.toFixed(1))} {skill.delta > 0 ? '▲' : '▼'}</li>)}</ul>
        : <p>Навыки остались на прежнем уровне.</p>}
      {comparison.changes.length > 0 && comparison.unchanged > 0 && <small>Остальные навыки без заметных изменений.</small>}
    </section>}
    {causal ? <section className="iv-bubble iv-causal" aria-label="Что доказано">
      <h2>Что показали данные</h2>
      <h3>Доказано</h3><ul>{causal.proven.map(item => <li key={item}>{item}</li>)}</ul>
      {causal.hypothesis && <><h3>Осталось гипотезой</h3><p>{causal.hypothesis}</p></>}
      <h3>Какая проверка различит версии</h3><p>{causal.check}</p>
      <h3>Что было в этой версии кейса</h3><p>{causal.outcome}. В пробном исправлении {causal.fixed}.</p>
    </section> : <section className="iv-bubble">
      <h2>{['discovery', 'segmentation'].includes(skeleton.id) ? 'Что показали данные' : 'Что произошло'}</h2>
      <p>{/[.!?…]$/.test(seed.truth.trim()) ? seed.truth : `${seed.truth.trim()}.`}</p>
      {seed.example && <p>Точка для сравнения с твоим решением — {seed.example.toLowerCase()}.</p>}
    </section>}</>}
    {run.configured && <section className="iv-bubble">
      <h2>Разбор кейса</h2>
      {Number.isFinite(run.review?.score?.final) && <div className="iv-scores" aria-label="Оценки">
        <div><strong>{run.review.score.final}</strong><span>Итого из 100</span></div>
        <div><strong>{run.review.score.quality}</strong><span>Качество</span></div>
        <div><strong>{run.review.score.hintPenalty ? `−${run.review.score.hintPenalty}` : '0'}</strong><span>За подсказки</span></div>
      </div>}
      {run.review && (evaluated ? <>
        {evaluated.summary && <p>{evaluated.summary}</p>}
        {[['strengths', 'Что получилось'], ['improvements', 'Что улучшить'], ['topTips', 'Что попробовать дальше']].map(([key, title]) =>
          Array.isArray(evaluated[key]) && evaluated[key].length > 0 &&
          <details key={key}><summary>{title}</summary><ul>{evaluated[key].filter(item => typeof item === 'string').map((item, i) => <li key={i}>{item}</li>)}</ul></details>)}
      </> : <CaseContent text={run.review.evaluation}/>)}
      {reviewing && <p role="status">Проверяем решение и аргументы…</p>}
      {reviewError && <p role="alert" className="iv-warning">{reviewError}</p>}
      {!run.review && !reviewing && <button className="iv-text-button" onClick={onReview}>Получить ИИ-разбор</button>}
    </section>}
    <section className="iv-debrief-section">
      <h2>Цепочка решений</h2>
      {skeleton.phases.map(phase => <details key={phase.id}>
        <summary>{phase.label}</summary>
        <ol>{run.history.filter(entry => entry.phase === phase.id).map(entry => <li id={`iv-answer-${entry.id}`} key={entry.id}>
          <strong>{entry.label}</strong>
          <p>{entry.choice === entry.answer ? (entry.choiceLabel || entry.answer) : <>{entry.choice && <strong>{entry.choiceLabel || entry.choice} · </strong>}{entry.answer}</>}</p>
          {entry.targetQuote && <small>Опирается на ответ «{entry.targetQuote}»</small>}
          {run.map.some(item => item.id === entry.id && item.revises) && <small>Выбор пересмотрен</small>}
        </li>)}</ol>
      </details>)}
    </section>
    {result && <><section className="iv-debrief-section">
      <h2>Оценка по критериям</h2>
      {result.results.map(row => <details key={row.id}>
        <summary>{row.label}<b>{Number(row.grade.toFixed(1))} / 3</b></summary>
        {row.quote && <blockquote>{row.quote}</blockquote>}
        <small>Связанный навык · {row.practice}</small>
      </details>)}
    </section>
    {result.errors.length > 0 && <section className="iv-bubble iv-warning"><h2>Сверка с данными</h2>
      {result.errors.map(entry => <div key={entry.id}><blockquote>{entry.answer}</blockquote><p>{entry.assessment.error}</p></div>)}
    </section>}
    <section className="iv-bubble"><h2>Как усилить решение</h2><p>{result.recommendation}</p></section>
    <Drill run={run} result={result}/></>}
    {onStudy && <section className="iv-bubble iv-study" aria-label="Чтобы подтянуть слабое место"><h2>Чтобы подтянуть слабое место</h2>
      {weakLinks ? <><p>Слабее всего в этом разборе: {weakest.label}.</p>
        <div className="iv-study-links"><button className="iv-text-button" onClick={() => onStudy('learning', { lessonId: weakLinks.lessonId })}>Урок: {weakLinks.lessonTitle} →</button><button className="iv-text-button" onClick={() => onStudy('theory', { chapter: weakLinks.chapter })}>Глава {weakLinks.chapter}: {weakLinks.chapterTitle} →</button></div></>
        : <><p>Короткая учёба по навыкам, которые просели в этом разборе.</p>
        <div className="iv-study-links"><button className="iv-text-button" onClick={() => onStudy('learning')}>Уроки по навыкам →</button><button className="iv-text-button" onClick={() => onStudy('theory')}>Теория по главам →</button><button className="iv-text-button" onClick={() => onStudy('cards')}>Карточки по понятиям →</button></div></>}
    </section>}
    {review && <section className="iv-bubble iv-recheck" aria-label="Повторная проверка"><h2>Проверим через {REVIEW_DAYS} дня</h2>
      <p>Навык «{review.label}» вернётся на главную, когда придёт время повторить.</p>
      <button className="iv-text-button" onClick={() => downloadFile(reviewIcs(review.due, review.label), 'hack-the-case-check.ics')}>Добавить в календарь →</button></section>}
    <button className="iv-primary" onClick={onNext}>Следующий собес <ArrowRight size={18}/></button>
  </>;
}

function shuffled(list, key) {
  let h = 2166136261;
  for (const ch of key) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  const rand = () => { h = Math.imul(h ^ (h >>> 15), 2246822507); h ^= h >>> 13; return (h >>> 0) / 4294967296; };
  const out = [...list];
  for (let i = out.length - 1; i > 0; i -= 1) { const j = Math.floor(rand() * (i + 1)); [out[i], out[j]] = [out[j], out[i]]; }
  return out;
}

export default function Interview({ onExit, onMenu = onExit, start: startOptions, onStudy, onRunChange }) {
  const [runs, setRuns] = useState(() => {
    const draft = readDraft();
    // Реплика интервьюера не переживает перезагрузку: не блокируем ход.
    return draft ? [{ ...draft, pendingReply: false }, ...readRuns()] : readRuns();
  });
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [id, setId] = useState(null);
  const [sessionSeconds, setSessionSeconds] = useState(0);
  const [saveError, setSaveError] = useState(false);
  const [turnError, setTurnError] = useState('');
  const [showFormat, setShowFormat] = useState('');
  const [preparing, setPreparing] = useState(false);
  const [setup, setSetup] = useState(null);
  const [generating, setGenerating] = useState(false);
  const [generationError, setGenerationError] = useState('');
  const [reviewing, setReviewing] = useState(null);
  const [reviewError, setReviewError] = useState(null);
  const generationLock = useRef(false);
  const reviewLock = useRef(false);
  const runsRef = useRef(runs);
  const started = useRef(null);
  const heading = useRef(null);
  const run = runs.find(item => item.id === id);
  const move = currentTurn(run);

  function setAll(next, persist = true) {
    runsRef.current = next;
    setRuns(next);
    if (!persist) return;
    try { saveRuns(next); setSaveError(false); }
    catch { setSaveError(true); }
  }

  function save(item) {
    const existing = runsRef.current.find(entry => entry.id === item.id);
    const nextItem = { ...item, updatedAt: Math.max(Date.now(), (existing?.updatedAt || 0) + 1) };
    const finished = nextItem.status === 'finished';
    setAll([nextItem, ...runsRef.current.filter(entry => entry.id !== item.id)], finished);
    if (!existing) {
      try { rememberRuns([nextItem]); }
      catch { setSaveError(true); }
    }
    try { saveDraft(nextItem); }
    catch { setSaveError(true); }
    if (finished) pushRun(nextItem).catch(() => {});
    return nextItem;
  }

  useEffect(() => {
    let mounted = true;
    try { discardLocalDrafts(); }
    catch { setSaveError(true); }
    discardRemoteDrafts().catch(() => {});
    pullRuns().then(remote => {
      if (!mounted) return;
      const next = mergeRuns(runsRef.current, remote);
      setAll(next);
      for (const item of next.slice(0, 5)) pushRun(item).catch(() => {});
    }).catch(() => {});
    return () => { mounted = false; };
  }, []);

  useEffect(() => {
    if (!startOptions) return;
    if (startOptions.setup) {
      openSetup(startOptions.setup === true ? undefined : startOptions.setup);
    } else if (startOptions.open) {
      const item = runsRef.current.find(entry => entry.id === startOptions.open);
      if (item) setId(item.id);
      else onMenu?.();
    } else if (startOptions.fromCase) {
      // Собес из сохранённого кейса: условие, данные и развилки берём из него, без нового запроса к ИИ.
      const { result, settings, label } = startOptions.fromCase;
      try {
        const item = save(configuredRun(result, settings, label));
        setId(item.id);
      } catch {
        const fallback = skeletons.find(entry => entry.id === (settings?.interviewType === 'product_execution' ? 'diagnosis' : 'discovery'));
        if (fallback) select(fallback);
      }
    } else if (startOptions.skeleton) {
      const skeleton = skeletons.find(entry => entry.id === startOptions.skeleton);
      if (skeleton) select(skeleton);
      else onMenu?.();
    }
  }, []);

  // Собес, открытый сразу при входе (с главной или по ссылке), заменяет адрес, а не добавляет шаг в историю.
  const autoOpened = useRef(Boolean(startOptions));
  useEffect(() => {
    onRunChange?.(id || (setup ? 'new' : null), autoOpened.current);
    if (id || setup) autoOpened.current = false;
  }, [id, Boolean(setup)]); // eslint-disable-line react-hooks/exhaustive-deps

  // Отдельного меню собесов нет: список, черновик и быстрый старт живут в «Практике».
  const shownSomething = useRef(false);
  useEffect(() => {
    if (run || setup) { shownSomething.current = true; return; }
    if (shownSomething.current || !startOptions) onMenu?.();
  }, [id, Boolean(run), Boolean(setup)]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    setTurnError('');
    heading.current?.focus({ preventScroll: true });
  }, [id, move?.id, run?.status]);

  useEffect(() => {
    if (run?.status !== 'active') return;
    function checkpoint() {
      const current = runsRef.current.find(item => item.id === id);
      if (started.current === null || current?.status !== 'active') return;
      save({ ...current, elapsed: current.elapsed + Math.max(0, Date.now() - started.current) });
      started.current = null;
    }
    function setVisibility() {
      if (document.hidden) checkpoint();
      else started.current = Date.now();
      setSessionSeconds(0);
    }
    setVisibility();
    const timer = setInterval(() => {
      if (started.current !== null) setSessionSeconds(Math.floor((Date.now() - started.current) / 1000));
    }, 500);
    document.addEventListener('visibilitychange', setVisibility);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', setVisibility);
      started.current = null;
    };
  }, [id, run?.status]);

  useEffect(() => {
    const opening = run?.status === 'briefing' || (run?.status === 'active' && run.history.length === 0);
    if (!opening || run.storyUsage || run.configured) return;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 2800);
    let mounted = true;
    setPreparing(true);
    Promise.resolve().then(() => api.interviewStory({ type: run.skeleton.id, industry: run.seed.industry, transaction: run.seed.transaction }, controller.signal))
      .catch(() => ({ story: '', usage: { input: 0, output: 0, cost: null } }))
      .then(({ story, usage }) => {
        if (!mounted) return;
        const current = runsRef.current.find(item => item.id === id);
        if (current && current.status !== 'finished' && !current.storyUsage) save({ ...current, story, storyUsage: usage });
        setPreparing(false);
      });
    return () => { mounted = false; clearTimeout(timeout); controller.abort(); };
  }, [id, run?.status, Boolean(run?.storyUsage)]);

  // Готовый сценарий начинается сразу с первого вопроса, условие открыто над ним.
  function select(skeleton) {
    const current = skeletons.find(entry => entry.id === skeleton.id) || skeleton;
    const item = save({ ...createRun(current, previousRuns(runsRef.current)), status: 'active' });
    setId(item.id);
    window.scrollTo({ top: 0, behavior: 'auto' });
    event('case_started', item);
    shown(item);
  }

  async function generate(settings, directionLabel) {
    if (generationLock.current) return;
    generationLock.current = true;
    setGenerating(true);
    setGenerationError('');
    try {
      const previous = previousRuns(runsRef.current).filter(item => item.configured);
      const sameIndustry = previous.filter(item => item.settings.industry === settings.industry);
      const sameDirection = previous.filter(item => item.settings.interviewType === settings.interviewType);
      const relevant = [...new Set([...sameIndustry, ...sameDirection])].slice(0, 12);
      const result = await api.generate({
        ...settings, trackId: 'product', mvp: true, detailedInterview: true,
        recentCases: relevant.map(item => item.seed.intro?.slice(0, 2000)).filter(Boolean),
        seenVariants: [...new Set(sameDirection.map(item => item.configured.variantId).filter(Boolean))],
        seenFingerprints: [...new Set([...sameIndustry, ...sameDirection].slice(0, 80).flatMap(item => item.configured.fingerprints))],
      });
      const item = save(configuredRun(result, settings, directionLabel));
      setSetup(null);
      setId(item.id);
      window.scrollTo({ top: 0, behavior: 'auto' });
    } catch (error) {
      setGenerationError(error.message || 'Не удалось создать собес. Попробуй ещё раз.');
    } finally {
      generationLock.current = false;
      setGenerating(false);
    }
  }

  async function review(item) {
    if (reviewLock.current || item.review) return;
    reviewLock.current = true;
    setReviewing(item.id);
    setReviewError(null);
    try {
      const { evaluation, score } = await api.evaluate(configuredReviewPayload(item));
      if (!evaluation?.trim()) throw new Error('Разбор не получился. Попробуй ещё раз.');
      const current = runsRef.current.find(entry => entry.id === item.id);
      if (current) save({ ...current, review: { evaluation, score } });
    } catch (error) {
      setReviewError({ id: item.id, message: error.message || 'Не удалось получить разбор. Ответы сохранены.' });
    } finally {
      reviewLock.current = false;
      setReviewing(null);
    }
  }

  function openSetup(settings = defaultInterviewSettings) {
    setGenerationError('');
    setId(null);
    setSetup(settings);
    window.scrollTo({ top: 0, behavior: 'auto' });
  }

  function shown(item) {
    const next = item.queue[0];
    if (next) event('turn_shown', item, { turn: item.history.length + 1, move: next.kind, phase: next.phase });
  }

  function start() {
    const item = save({ ...run, status: 'active' });
    window.scrollTo({ top: 0, behavior: 'auto' });
    event('case_started', item);
    shown(item);
  }

  function open(item) {
    setId(item.id);
    window.scrollTo({ top: 0, behavior: 'auto' });
    if (item.status === 'finished') event('debrief_opened', item);
  }

  useEffect(() => {
    if (!run || run.status === 'finished') return;
    const onRestore = event => {
      if (event.persisted) leave();
    };
    window.addEventListener('pageshow', onRestore);
    return () => window.removeEventListener('pageshow', onRestore);
  }, [id, run?.status]);

  function leave() {
    if (run && run.status !== 'finished') {
      const current = runsRef.current.find(item => item.id === run.id) || run;
      if (started.current !== null) save({ ...current, elapsed: current.elapsed + Math.max(0, Date.now() - started.current) });
      started.current = null;
      // Начатое интервью остаётся черновиком на 24 часа, пустое убираем.
      if (!current.history.length) {
        setAll(runsRef.current.filter(item => item.id !== run.id), false);
        try { clearDraft(run.id); } catch { /* ignore */ }
      }
      event('case_abandoned', run);
    }
    setConfirmLeave(false);
    setId(null);
    window.scrollTo({ top: 0, behavior: 'auto' });
  }

  function edit(patch) {
    const current = runsRef.current.find(item => item.id === run.id);
    if (current) save({ ...current, ...patch });
  }

  function useHint() {
    save({ ...run, hints: { ...run.hints, [move.id]: true } });
    event('hint_used', run, { turn: move.id, type: 'structure', penalty: 1 });
  }

  // Живой интервьюер: реакция, ответы на вопросы и данные по запросу между ходами ИИ-собеса.
  async function askInterviewer(before, turn, after) {
    const nextId = after.queue[0]?.id;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    let reply = { reaction: '', answers: [], reveal: [], newFacts: [], probe: '', covered: false };
    try {
      reply = await api.interviewReply(liveReplyPayload(before, turn, after), controller.signal);
    } catch { /* собес продолжается и без реплики */ }
    clearTimeout(timer);
    const latest = runsRef.current.find(item => item.id === after.id);
    if (!latest) return;
    const patched = applyLiveReply(latest, turn, nextId, reply);
    save(patched === latest ? { ...latest, pendingReply: false } : patched);
    if (reply.reveal?.length) for (const clue of reply.reveal) event('data_requested', after, { clue, live: true });
    if (patched.queue?.[0]?.id === `${turn.id}_probe`) event('live_probe', after, { turn: turn.id });
  }

  function submit(e) {
    e.preventDefault();
    const current = runsRef.current.find(item => item.id === run.id);
    if (current.queue[0]?.id !== move.id) return;
    const elapsed = started.current === null ? 0 : Date.now() - started.current;
    const item = advance(current, current.draft, current.choice, elapsed);
    if (item.requestError) { save({ ...item, requestError: '' }); setTurnError(item.requestError); return; }
    if (item === current) return;
    started.current = document.hidden ? null : Date.now();
    setSessionSeconds(0);
    const live = item.configured && item.status === 'active';
    save(live ? { ...item, pendingReply: true } : item);
    if (live) askInterviewer(current, move, item);
    window.scrollTo({ top: 0, behavior: 'auto' });
    const entry = item.history.at(-1);
    event('turn_answered', item, { turn: entry.id, length: entry.answer.length, elapsedMs: elapsed, targetId: entry.targetId, grade: entry.assessment?.grade });
    for (const clue of entry.opened) event('data_requested', item, { clue });
    if (entry.kind === 'CHALLENGE') event('challenge_answered', item, { targetId: entry.targetId, revised: !!item.map.find(row => row.id === entry.id)?.revises });
    if (item.status === 'finished') {
      if (item.configured) {
        event('case_finished', item);
        review(item);
      } else {
        const { final, quality, penalty } = debrief(item);
        event('case_finished', item, { final, quality, penalty, inputTokens: item.storyUsage?.input || 0, outputTokens: item.storyUsage?.output || 0, costRub: item.storyUsage?.cost ?? null });
      }
      event('debrief_opened', item);
    } else shown(item);
  }

  const selected = move && targetEntry(run, move);
  const phaseIndex = run && move ? run.skeleton.phases.findIndex(phase => phase.id === move.phase) : 0;
  const seconds = run ? Math.max(0, run.skeleton.minutes * 60 - Math.floor(run.elapsed / 1000) - sessionSeconds) : 0;
  const clock = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
  const priorData = run?.configured ? [...new Map([...run.history.map(entry => run.configured.graph[entry.id]), ...revealedSlices(run)]
    .filter(step => step?.caseEvidence && step.caseEvidence !== move?.caseEvidence).map(step => [step.id, step])).values()] : [];
  const justRevealed = run?.configured ? revealedSlices(run).filter(step => run.lastRevealed?.includes(step.id)) : [];
  const remaining = run?.configured ? configuredRemaining(run) : run?.queue.length;
  const rawOptions = move?.options === 'segments' ? run.seed.groups : move?.options;
  // Порядок вариантов зависит от попытки и хода, а не от того, какой из них верный.
  const options = rawOptions && !run?.configured ? shuffled(rawOptions, `${run.id}:${move.id}`) : rawOptions;

  return <div className="iv-shell"><div className="iv-panel">
    {saveError && <p role="alert" className="iv-warning">Не удалось сохранить историю в браузере.</p>}
    {setup && <InterviewSetup presets={skeletons} onPreset={skeleton => { setSetup(null); select(skeleton); }} initial={setup} busy={generating} error={generationError} onGenerate={generate} onBack={() => setSetup(null)}/>}
    {run?.status === 'briefing' && <>
      <button className="iv-text-button" onClick={leave}><ArrowLeft size={18}/> Практика</button>
      <h1 ref={heading} tabIndex={-1}>{run.skeleton.title}</h1>
      <div className="iv-person"><span>{run.seed.profile[0]}</span><div><strong>{run.seed.profile}</strong><small>Интервьюер · {run.seed.industry}</small></div></div>
      <InterviewBrief run={run}/>
      {run.configured && <p className="iv-muted">{run.skeleton.label} · {run.settings.difficulty}</p>}
      <h2>Этапы собеса</h2>
      <ol className="iv-phases">{run.skeleton.phases.map(phase => <li key={phase.id}>{phase.label}</li>)}</ol>
      <p className="iv-muted">{run.configured ? `Около ${remaining} ходов. Вопросы и данные зависят от твоего выбора.` : `${plan(run.skeleton).length} ходов по плану. Вопросы меняются по ходу собеса.`}</p>
      <p className="iv-muted">Если выйти, ответы сохранятся на 24 часа.</p>
      {preparing && !run.configured && <div className="iv-loading" role="status">Готовим брифинг…</div>}
      <button className="iv-primary" onClick={start} disabled={preparing && !run.configured}>Начать собес <ArrowRight size={18}/></button>
    </>}
    {run?.status === 'active' && move && <>
      <div className="iv-progress"><button aria-label="Выйти из собеса" onClick={() => run.history.length ? setConfirmLeave(true) : leave()}><X size={18}/></button><strong>Ход {run.history.length + 1}</strong><span aria-label="Осталось времени"><Clock3 size={15}/> {clock}</span></div>
      {confirmLeave && <div className="iv-bubble iv-confirm" role="alertdialog" aria-label="Выйти из собеса?">
        <h2>Выйти из собеса?</h2>
        <p className="iv-muted">Ответы сохранятся на 24 часа. Продолжишь с хода {run.history.length + 1}.</p>
        <button type="button" className="iv-primary" onClick={() => setConfirmLeave(false)}>Остаться</button>
        <button type="button" className="iv-card" onClick={leave}>Выйти и сохранить</button>
      </div>}
      <div className="iv-phase-status"><span>Фаза {phaseIndex + 1} из {run.skeleton.phases.length} · {run.skeleton.phases[phaseIndex].label}</span><div aria-hidden="true">{run.skeleton.phases.map((phase, i) => <i className={i <= phaseIndex ? 'iv-phase-on' : ''} key={phase.id}/>)}</div></div>
      <div className="iv-turn-context">
        <InterviewCondition key={move.id} run={run} open={run.history.length === 0 && !run.configured}/>
      </div>
      {seconds === 0 && <p className="iv-muted">Плановое время вышло. Можно закончить без штрафа.</p>}
      {(run.lastReply || run.answers?.length > 0) && <div className="iv-bubble iv-answers" role="status" aria-label="Ответ интервьюера">
        <div className="iv-who"><span aria-hidden="true">{run.seed.profile[0]}</span><small>{run.seed.profile} · отвечает</small></div>
        {[run.lastReply, ...(run.answers || [])].filter(Boolean).map(answer => <p key={answer}>{answer}</p>)}
      </div>}
      {run.pendingReply && <p className="iv-typing" role="status"><span aria-hidden="true">{run.seed.profile[0]}</span>{run.seed.profile} думает над твоим ответом…</p>}
      {justRevealed.map(step => <section className="iv-data" key={step.id} aria-label="Данные по твоему запросу">
        <p className="iv-feedback"><Check size={16}/> Данные по твоему запросу</p><CaseContent text={step.caseEvidence}/></section>)}
      {run.history.at(-1)?.opened.length > 0 && <p className="iv-feedback" role="status"><Check size={16}/> {run.dataNote || 'Улика открыта и добавлена в карту'}</p>}
      {run.history.at(-1)?.assessment?.error && <p className="iv-warning" role="status">{run.history.at(-1).assessment.error}</p>}
      {run.history.at(-1)?.assessment?.causal && <p className="iv-warning" role="status">{run.history.at(-1).assessment.causal}</p>}
      <div className={move.kind === 'CHALLENGE' ? 'iv-bubble iv-challenge' : 'iv-bubble'}>
        {['ASK', 'DATA', 'DEMAND'].includes(move.kind) && <div className="iv-who"><span aria-hidden="true">{run.seed.profile[0]}</span><small>{run.seed.profile} · интервьюер</small></div>}
        {['CHALLENGE', 'CLARIFY'].includes(move.kind) && <span className="iv-tag">Уточнение интервьюера</span>}
        {move.kind === 'TWIST' && <span className="iv-tag">Новое условие</span>}
        {run.lastReaction && <p className="iv-reaction">{run.lastReaction}</p>}
        {selected && (move.kind === 'CHALLENGE' || run.configured) && <p className="iv-ref">Твой ответ · {selected.label}: {selected.value}</p>}
        {move.kind === 'TWIST' && !run.configured && <p>{run.seed.twist}</p>}
        <h1 className="iv-question" ref={heading} tabIndex={-1}>{move.prompt}</h1>
        {move.answerFormat && (!run.configured || showFormat === move.id) && <p className="iv-answer-format" id="iv-answer-format">
          <strong>{options ? 'Как выбрать. ' : 'Что написать. '}</strong>{move.answerFormat}
        </p>}
        {move.answerFormat && run.configured && showFormat !== move.id && <button type="button" className="iv-text-button" onClick={() => setShowFormat(move.id)}>Как лучше ответить?</button>}
      </div>
      {move.scene && run.configured && <div className="iv-data"><CaseContent text={move.scene}/></div>}
      {move.caseEvidence && <section className="iv-data" aria-label="Данные по твоему запросу"><CaseContent text={move.caseEvidence}/></section>}
      {priorData.length > 0 && <details className="iv-opened"><summary>Открытые данные ({priorData.length})</summary>
        {priorData.map(step => <section className="iv-data" key={step.id}><CaseContent text={step.caseEvidence}/></section>)}
      </details>}
      <Table value={run.seed.scenes[move.scene || move.public]}/>
      {move.evidence && <div className="iv-locked-list" aria-label="Доступные данные">
        {run.seed.clues.filter(clue => move.evidence.includes(clue.id) && !run.opened.includes(clue.id)).map(clue =>
          <button type="button" className="iv-locked" key={clue.id} onClick={() => edit({ draft: clue.title })}><Lock size={15}/> {clue.title}</button>)}
        {move.evidence.includes('detail') && <p className="iv-locked"><Lock size={15}/> Детализация группы — назови, какой</p>}
      </div>}
      {run.opened.length > 0 && <details className="iv-opened" open={run.history.at(-1)?.opened.length > 0 || undefined}><summary>Открытые улики ({run.opened.length})</summary>
        {run.seed.clues.filter(clue => run.opened.includes(clue.id)).map(clue => <Table key={clue.id} value={clue}/>)}
      </details>}
      <DecisionMap entries={run.map}/>
      <form className="iv-form iv-turn-form" onSubmit={submit}>
        {options && <fieldset aria-describedby={move.answerFormat ? 'iv-answer-format' : undefined}><legend>{run.configured || move.justify ? 'Выбери один вариант' : 'Выбери один вопрос'}</legend>{options.map(option =>
          <button type="button" key={option} aria-pressed={run.choice === option} onClick={() => edit({ choice: option })}>{optionLabel(move, option)}</button>)}</fieldset>}
        {(!options || move.justify || run.hints[move.id]) && <label> {move.justify ? 'Почему этот вариант?' : move.evidence ? 'Какие данные запросишь?' : 'Твой ответ'}
          <textarea aria-describedby={move.answerFormat ? 'iv-answer-format' : undefined} value={run.draft} rows={3} maxLength={1200} onChange={e => edit({ draft: e.target.value })} placeholder={move.evidence ? 'Напиши, что с чем сравнить' : 'Ответь своими словами'}/>
        </label>}
        {turnError && <p role="alert" className="iv-warning">{turnError}</p>}
        {run.hints[move.id] ? <p className="iv-hint">{move.hint} <small>−1 балл к итогу</small></p>
          : (!run.configured ? move.hint : move.kind !== 'CLARIFY' && move.hint && move.hint !== move.answerFormat) && <button className="iv-text-button" type="button" onClick={useHint}>Подсказка · −1 балл</button>}
        <button className="iv-primary" type="submit" disabled={move.justify ? !run.choice || !run.draft.trim() : !run.choice && !run.draft.trim()}>
          {move.kind === 'DEMAND' ? 'Завершить собес' : move.kind === 'DATA' && move.evidence ? 'Запросить данные' : options && !move.justify ? (run.configured ? 'Подтвердить выбор' : 'Спросить') : 'Ответить'} <ArrowRight size={18}/>
        </button>
      </form>
    </>}
    {run?.status === 'finished' && <Debrief run={run} onStudy={onStudy} onBack={leave} onReview={() => review(run)} reviewing={reviewing === run.id} reviewError={reviewError?.id === run.id ? reviewError.message : ''}
      onNext={() => { event('next_case_clicked', run); if (run.configured) openSetup(run.settings); else select(run.skeleton); }}/>}
  </div></div>;
}
