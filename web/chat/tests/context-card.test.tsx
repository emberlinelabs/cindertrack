import { act as inReact, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, test, vi } from 'vitest';
import type { ChatStats } from '../../../protocol/stats.ts';
import { keep } from '../../frame/kept.ts';
import { wear } from '../../frame/look.ts';
import { world } from '../../goals/tests/world.tsx';
import { chatLine } from '../../live/tests/help.ts';
import { ContextWord } from '../context-word.tsx';

const page = world();
afterEach(() => { wear({ shape: 'cinder' }); keep('context by', undefined); });
const sum = { turns: 1, time: 1, input: 1, cacheRead: 0, cacheWritten: 0, output: 1, share: null, price: null, unpriced: 0, byKey: null, warm: 0, cold: 0, lost: { tokens: 0, share: null, price: null } };
const turn = (id: string, at: number, context: number): ChatStats['turns'][number] => ({ id, at, context, chatId: 'c', helper: null, asked: `ask ${id}`, how: 'done', adapter: 'claude', model: null, effort: null, time: 1, output: 1, tokens: 1, share: null, price: null, byKey: false });
const said = (more: Partial<ChatStats>): ChatStats => ({ chatId: 'c', projectId: 'p', title: 'C', adapter: 'claude', model: 'Opus', at: 1, total: sum, own: sum, helpers: sum, takenBack: { turns: 0, tokens: 0 }, turns: [turn('a', 1, 20_000), turn('b', 2, 80_000)], context: null, folds: [], ...more });
const chat = chatLine('c', { adapter: 'claude', context: { used: 100_000, size: 200_000 } });
const parts = [{ kind: 'system' as const, tokens: 10_000 }, { kind: 'memory' as const, tokens: 30_000, of: [{ name: '/w/CLAUDE.md', tokens: 25_000 }] }, { kind: 'messages' as const, tokens: 1 }];

function open(answer: ChatStats) {
  const onFold = vi.fn();
  page.core([], { '/api/chats/c/stats': answer });
  render(<ContextWord chat={chat} canFold onFold={onFold} onTrouble={() => {}} />);
  return onFold;
}
const press = () => userEvent.click(screen.getByRole('button', { name: '50% full' }));

test('in every other style a press asks whether to compact, as it always did, and nothing is asked of the core', async () => {
  const onFold = open(said({ context: { used: 1, size: 2, parts } }));
  await press();
  expect(onFold).toHaveBeenCalledOnce();
  expect(screen.queryByRole('heading', { name: 'Context' })).toBeNull();
});

test('in Linen it opens what fills the context, by kind and by turn, and compacting is asked for from there; another style takes it away at once', async () => {
  wear({ shape: 'affect' });
  const onFold = open(said({ context: { used: 90_000, size: 200_000, parts, foldsAt: 180_000 } }));
  await press();
  const card = (await screen.findByRole('heading', { name: 'Context' })).closest('section')!;
  const lines = () => within(card).getAllByRole('listitem').map(({ textContent }) => textContent);
  await within(card).findByText('Conversation');
  expect(lines()).toEqual(['Conversation60K', 'Instruction files30Kw/CLAUDE.md25K', 'w/CLAUDE.md25K', 'System prompt10K']);
  expect(within(card).getByText('100K left, compacts by itself at 180K')).toBeTruthy();
  await userEvent.click(within(card).getByRole('radio', { name: 'By turn' }));
  expect(lines()).toEqual(['First turn, with all the agent brings20K', 'ask b60K', 'Since the last turn20K']);
  expect(within(card).getByRole('link', { name: 'ask b' }).getAttribute('href')).toBe('/chat/c?at=b');
  await userEvent.click(within(card).getByRole('button', { name: 'Compact…' }));
  expect(onFold).toHaveBeenCalledOnce();
  inReact(() => wear({ shape: 'pierre' }));
  expect(screen.queryByRole('heading', { name: 'Context' })).toBeNull();
});

test('an agent that does not say what fills it has its turns told, and one whose turns nobody noted says that', async () => {
  wear({ shape: 'affect' });
  open(said({}));
  await press();
  expect(await screen.findByText('ask b')).toBeTruthy();
  expect(screen.queryByRole('radio')).toBeNull();
  expect(screen.getByText(/does not say what the context is made of/)).toBeTruthy();
});
