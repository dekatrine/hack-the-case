// Название кейса для списков и истории. Генератор иногда начинает текст со служебной строки
// («Компания: ООО „МаркетПлюс“», «Отрасль: …») — такая строка не годится в заголовок.
const SERVICE_LINE = /^(компания|отрасль|контекст|условие|кейс|задача|сложность|направление|ситуация|продукт|описание)\s*[:：—-]/i;

const clean = line => line.replace(/^[#>\s]+/, '').replace(/[*`_]/g, '').trim();

export function titleOf(text) {
  const lines = String(text || '').split('\n').map(clean).filter(Boolean);
  const heading = String(text || '').split('\n').find(line => /^#{1,3}\s/.test(line.trim()));
  const pick = (heading && !SERVICE_LINE.test(clean(heading)) ? clean(heading) : null)
    || lines.find(line => !SERVICE_LINE.test(line) && line.length >= 8);
  if (!pick) return 'Новый кейс';
  const sentence = pick.length > 100 ? pick.split(/(?<=[.!?])\s/)[0] : pick;
  return sentence.length > 100 ? `${sentence.slice(0, 100).replace(/\s+\S*$/, '')}…` : sentence;
}

// У старых кейсов в title могла сохраниться служебная строка — пересчитываем название из текста.
export function caseTitle(item) {
  const stored = clean(String(item?.title || '').split('\n').find(line => line.trim()) || '');
  if (stored && !SERVICE_LINE.test(stored)) return stored.slice(0, 100);
  return titleOf(item?.caseText || item?.title);
}

// Склонение: plural(2, ['версия', 'версии', 'версий']) → «2 версии».
export function plural(count, [one, few, many]) {
  const n = Math.abs(count) % 100;
  const last = n % 10;
  const word = n > 10 && n < 20 ? many : last === 1 ? one : last >= 2 && last <= 4 ? few : many;
  return `${count} ${word}`;
}
