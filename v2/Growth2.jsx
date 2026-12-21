import React, { useEffect, useState } from 'react';
import { ArrowLeft, ArrowRight, BookOpen, FileUp } from 'lucide-react';
import { api2 } from '../api/client.js';
import { track2 as track } from './track2.js';
import '../interviews/interview.css';
import './practice2.css';

// Развитие навыков (E05), упражнения, вакансия и своё тестовое (I05).

const TABS = [['skills', 'Навыки'], ['exercises', 'Упражнения'], ['vacancy', 'Вакансия'], ['own', 'Своё тестовое']];

function fmtDate(ms) {
  return new Date(ms).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' });
}

export function Exercise({ exercise, onDone }) {
  const [answer, setAnswer] = useState('');
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  async function submit(e) {
    e.preventDefault();
    setError('');
    try {
      const res = await api2.exercise(exercise.id, answer);
      setResult(res); onDone?.(res);
      track('retry_submitted', { exerciseId: exercise.id, skill: exercise.skill, score: res.score, phase: 'exercise' });
    } catch (err) { setError(err.message); }
  }
  return <form className="iv-bubble iv-form p2-exercise" onSubmit={submit} aria-label={exercise.kindLabel}>
    <small>{exercise.kindLabel} · {exercise.industry} · {exercise.minutes} мин</small>
    <p>{exercise.prompt}</p>
    <label>Ответ<textarea value={answer} onChange={e => setAnswer(e.target.value)} rows={4} maxLength={3000}/></label>
    <button className="iv-primary" type="submit" disabled={!answer.trim()}>Проверить <ArrowRight size={18}/></button>
    {result && <div aria-live="polite"><p><strong>{result.score} из 4.</strong> {result.found.length ? `Есть: ${result.found.join(', ')}.` : ''} {result.missing.length ? `Не хватает: ${result.missing.join(', ')}.` : ''}</p>
      {result.explain && <p className="p2-muted">{result.explain}</p>}</div>}
    {error && <p className="iv-warning" role="alert">{error}</p>}
  </form>;
}

function Skills({ onStudy, onStartCase }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [intervals, setIntervals] = useState('');
  const [saved, setSaved] = useState('');
  useEffect(() => {
    api2.profile().then(p => { setData(p); setIntervals(p.intervals.join(', ')); }).catch(err => setError(err.message));
  }, []);
  async function saveIntervals(e) {
    e.preventDefault();
    const values = intervals.split(/[,\s]+/).filter(Boolean).map(Number);
    try { const res = await api2.profileSettings(values); setSaved(`Интервалы: ${res.intervals.join(', ')} дн.`); } catch (err) { setSaved(err.message); }
  }
  if (error) return <p className="iv-warning" role="alert">{error}</p>;
  if (!data) return <p role="status">Собираем историю навыков…</p>;
  const rec = data.recommendation;
  return <div className="p2-skills">
    {data.skills.length === 0 && <p className="p2-muted">Пока нет оценённых ответов. Пройди быструю практику или кейс — здесь появится карта навыков.</p>}
    {rec && <section className="iv-bubble p2-rec" aria-label="Что повторить">
      <h2>Повторить: {rec.label.toLowerCase()}</h2>
      <p>{rec.why}.</p>
      <div className="p2-learn">
        {rec.lesson && <button type="button" className="iv-text-button" onClick={() => { track('theory_opened', { skill: rec.skill }); onStudy('learning', { lessonId: rec.lesson }); }}><BookOpen size={16}/> Урок</button>}
        {rec.chapter && <button type="button" className="iv-text-button" onClick={() => onStudy('theory', { chapter: rec.chapter })}>Глава {rec.chapter}</button>}
        {rec.case && <button type="button" className="iv-text-button" onClick={() => onStartCase(rec.case.id, 'quick', rec.skill)}>Быстрая практика: {rec.case.title} ({rec.case.industry})</button>}
      </div>
      {rec.transfer && <p className="p2-note">Задание из другой отрасли — проверим, переносится ли навык.</p>}
      {rec.exercise && <Exercise exercise={rec.exercise}/>}
      {!rec.exercise && rec.exercise_text && <p>Упражнение: {rec.exercise_text}</p>}
    </section>}
    {data.skills.length > 0 && <section className="iv-bubble" aria-label="Карта готовности">
      <h2>Карта готовности</h2>
      <p className="p2-muted">Самостоятельные ответы и ответы с помощью (подсказки, исправления, защита, упражнения) показаны отдельно. Данных: {data.volume.attempts} попыток, {data.volume.observations} наблюдений.</p>
      <div className="p2-table-wrap"><table className="p2-skill-table">
        <thead><tr><th scope="col">Навык</th><th scope="col">Сам</th><th scope="col">С помощью</th><th scope="col">Динамика</th><th scope="col">Повтор</th></tr></thead>
        <tbody>{data.skills.map(s => <tr key={s.skill}>
          <th scope="row">{s.label}{s.repeated_errors.length > 0 && <small>Повторяется: {s.repeated_errors[0]}</small>}</th>
          <td>{s.independent.average ?? '—'}{s.independent.count ? <small> ({s.independent.count})</small> : ''}</td>
          <td>{s.with_help.average ?? '—'}{s.with_help.count ? <small> ({s.with_help.count})</small> : ''}</td>
          <td>{s.trend.length >= 2 ? s.trend.map(t => t.score).join(' → ') : <small>{s.trend_note}</small>}</td>
          <td>{s.due ? <strong>пора</strong> : fmtDate(s.next_review_at)}</td>
        </tr>)}</tbody>
      </table></div>
      <p className="p2-muted">{data.note}</p>
    </section>}
    <form className="iv-bubble iv-form" onSubmit={saveIntervals} aria-label="Интервалы повторения">
      <label>Интервалы повторения, дни<input value={intervals} onChange={e => setIntervals(e.target.value)} inputMode="numeric"/></label>
      <small className="p2-muted">Хороший результат удлиняет интервал, слабый возвращает к первому.</small>
      <button type="submit" className="iv-card">Сохранить</button>
      {saved && <p className="p2-note" role="status">{saved}</p>}
    </form>
  </div>;
}

