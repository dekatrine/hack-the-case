import React, { useEffect, useState } from 'react';
import { ArrowRight } from 'lucide-react';
import { api2 } from '../api/client.js';
import './practice2.css';

// Главная (I01): быстрый старт без настройки, каталог, полный собес и проверка своего решения.
// Возвращающемуся кандидату — какой навык повторить и почему.

const DEFAULT_CASE = 'english-school-retention';

export default function QuickStart2({ onStart, onCatalog, onOwn, onSkills }) {
  const [rec, setRec] = useState(null);
  useEffect(() => { api2.profile().then(p => setRec(p.recommendation)).catch(() => {}); }, []);
  const quickCase = rec?.case?.id || DEFAULT_CASE;
  return <section className="p2-quickstart" aria-label="Быстрый старт">
    {rec && <div className="p2-qs-rec">
      <strong>Стоит повторить: {rec.label.toLowerCase()}</strong>
      <span>{rec.why}.</span>
      <button type="button" className="iv-text-button" onClick={onSkills}>Карта навыков <ArrowRight size={14}/></button>
    </div>}
    <div className="p2-qs-grid">
      <button type="button" className="p2-qs-main" onClick={() => onStart(quickCase, 'quick', rec?.skill || null)}>
        <strong>Быстрый старт</strong><span>3–7 минут · один навык, разбор и исправление</span></button>
      <button type="button" onClick={onCatalog}><strong>Каталог кейсов</strong><span>10 кейсов и новые сценарии</span></button>
      <button type="button" onClick={() => onStart(quickCase, 'interview')}><strong>Полный собес</strong><span>20–45 минут · разбор с цитатами</span></button>
      <button type="button" onClick={onOwn}><strong>Проверить своё решение</strong><span>Тестовое из файла и защита</span></button>
    </div>
  </section>;
}
