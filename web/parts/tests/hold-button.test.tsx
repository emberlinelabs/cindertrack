import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, test, vi } from 'vitest';
import { HoldButton } from '../hold-button.tsx';

afterEach(() => void vi.useRealTimers());

test('what is lost for good is done once it was held, and not by a short press or a hand that slides off', async () => {
  vi.useFakeTimers();
  const onDone = vi.fn();
  render(<HoldButton label="Delete" hold="Hold to delete" onDone={onDone} />);
  const button = screen.getByRole('button', { name: 'Delete' });
  fireEvent.pointerDown(button, { button: 0, isPrimary: true, pointerId: 1 });
  await act(() => vi.advanceTimersByTimeAsync(400));
  fireEvent.pointerUp(button, { pointerId: 1 });
  fireEvent.click(button, { detail: 1 });
  await act(() => vi.advanceTimersByTimeAsync(2000));
  expect(onDone).not.toHaveBeenCalled();
  // Then it says how it is done.
  expect(screen.getByText('Hold to delete').dataset.off).toBeUndefined();
  fireEvent.pointerDown(button, { button: 0, isPrimary: true, pointerId: 1 });
  fireEvent.pointerLeave(button, { pointerId: 1 });
  await act(() => vi.advanceTimersByTimeAsync(2000));
  expect(onDone).not.toHaveBeenCalled();
  fireEvent.pointerDown(button, { button: 0, isPrimary: true, pointerId: 1 });
  await act(() => vi.advanceTimersByTimeAsync(1000));
  expect(onDone).toHaveBeenCalledTimes(1);
});

test('whoever goes to another window holds it no longer, and a second finger neither lets go nor begins anew', async () => {
  vi.useFakeTimers();
  const onDone = vi.fn();
  render(<HoldButton label="Delete" hold="Hold to delete" onDone={onDone} />);
  const button = screen.getByRole('button', { name: 'Delete' });
  fireEvent.pointerDown(button, { button: 0, isPrimary: true, pointerId: 1 });
  fireEvent.blur(window);
  await act(() => vi.advanceTimersByTimeAsync(2000));
  expect(onDone).not.toHaveBeenCalled();
  fireEvent.pointerDown(button, { button: 0, isPrimary: true, pointerId: 1 });
  await act(() => vi.advanceTimersByTimeAsync(500));
  fireEvent.pointerDown(button, { button: 0, isPrimary: false, pointerId: 2 });
  fireEvent.pointerUp(button, { pointerId: 2 });
  await act(() => vi.advanceTimersByTimeAsync(500));
  expect(onDone).toHaveBeenCalledTimes(1);
});

test('the keyboard, which cannot hold, does it with one press', async () => {
  const onDone = vi.fn();
  render(<HoldButton label="Delete" hold="Hold to delete" onDone={onDone} />);
  screen.getByRole('button').focus();
  await userEvent.keyboard('{Enter}');
  expect(onDone).toHaveBeenCalledTimes(1);
});