function Exercises() {
  const [items, setItems] = useState([]);
  const [kind, setKind] = useState('');
  useEffect(() => { api2.exercises().then(d => setItems(d.exercises)).catch(() => {}); }, []);
  const kinds = [...new Map(items.map(e => [e.kind, e.kindLabel])).entries()];
  const shown = items.filter(e => !kind || e.kind === kind);
  return <div className="p2-exercises">
    <select aria-label="Вид упражнения" value={kind} onChange={e => setKind(e.target.value)}><option value="">Все виды</option>{kinds.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
    {shown.map(e => <Exercise key={e.id} exercise={e}/>)}
  </div>;
}

function VacancyView({ onStartCase }) {
  const [text, setText] = useState('');
  const [res, setRes] = useState(null);
  const [error, setError] = useState('');
  async function submit(e) {
    e.preventDefault(); setError('');
    try { setRes(await api2.vacancy(text)); track('case_catalog_opened', { source: 'vacancy' }); } catch (err) { setError(err.message); }
  }
  return <div className="p2-vacancy">
    <form className="iv-form" onSubmit={submit}>
      <label>Текст вакансии<textarea value={text} onChange={e => setText(e.target.value)} rows={10} maxLength={20000}/></label>
      <p className="p2-muted">Текст разбирается на нашем сервере правилами, без отправки во внешнюю модель, и не сохраняется.</p>
      <button className="iv-primary" type="submit" disabled={text.trim().length < 20}>Разобрать <ArrowRight size={18}/></button>
    </form>
    {error && <p className="iv-warning" role="alert">{error}</p>}
    {res && <div className="p2-vac-result">
      <section className="iv-bubble"><h2>Явные требования</h2>
        {res.explicit.length === 0 ? <p className="p2-muted">Явных требований не нашлось.</p> : <ul>{res.explicit.map((r, i) => <li key={i}><blockquote>«{r.fragment}»</blockquote></li>)}</ul>}</section>
      {res.inferred.length > 0 && <section className="iv-bubble"><h2>Выводы из описания задач</h2>
        <ul>{res.inferred.map((r, i) => <li key={i}><blockquote>«{r.fragment}»</blockquote><small>{r.note}</small></li>)}</ul></section>}
      {res.context.length > 0 && <section className="iv-bubble"><h2>Контекст</h2><ul>{res.context.map(c => <li key={c}>{c}</li>)}</ul></section>}
      <section className="iv-bubble"><h2>Что проверить у себя</h2>
        <ul>{res.competencies.map(c => <li key={c.skill}><strong>{c.label}</strong></li>)}</ul>
        {res.cases.length > 0 && <><h3>Кейсы</h3><ul>{res.cases.map(c => <li key={c.id}><button type="button" className="iv-text-button" onClick={() => onStartCase(c.id, 'interview')}>{c.title} · {c.label}</button></li>)}</ul></>}
        <h3>План подготовки</h3><ol>{res.plan.map(p => <li key={p}>{p}</li>)}</ol></section>
      {res.ignored.length > 0 && <p className="iv-warning">{res.ignored.length} фрагмент похож на инструкцию для ИИ и не учитывается.</p>}
      <p className="p2-muted">{res.disclaimer}</p>
    </div>}
  </div>;
}

function toBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
    reader.onerror = () => reject(new Error('Файл не удалось прочитать'));
    reader.readAsDataURL(file);
  });
}

