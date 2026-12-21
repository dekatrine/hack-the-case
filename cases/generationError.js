// What went wrong with a written case and what the person can do next. Network and
// server failures are told apart, so «try again» is offered only where it can help.
export function generationError(error, ready = false) {
  const message = error?.message || '';
  if (error?.code) {
    return { message, retryable: !!error.retryable, fallback: !ready && !!error.fallback, code: error.code };
  }
  if (error instanceof TypeError || /failed to fetch|networkerror|load failed|api недоступен/i.test(message)) {
    return { code: 'network', message: 'Нет связи с сервером. Проверь интернет и попробуй ещё раз.', retryable: true, fallback: false };
  }
  if (/повтор/i.test(message)) {
    return { code: 'repeat', message: 'Получился кейс, который уже есть в твоей истории. Сгенерируй ещё раз или возьми готовый.', retryable: true, fallback: !ready };
  }
  return { code: 'unknown', message: message || 'Не удалось сгенерировать кейс.', retryable: true, fallback: !ready };
}
