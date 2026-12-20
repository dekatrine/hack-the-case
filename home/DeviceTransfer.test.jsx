import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import DeviceTransfer from './DeviceTransfer.jsx';
afterEach(cleanup);

it('показывает код и переносит прогресс по введённому коду', async () => {
  const getCode = vi.fn().mockResolvedValue({ code: 'K7M2QX', expiresIn: 600 });
  const claim = vi.fn().mockResolvedValue(true);
  const reload = vi.fn();
  render(<DeviceTransfer getCode={getCode} claim={claim} reload={reload}/>);
  fireEvent.click(screen.getByRole('button', { name: /Получить код/ }));
  expect((await screen.findByLabelText('Код для переноса')).textContent).toContain('K7M2QX');
  fireEvent.change(screen.getByLabelText(/Уже есть код/), { target: { value: ' k7m2qx ' } });
  fireEvent.click(screen.getByRole('button', { name: /Ввести код/ }));
  await waitFor(() => expect(claim).toHaveBeenCalledWith('K7M2QX'));
  await waitFor(() => expect(reload).toHaveBeenCalled(), { timeout: 2000 });
});

it('объясняет, если код истёк', async () => {
  const claim = vi.fn().mockRejectedValue(Object.assign(new Error('x'), { status: 404 }));
  render(<DeviceTransfer getCode={vi.fn()} claim={claim} reload={vi.fn()}/>);
  fireEvent.change(screen.getByLabelText(/Уже есть код/), { target: { value: 'AAAAAA' } });
  fireEvent.click(screen.getByRole('button', { name: /Ввести код/ }));
  expect(await screen.findByText(/Код не найден или истёк/)).toBeTruthy();
});
