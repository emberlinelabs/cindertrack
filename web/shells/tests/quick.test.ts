import { renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { shortcutForm } from '../../../protocol/agent-files.ts';
import { runQuick, shortcutOf, shownKey, useQuickKeys, useWanted } from '../quick.ts';

const pressed = (key: string, code: string, ...held: ('metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey')[]) => new KeyboardEvent('keydown', { key, code, bubbles: true, cancelable: true, ...Object.fromEntries(held.map((name) => [name, true])) });
beforeEach(() => void vi.stubGlobal('navigator', { platform: 'MacIntel' }));
afterEach(() => vi.unstubAllGlobals());

test('a key is kept as the core takes it, whatever sign it gives with Option or Shift', () => {
  const all: [KeyboardEvent, string | null, string?][] = [
    [pressed('b', 'KeyB', 'metaKey'), 'mod+b', '⌘B'], [pressed('∫', 'KeyB', 'altKey', 'metaKey'), 'mod+alt+b', '⌘⌥B'], [pressed('!', 'Digit1', 'ctrlKey', 'shiftKey'), 'ctrl+shift+1', '⌃⇧1'],
    [pressed('F5', 'F5', 'altKey'), 'alt+f5', '⌥F5'], [pressed('ArrowUp', 'ArrowUp', 'metaKey'), 'mod+up', '⌘↑'],
    [pressed('b', 'KeyB'), null], [pressed('B', 'KeyB', 'shiftKey'), null], [pressed('Meta', 'MetaLeft', 'metaKey'), null], [pressed('Tab', 'Tab', 'metaKey'), null],
  ];
  for (const [event, kept, seen] of all) {
    expect(shortcutOf(event)).toBe(kept);
    if (kept) expect([shortcutForm.test(kept), shownKey(kept)]).toEqual([true, seen]);
  }
  vi.stubGlobal('navigator', { platform: 'Linux x86_64' });
  expect(shortcutOf(pressed('b', 'KeyB', 'ctrlKey'))).toBe('mod+b');
  expect(shownKey('mod+shift+b')).toBe('Ctrl Shift B');
});

test('the terminal gets each command once, whether it is open already or opens for it', () => {
  const [test, dev] = [{ name: 'Test', line: 'npm test' }, { name: 'Dev', line: 'npm run dev' }];
  runQuick({ projectId: 'p', chatId: 'c' }, test);
  expect(location.pathname).toBe('/chat/c/terminal');
  const run = vi.fn();
  const { unmount } = renderHook(() => useWanted('c', run));
  runQuick({ projectId: 'p', chatId: 'c' }, dev);
  runQuick({ projectId: 'p', chatId: 'd' }, dev);
  expect(run.mock.calls).toEqual([[test, false], [dev, false]]);
  unmount();
  renderHook(() => useWanted('c', run));
  expect(run).toHaveBeenCalledTimes(2);
});

test('a terminal that opens long after the press is told so, and asks before it runs', () => {
  const push = { name: 'Push', line: 'git push' };
  const now = Date.now();
  runQuick({ projectId: 'p', chatId: 'c' }, push);
  const clock = vi.spyOn(Date, 'now').mockReturnValue(now + 60_000);
  const run = vi.fn();
  renderHook(() => useWanted('c', run));
  expect(run.mock.calls).toEqual([[push, true]]);
  clock.mockRestore();
});

test('a key runs its command, and one that belongs to nobody is left alone', () => {
  const run = vi.fn();
  const command = { name: 'Test', line: 'npm test', shortcut: 'mod+shift+u' };
  renderHook(() => useQuickKeys([command], run));
  const [mine, other] = [pressed('u', 'KeyU', 'metaKey', 'shiftKey'), pressed('u', 'KeyU', 'metaKey')];
  document.dispatchEvent(mine);
  document.dispatchEvent(other);
  expect(run.mock.calls).toEqual([[command]]);
  expect([mine.defaultPrevented, other.defaultPrevented]).toEqual([true, false]);
});
