import React, { useEffect, useRef, useState } from 'react';
import { ArrowRight, Check, Lightbulb, Timer, X } from 'lucide-react';
import { api2 } from '../api/client.js';
import { FactView } from './Facts.jsx';

// Режимы практики 2.0 (I01): быстрая практика, обучение, полный кейс с материалами, тестовое и защита.

export function Countdown({ deadline, onExpire }) {
  const [left, setLeft] = useState(() => deadline - Date.now());
  const fired = useRef(false);
  useEffect(() => {
    const id = setInterval(() => {
      const value = deadline - Date.now();
      setLeft(value);
      if (value <= 0 && !fired.current) { fired.current = true; onExpire(); }
    }, 1000);
    return () => clearInterval(id);
  }, [deadline, onExpire]);
  const sec = Math.max(0, Math.round(left / 1000));
  const text = `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
  return <span className={`p2-timer${sec < 120 ? ' p2-timer-low' : ''}`} role="timer" aria-label={`Осталось ${text}`}><Timer size={15}/> {text}</span>;
}

export function HintButton({ attempt, onAttempt, onEvent }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  if (!attempt.settings?.hints) return null;
  async function ask() {
    setBusy(true);
    try {
      const data = await api2.hint(attempt.id);
      setText(data.hint); onAttempt(data.attempt); onEvent('interview_hint_used', data.attempt);
    } catch (err) { setText(err.message); } finally { setBusy(false); }
  }
  return <div className="p2-hint">
    <button type="button" className="iv-text-button" onClick={ask} disabled={busy}><Lightbulb size={16}/> Подсказка{attempt.hints ? ` (${attempt.hints})` : ''}</button>
    {text && <p className="p2-note" role="status">{text} <small>Подсказки учитываются в самостоятельности, а не в качестве ответа.</small></p>}
  </div>;
}

export function Materials({ attempt, onAttempt, onEvent }) {
  const [open, setOpen] = useState(null);
  const [error, setError] = useState('');
  async function show(id) {
    setError('');
    const known = attempt.revealed.find(f => f.id === id);
    if (known) { setOpen(known); return; }
    try {
      const data = await api2.material(attempt.id, id);
      setOpen(data.fact); onAttempt(data.attempt); onEvent('case_data_revealed', data.attempt, { factId: id });
    } catch (err) { setError(err.message); }
  }
  return <section className="iv-bubble p2-materials" aria-label="Материалы">
    <h2>Материалы</h2>
    <p className="p2-muted">Открывай то, что нужно для решения. Что открыто и когда — видно в разборе.</p>
    <ul>{attempt.materials.map(m => <li key={m.id}><button type="button" className="iv-text-button" aria-pressed={open?.id === m.id} onClick={() => show(m.id)}>
      {m.opened ? <Check size={14}/> : null} {m.title}</button></li>)}</ul>
    {error && <p className="iv-warning" role="alert">{error}</p>}
    {open && <FactView fact={open}/>}
  </section>;
}

export function QuickView({ attempt }) {
  return <section className="iv-bubble p2-ask p2-quick" aria-label="Вопрос быстрой практики">
    <small>Быстрая практика · {attempt.rubric.find(r => r.required)?.label}</small>
    <p>{attempt.quick?.question}</p>
    {attempt.revealed.filter(f => (attempt.quick?.facts || []).includes(f.id)).map(f => <FactView key={f.id} fact={f}/>)}
  </section>;
}

export function LearningView({ attempt, onAttempt, onDone, onEvent }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const log = attempt.learningLog || [];
  const solved = id => log.some(item => item.step === id && item.correct);
  const current = attempt.learning.find(step => !solved(step.id));
  async function choose(step, option) {
    setBusy(true); setError('');
    try {
      const data = await api2.learn(attempt.id, step, option);
      onAttempt(data.attempt);
      if (step === 'cause') onEvent('case_hypothesis_submitted', data.attempt, { correct: data.result.correct });
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  }
  const firstTry = attempt.learning.filter(step => log.find(item => item.step === step.id)?.correct).length;
  return <div className="p2-learning">
    {attempt.learning.map(step => {
      const answers = log.filter(item => item.step === step.id);
      if (!answers.length && step !== current) return null;
      return <section key={step.id} className="iv-bubble" aria-label={step.question}>
        <h2>{step.question}</h2>
        <div className="p2-options" role="group" aria-label="Варианты">{step.options.map(o => {
          const picked = answers.find(a => a.option === o.id);
          return <button key={o.id} type="button" className={`iv-card p2-option${picked ? (picked.correct ? ' p2-ok' : ' p2-bad') : ''}`}
            disabled={busy || solved(step.id)} onClick={() => choose(step.id, o.id)}>
            {picked && (picked.correct ? <Check size={16} aria-label="Верно"/> : <X size={16} aria-label="Неверно"/>)} {o.text}</button>;
        })}</div>
        {answers.map((a, i) => <div key={i} className={`p2-explain ${a.correct ? 'p2-ok' : 'p2-bad'}`}>
          <p><strong>{a.correct ? 'Верно.' : 'Не лучший выбор.'}</strong> {a.consequence}</p>
          {a.fact && <FactView fact={a.fact}/>}
          <p className="p2-muted">{a.explanation}</p>
          {!a.correct && i === answers.length - 1 && !solved(step.id) && <p className="p2-note">Попробуй ещё раз.</p>}
        </div>)}
      </section>;
    })}
    {error && <p className="iv-warning" role="alert">{error}</p>}
    {!current && <section className="iv-bubble" aria-live="polite">
      <h2>Обучение пройдено</h2>
      <p>С первой попытки верно {firstTry} из {attempt.learning.length}.</p>
      <button type="button" className="iv-primary" onClick={onDone}>Закрепить: пройти кейс как собеседование <ArrowRight size={18}/></button>
    </section>}
  </div>;
}

export function TakehomeEditor({ attempt, onSubmit, busy }) {
  const [text, setText] = useState(attempt.draft || '');
  const [saved, setSaved] = useState('');
  const timer = useRef(null);
  useEffect(() => () => clearTimeout(timer.current), []);
  function change(value) {
    setText(value); setSaved('Сохраняем…');
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      api2.draft(attempt.id, value).then(() => setSaved('Черновик сохранён')).catch(() => setSaved('Не сохранилось. Текст остаётся здесь, попробуй ещё раз.'));
    }, 800);
  }
  return <form className="iv-form p2-takehome" onSubmit={e => { e.preventDefault(); if (text.trim()) onSubmit(text.trim()); }}>
    <label>Решение
      <textarea value={text} onChange={e => change(e.target.value)} rows={16} maxLength={20000}
        placeholder="Цель и разрыв, данные и вывод, версия причины и альтернативы, решение, метрики, риски, итог"/>
    </label>
    <p className="p2-note" role="status">{saved || 'Без таймера. Черновик сохраняется на сервере, можно вернуться позже.'}</p>
    <button className="iv-primary" type="submit" disabled={!text.trim() || busy}>{busy ? 'Проверяем…' : 'Сдать решение'} <ArrowRight size={18}/></button>
  </form>;
}

export function DefenseView({ attempt, onAttempt, onEvent }) {
  const [answer, setAnswer] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const defense = attempt.defense;
  async function begin() {
    setBusy(true); setError('');
    try { onAttempt(await api2.defense(attempt.id)); } catch (err) { setError(err.message); } finally { setBusy(false); }
  }
  async function send(e) {
    e.preventDefault();
    if (!answer.trim()) return;
    setBusy(true); setError('');
    try {
      const next = await api2.defenseAnswer(attempt.id, answer.trim());
      onAttempt(next); setAnswer('');
      onEvent('interview_answer_submitted', next, { phase: 'defense' });
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  }
  if (!defense) return <section className="iv-bubble"><h2>Защита решения</h2>
    <p className="p2-muted">Интервьюер задаст вопросы по твоим тезисам. Решение и защита оцениваются отдельно.</p>
    <button type="button" className="iv-primary" onClick={begin} disabled={busy}>Начать защиту <ArrowRight size={18}/></button>
    {error && <p className="iv-warning" role="alert">{error}</p>}</section>;
  const index = defense.answers.length;
  const question = defense.questions[index];
  return <section className="iv-bubble p2-defense" aria-label="Защита">
    <h2>Защита решения</h2>
    {defense.questions.length === 0 && <p>Вопросов к тезисам нет: проявленные навыки на уровне 3–4.</p>}
    {defense.answers.map((a, i) => <div key={i} className="p2-defense-item">
      <p className="p2-muted">{a.question}</p><p>{a.answer}</p>
      <small>Навык: {a.before ?? '—'} → {a.after ?? '—'} из 4{a.remaining ? ` · осталось: ${a.remaining}` : ''}</small>
    </div>)}
    {question && <form className="iv-form" onSubmit={send}>
      <p className="p2-ask-text">{question.text}</p>
      <label>Ответ<textarea value={answer} onChange={e => setAnswer(e.target.value)} rows={4} maxLength={4000}/></label>
      <button className="iv-primary" type="submit" disabled={busy || !answer.trim()}>{busy ? 'Проверяем…' : 'Ответить'} <ArrowRight size={18}/></button>
    </form>}
    {defense.result && <p aria-live="polite"><strong>Защита: {defense.result.score ?? '—'} из 100.</strong> Решение: {Math.round(defense.result.solution_total ?? 0)} из 100. {defense.result.note}</p>}
    {error && <p className="iv-warning" role="alert">{error}</p>}
  </section>;
}

export function Rating({ onRate }) {
  const [value, setValue] = useState(null);
  return <div className="p2-rating" role="group" aria-label="Насколько полезен разбор">
    <span>Разбор был полезен?</span>
    {[1, 2, 3, 4, 5].map(n => <button key={n} type="button" aria-pressed={value === n} onClick={() => { setValue(n); onRate(n); }}>{n}</button>)}
    {value && <small>Спасибо</small>}
  </div>;
}
