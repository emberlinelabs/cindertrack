import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { setLanguage } from '../../words/words.ts';
import { WayBack } from '../way-back-bar.tsx';
import { dropAll, offer, tell } from '../way-back.ts';

beforeEach(async () => {
  await setLanguage('en');
  HTMLElement.prototype.showPopover ??= () => {};
  HTMLElement.prototype.hidePopover ??= () => {};
});
afterEach(() => act(dropAll));

test('what is offered has a button that says where it leads, and goes with the press', async () => {
  const go = vi.fn();
  render(<WayBack />);
  act(() => offer('Claude wants to show you Terminal', 'View', go));
  await userEvent.click(screen.getByRole('button', { name: 'View' }));
  expect(go).toHaveBeenCalledOnce();
  expect(screen.queryByText('Claude wants to show you Terminal')).toBeNull();
});

test('under a finger the note keeps its place, also when what it stands on becomes lower', () => {
  render(<WayBack />);
  act(() => tell(() => 'Claude opened Terminal', async () => {}));
  const note = screen.getByText('Claude opened Terminal').closest<HTMLElement>('.way-back')!;
  note.getBoundingClientRect = () => ({ bottom: innerHeight - 170 }) as DOMRect;
  fireEvent.pointerEnter(note);
  expect(note.style.insetBlockEnd).toBe('170px');
  fireEvent.pointerLeave(note);
  expect(note.style.insetBlockEnd).toBe('');
});
