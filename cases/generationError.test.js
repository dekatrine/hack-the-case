import { describe, expect, it } from 'vitest';
import { generationError } from './generationError.js';

const server = (fields) => Object.assign(new Error(fields.message), fields);

describe('generationError', () => {
  it('keeps the server classification', () => {
    const format = generationError(server({ message: 'Модель несколько раз вернула кейс с ошибками в структуре.', code: 'format', retryable: true, fallback: true }));
    expect(format).toMatchObject({ code: 'format', retryable: true, fallback: true });
    const config = generationError(server({ message: 'Генерация недоступна на сервере.', code: 'model_config', retryable: false, fallback: true }));
    expect(config).toMatchObject({ retryable: false, fallback: true });
  });

  it('does not offer the ready case again when the ready case itself failed', () => {
    const exhausted = generationError(server({ message: 'Готовые кейсы уже пройдены.', code: 'exhausted', retryable: false, fallback: false }), true);
    expect(exhausted.fallback).toBe(false);
  });

  it('tells a lost connection apart and offers only a retry', () => {
    expect(generationError(new TypeError('Failed to fetch'))).toMatchObject({ code: 'network', retryable: true, fallback: false });
  });

  it('treats a client-side repeat as retryable with a ready case', () => {
    expect(generationError(new Error('Получился повтор предыдущего кейса. Попробуй сгенерировать ещё раз.'))).toMatchObject({ code: 'repeat', fallback: true });
  });
});
