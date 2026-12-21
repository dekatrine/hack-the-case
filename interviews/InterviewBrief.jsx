import React from 'react';
import CaseContent from '../CaseContent.jsx';
import { narrativeFor, splitIntro } from './narrative.js';

function sentences(text) {
  return text.match(/[\s\S]+?(?:[.!?](?=\s+(?:[«"]?[А-ЯЁA-Z]|\d)|$)|$)/gu)?.map(sentence => sentence.trim()) || [];
}

function Paragraphs({ text }) {
  return <div className="iv-narrative">{text.split(/\n{2,}/u).map((p, i) => <p key={i}>{p}</p>)}</div>;
}

export function InterviewCondition({ run, label = 'Условие', open = false }) {
  // В шторке тот же цельный текст, что и на старте; без склейки полей
  const text = run.configured ? narrativeFor(run.seed) : run.seed.intro;
  return <details className="iv-condition" open={open || undefined}>
    <summary>{label}</summary>
    <div className="iv-condition-content">
      {run.configured ? <Paragraphs text={text}/> : <p>{text}</p>}
      {run.configured && splitIntro(run.seed.intro).rest.length > 0 && <CaseContent text={splitIntro(run.seed.intro).rest.join('\n\n')} highlightNumbers/>}
      {run.story && <p>{run.story}</p>}
    </div>
  </details>;
}

export default function InterviewBrief({ run }) {
  const intro = run.seed.intro;
  if (!run.configured) {
    return <div className="iv-bubble">
      <p>{intro}</p>
      {run.story && <p>{run.story}</p>}
    </div>;
  }
  const narrative = narrativeFor(run.seed);
  const figures = splitIntro(intro).rest.flatMap(sentences).filter(sentence => /\d/u.test(sentence) && sentence.length <= 208).slice(0, 2);
  return <section className="iv-bubble iv-brief-card" aria-label="Короткий брифинг">
    <Paragraphs text={narrative}/>
    {!!figures.length && <ul className="iv-brief-facts" aria-label="Исходные цифры">
      {figures.map((sentence, index) => <li key={index}>{sentence}</li>)}
    </ul>}
    <InterviewCondition run={run} label="Полное условие"/>
  </section>;
}
