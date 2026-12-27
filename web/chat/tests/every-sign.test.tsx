import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Ask } from '../../../protocol/events.ts';
import { AskHere } from '../../list/ask-here.tsx';
import { askSaying } from '../../list/saying.ts';
import { closeLive, openLive } from '../../live/here.ts';
import { chatLine, FakeSocket, openFake } from '../../live/tests/help.ts';
import { Code } from '../../parts/code.tsx';
import { Asking } from '../../shells/page.tsx';
import { Asks } from '../../surfaces/asks.tsx';
import { PermissionAnswers, WhatIsAsked } from '../permission.tsx';
import { t } from '../../words/words.ts';

// In a terminal the first reads as `ls`; the second turns "txt.sh" round and hides a sign.
const foul = 'rm -rf ~/work #\rls; cat a\u202etxt.sh\u200b';
const seen = 'rm -rf ~/work #␍ls; cat a⟨202E⟩txt.sh⟨200B⟩';
const permission = (command = foul): Extract<Ask, { kind: 'permission' }> => ({
  kind: 'permission', act: { kind: 'run', command, folder: `/w/${foul}` }, fields: [{ name: 'command', value: command }, { name: 'more', value: `x ${foul}` }],
  choices: [{ id: 'y', allows: true, lasts: 'once' }, { id: 'c', allows: true, lasts: 'chat', rule: foul }, { id: 'n', allows: false, lasts: 'once' }],
});

beforeEach(() => {
  FakeSocket.all = [];
  openLive({ open: openFake });
  FakeSocket.last.greets([chatLine('c')]);
});
afterEach(closeLive);

const holds = (container: HTMLElement, count: number) => {
  expect(container.textContent!.split(seen).length - 1).toBe(count);
  expect(container.textContent).not.toMatch(/[\r\u202e\u200b]/);
};

test('on the card: the command, its folder, its fields and the rules that last', () => {
  const what = render(<WhatIsAsked ask={permission()} agent="Codex" />);
  holds(what.container, 3);
  const answers = render(<PermissionAnswers ask={permission()} agent="Codex" name="c/a" busy={false} along={{ name: 'a', chatId: 'c' }} onAnswer={() => {}} hasRules onRules={() => {}} />);
  holds(answers.container, 1);
});

test('in the list, also on a phone', () => {
  const { container } = render(<AskHere chatId="c" title="Chat" isDue asked={{ askId: 'a', ask: permission() } as Parameters<typeof AskHere>[0]['asked']} />);
  holds(container, 3);
  expect(askSaying(permission()).code).toBe(seen);
});

test('of a screen, and of a quick command', () => {
  const binding = { id: 'b', label: 'Go', path: null, state: 'asked', does: { type: 'command', command: foul } } as Parameters<typeof Asks>[0]['asked'][0];
  holds(render(<Asks surfaceId="s" asked={[binding]} folder={`/w/${foul}`} wordsOf={() => null as never} onTrouble={() => {}} />).container, 2);
  render(<Asking question={{ is: 'run', command: { name: 'dev', line: foul } } as Parameters<typeof Asking>[0]['question']} onOver={() => {}} />);
  expect(document.querySelector('pre.terminal-text')!.textContent).toBe(seen);
});

test('what is copied is the command itself', () => {
  const writeText = vi.fn(async () => {});
  vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
  const { container } = render(<Code text={foul} />);
  holds(container, 1);
  fireEvent.click(screen.getByRole('button'));
  expect(writeText).toHaveBeenCalledWith(foul);
  vi.unstubAllGlobals();
});
