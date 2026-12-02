import React, { useState } from 'react';
import { KeyRound, Smartphone } from 'lucide-react';
import { claimLinkCode, getLinkCode } from '../api/sync.js';
import './home.css';

// Перенос прогресса на другое устройство по короткому коду: без имени, почты и пароля.
export default function DeviceTransfer({ getCode = getLinkCode, claim = claimLinkCode, reload = () => window.location.reload() }) {
  const [code, setCode] = useState(null);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState('');
  const [message, setMessage] = useState('');

  async function show() {
    setBusy('show'); setMessage('');
    try {
      const result = await getCode();
      setCode(result);
    } catch {
      setMessage('Сервер не ответил. Если он просыпался после простоя, попробуй ещё раз через минуту.');
    } finally { setBusy(''); }
  }

  async function enter(event) {
    event.preventDefault();
    const value = input.trim().toUpperCase();
    if (value.length !== 6) { setMessage('Код состоит из 6 букв и цифр.'); return; }
    setBusy('claim'); setMessage('');
    try {
      await claim(value);
      setMessage('Прогресс перенесён. Обновляю страницу…');
      setTimeout(reload, 600);
    } catch (error) {
      setMessage(error?.status === 404 ? 'Код не найден или истёк. Получи новый на первом устройстве.' : 'Сервер не ответил. Попробуй ещё раз через минуту.');
    } finally { setBusy(''); }
  }

  return <section className="home-card" aria-label="Перенос на другое устройство">
    <span className="home-label">Другое устройство</span>
    <p className="home-muted">Прогресс, кейсы и собесы сохраняются на сервере под случайным номером. Чтобы продолжить на телефоне или другом компьютере, получи код здесь и введи его там.</p>
    {code ? <p className="home-transfer-code" role="status" aria-label="Код для переноса"><b>{code.code}</b><small>Действует {Math.round(code.expiresIn / 60)} минут, один раз</small></p>
      : <button type="button" className="home-btn" disabled={!!busy} onClick={show}><Smartphone size={16}/> {busy === 'show' ? 'Готовлю код…' : 'Получить код'}</button>}
    <form className="home-row home-transfer-form" onSubmit={enter}>
      <label className="home-muted" htmlFor="transfer-code">Уже есть код с другого устройства?</label>
      <input id="transfer-code" value={input} maxLength={6} autoComplete="off" autoCapitalize="characters" spellCheck={false}
        onChange={event => setInput(event.target.value)} placeholder="K7M2QX"/>
      <button type="submit" className="home-link" disabled={!!busy}><KeyRound size={16}/> {busy === 'claim' ? 'Переношу…' : 'Ввести код'}</button>
    </form>
    {message && <p role="status" className="home-muted">{message}</p>}
  </section>;
}
