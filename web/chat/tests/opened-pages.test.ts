import { beforeEach, expect, test } from 'vitest';
import type { ItemOf } from '../../../protocol/items.ts';
import { isServedHere } from '../../frame/open-file.ts';
import { setLanguage } from '../../words/words.ts';
import { isPutForward, openedBy } from '../opened.ts';

const done = (name: string, input: object, text = '', state = 'ok') => ({ kind: 'act', body: { act: { kind: 'other', name, input }, state, output: { text } } }) as unknown as ItemOf<'act'>;
beforeEach(() => setLanguage('en'));

test('from the act that opened a page a way leads there, by its name', () => {
  expect(openedBy(done('mcp__cindertrack__terminal_run', { command: 'npm test' }, 'The person sees it now, beside the chat. Terminal "npm test" (abcdefabcdef) goes on. It printed'))).toEqual({ view: 'terminal', path: 'abcdefabcdef', name: 'npm test' });
  expect(openedBy(done('terminal_run', { saved: 'dev' }, 'It runs already, in the terminal "dev" (abcdefabcdef). Read it with terminal_read.'))?.name).toBe('dev');
  expect(openedBy(done('mcp__cindertrack__page_open', { address: 'http://localhost:5199/questions' }))).toEqual({ view: 'browser', name: 'localhost:5199' });
  expect(openedBy(done('screen_show', { page: 'files', path: 'web/frame/shell.tsx:12' }))).toEqual({ view: 'files', path: 'web/frame/shell.tsx:12', name: 'shell.tsx' });
  expect(openedBy(done('screen_show', { page: 'changes' }))?.name).toBe('Changes');
});

test('no way leads to what was not opened, was closed, or stands there with a line of its own', () => {
  expect(openedBy(done('screen_show', { page: 'changes' }, '', 'failed'))).toBeNull();
  expect(openedBy(done('screen_show', { page: 'changes', close: true }))).toBeNull();
  expect(openedBy(done('screen_show', { page: 'surface', path: 'abcdefabcdef' }))).toBeNull();
  expect(openedBy(done('screen_show', { page: 'settings' }))).toBeNull();
  expect(openedBy(done('terminal_read', {}, 'Terminal "x" (abcdefabcdef)'))).toBeNull();
});

test('an address of this computer opens in the app, but not CinderTrack itself or what lies elsewhere', () => {
  expect(isServedHere('http://localhost:5199/questions', 'p')).toBe(true);
  expect(isServedHere('http://127.0.0.1:8080/', 'p')).toBe(true);
  expect(isServedHere(location.origin, 'p')).toBe(false);
  expect(isServedHere('https://example.com/localhost', 'p')).toBe(false);
  expect(isServedHere('http://localhost.example.com/', 'p')).toBe(false);
});

test('only what was put before the person has a line that does not fold', () => {
  const printed = 'Terminal "npm test" (abcdefabcdef) goes on.';
  expect(isPutForward(done('terminal_run', { command: 'npm test', show: true }, printed))).toBe(true);
  expect(isPutForward(done('terminal_run', { command: 'npm test' }, printed))).toBe(false);
  expect(isPutForward(done('screen_show', { page: 'changes' }))).toBe(true);
  expect(isPutForward(done('screen_show', { page: 'changes', close: true }))).toBe(false);
  expect(isPutForward(done('page_open', { address: 'http://localhost:1/', show: true }, '', 'failed'))).toBe(false);
});