export function OwnTakehome() {
  const [task, setTask] = useState('');
  const [parts, setParts] = useState([]);
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [result, setResult] = useState(null);
  const [answer, setAnswer] = useState('');
  const [busy, setBusy] = useState(false);
  async function pick(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(''); setNote('');
    if (file.size > 5 * 1024 * 1024) { setError('Файл больше 5 МБ.'); return; }
    try {
      const data = await api2.upload(file.name, await toBase64(file));
      setParts(data.parts); setNote(data.note || `Извлечено: ${data.parts.length} ${data.kind === 'pptx' ? 'слайдов' : data.kind === 'pdf' ? 'страниц' : 'часть'}. Проверь и исправь текст перед отправкой.`);
      if (data.warnings?.length) setNote(n => `${n} ${data.warnings.join(' ')}`);
    } catch (err) { setError(err.message); }
    e.target.value = '';
  }
  async function submit(e) {
    e.preventDefault(); setBusy(true); setError('');
    try { setResult(await api2.own({ title: 'Своё тестовое', task, parts })); track('case_solution_submitted', { source: 'own' }); }
    catch (err) { setError(err.message); } finally { setBusy(false); }
  }
  async function defend(e) {
    e.preventDefault(); setBusy(true);
    try { setResult(await api2.ownDefense(result.id, answer)); setAnswer(''); } catch (err) { setError(err.message); } finally { setBusy(false); }
  }
  if (result) {
    const ev = result.evaluation;
    const d = result.defense;
    const q = d.questions[d.answers.length];
    return <div className="p2-own">
      <section className="iv-bubble"><h2>Решение: {ev.score} из 100</h2>
        <p className="p2-muted">{ev.method}</p>
        <ul>{ev.checks.map(c => <li key={c.name}>{c.name}: {c.got} из {c.total}</li>)}</ul>
        {ev.arithmetic.map((a, i) => <p key={i} className="iv-warning">{a.where}: «{a.quote}» — получается {a.expected}.</p>)}
        {ev.coverage.filter(c => !c.covered).map((c, i) => <p key={i}>Не закрыт пункт условия: «{c.task}»</p>)}
      </section>
      <section className="iv-bubble p2-defense"><h2>Защита</h2>
        {d.answers.map((a, i) => <div key={i} className="p2-defense-item"><p className="p2-muted">{a.question}</p><p>{a.answer}</p><small>{a.score} из 4{a.found.length ? ` · ${a.found.join(', ')}` : ''}</small></div>)}
        {q && <form className="iv-form" onSubmit={defend}><p className="p2-ask-text">{q.text}</p>
          <label>Ответ<textarea value={answer} onChange={e => setAnswer(e.target.value)} rows={4}/></label>
          <button className="iv-primary" type="submit" disabled={busy || !answer.trim()}>Ответить <ArrowRight size={18}/></button></form>}
        {d.result && <p><strong>Защита: {d.result.score} из 100.</strong> Решение: {d.result.solution_score} из 100. {d.result.note}</p>}
      </section>
    </div>;
  }
  return <form className="iv-form p2-own" onSubmit={submit}>
    <p className="p2-muted">Файл (.txt, .md, .pdf, .pptx до 5 МБ) читается на нашем сервере: извлекаем только текст, макросы и встроенные объекты не открываем, файл не сохраняем и не передаём во внешнюю модель. В аналитику файлы и тексты не попадают.</p>
    <label>Условие тестового<textarea value={task} onChange={e => setTask(e.target.value)} rows={5} maxLength={20000}/></label>
    <label className="p2-upload"><FileUp size={16}/> Загрузить решение<input type="file" accept=".txt,.md,.pdf,.pptx" onChange={pick}/></label>
    {note && <p className="p2-note" role="status">{note}</p>}
    {parts.length === 0 && <button type="button" className="iv-text-button" onClick={() => setParts([{ label: 'Текст', text: '' }])}>Вставить текст вручную</button>}
    {parts.map((p, i) => <label key={i}>{p.label}<textarea value={p.text} rows={4} onChange={e => setParts(list => list.map((x, j) => j === i ? { ...x, text: e.target.value } : x))}/></label>)}
    {error && <p className="iv-warning" role="alert">{error}</p>}
    <button className="iv-primary" type="submit" disabled={busy || task.trim().length < 10 || !parts.some(p => p.text.trim())}>{busy ? 'Проверяем…' : 'Проверить решение'} <ArrowRight size={18}/></button>
  </form>;
}

export default function Growth2({ tab: initialTab = 'skills', onBack = () => {}, onStudy = () => {}, onStartCase = () => {} }) {
  const [tab, setTab] = useState(initialTab);
  return <div className="iv-shell"><div className="iv-panel p2-panel">
    <button className="iv-text-button" type="button" onClick={onBack}><ArrowLeft size={18}/> Назад</button>
    <h1>Развитие навыков</h1>
    <div className="mvp-lib-filter p2-tabs" role="tablist" aria-label="Разделы">{TABS.map(([id, label]) => <button key={id} type="button" role="tab" aria-selected={tab === id} aria-pressed={tab === id} onClick={() => setTab(id)}>{label}</button>)}</div>
    {tab === 'skills' && <Skills onStudy={onStudy} onStartCase={onStartCase}/>}
    {tab === 'exercises' && <Exercises/>}
    {tab === 'vacancy' && <VacancyView onStartCase={onStartCase}/>}
    {tab === 'own' && <OwnTakehome/>}
  </div></div>;
}
