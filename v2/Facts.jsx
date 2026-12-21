import React from 'react';

// Общие блоки 2.0: легенда абзацами и факт с таблицей.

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

