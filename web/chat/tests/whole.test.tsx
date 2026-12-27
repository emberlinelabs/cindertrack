import { act as inReact, fireEvent, render, screen } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Act } from '../../../protocol/events.ts';
import { useWhole } from '../../parts/whole.ts';
import { t } from '../../words/words.ts';
import { isLight } from '../suggested.ts';

const lines = (count: number) => count * 20;
const agreed = vi.fn();
function Card({ isLight = false }) {
  const root = useRef<HTMLDivElement>(null);
  const { mayAgree, more } = useWhole(root);
  return (
    <div ref={root}>
      <pre>a long command</pre>
      <button type="button" onClick={() => mayAgree(isLight) && agreed()}>Yes</button>
      {more > 0 && <p role="status">{t('ask.below', { count: more })}</p>}
    </div>
  );
}
/** As the terminal has it: what is asked about is the root itself, and another one takes its place. */
function Line({ of }: { of: string | null }) {
  const root = useRef<HTMLPreElement>(null);
  const { mayAgree, more } = useWhole(root);
  return <>{of && <pre key={of} ref={root}>{of}</pre>}<button type="button" onClick={() => mayAgree() && agreed()}>Yes</button>{more > 0 && <p role="status">{more}</p>}</>;
}
/** A part of 10 lines with a command of so many in it. */
function open(all: number, isLight = false) {
  render(<Card isLight={isLight} />);
  const pre = document.querySelector('pre')!;
  pre.style.lineHeight = '20px';
  Object.defineProperties(pre, { clientHeight: { value: lines(10) }, scrollHeight: { value: lines(all) } });
  return { pre, key: () => { fireEvent.keyDown(screen.getByRole('button'), { key: 'Enter' }); fireEvent.click(screen.getByRole('button')); }, press: () => { fireEvent.pointerDown(screen.getByRole('button')); fireEvent.click(screen.getByRole('button')); } };
}
const pass = () => inReact(() => vi.advanceTimersByTime(500));

beforeEach(() => { vi.useFakeTimers(); agreed.mockClear(); });
afterEach(() => { vi.useRealTimers(); });

test('what is wholly in sight is agreed to at once', () => {
  open(10).key();
  expect(agreed).toHaveBeenCalledTimes(1);
});

test('by a key only after its end was seen, which the key itself brings', () => {
  const { pre, key } = open(24);
  key();
  expect(pre.scrollTop).toBe(lines(8));
  expect(screen.getByRole('status').textContent).toBe(t('ask.below', { count: 6 }));
  // At once pressed again it is the same press.
  key();
  expect(pre.scrollTop).toBe(lines(8));
  pass();
  key();
  expect(screen.queryByRole('status')).toBeNull();
  key();
  expect(agreed).not.toHaveBeenCalled();
  pass();
  key();
  expect(agreed).toHaveBeenCalledTimes(1);
});

test('a press is told how much more there is, and counts when it comes again', () => {
  const { press } = open(63);
  press();
  expect(screen.getByRole('status').textContent).toBe(t('ask.below', { count: 53 }));
  press();
  expect(agreed).not.toHaveBeenCalled();
  pass();
  press();
  expect(agreed).toHaveBeenCalledTimes(1);
});

test('where one press is enough it counts at once, and a key still brings the end first', () => {
  const { key, press } = open(63, true);
  press();
  expect(agreed).toHaveBeenCalledTimes(1);
  key();
  expect(agreed).toHaveBeenCalledTimes(1);
});

test('one press is enough for what only looks, not for a change nor for what runs something, whoever carries it out', () => {
  const asks = (act: Act) => isLight({ kind: 'permission', act, fields: [], choices: [] });
  const tool = (input: unknown): Act => ({ kind: 'other', name: 'mcp__box__do', input });
  for (const act of [{ kind: 'read', path: 'a' }, { kind: 'fetch', address: 'https://a' }, tool({ title: 'x', description: 'y', decoded: 'z' }), tool(null), tool('text')] as Act[]) expect(asks(act), JSON.stringify(act)).toBe(true);
  for (const act of [{ kind: 'run', command: 'ls' }, { kind: 'change', files: [] }, tool({ language: 'shell', code: 'ls' }), tool({ command: ['ls'] }), tool({ Script: 'ls' }), tool({ shell_command: 'ls' }), tool({ sqlQuery: 'DROP TABLE users' }), tool({ bash: 'ls' }), tool({ SQLQuery: 'DROP' }), tool({ JSCode: '1' }), tool({ cmdline: 'ls' }), tool({ sqlquery: 'DROP' }), tool({ args: [{ run: 'ls' }] }), tool({ function: '() => 1' }), tool({ steps: [{ args: { cmd: 'ls' } }] })] as Act[]) expect(asks(act), JSON.stringify(act)).toBe(false);
});

test('whoever has read to the end is not told again', () => {
  const { pre, key } = open(24);
  pre.scrollTop = lines(14);
  fireEvent.scroll(pre);
  pre.scrollTop = 0;
  key();
  expect(agreed).toHaveBeenCalledTimes(1);
});

test('how much more there was of one command is not said of the next', () => {
  const { rerender } = render(<Line of="long" />);
  Object.defineProperties(document.querySelector('pre')!, { clientHeight: { value: lines(10) }, scrollHeight: { value: lines(15) } });
  fireEvent.pointerDown(screen.getByRole('button'));
  fireEvent.click(screen.getByRole('button'));
  expect(screen.getByRole('status')).toBeTruthy();
  rerender(<Line of={null} />);
  rerender(<Line of="short" />);
  expect(screen.queryByRole('status')).toBeNull();
});
