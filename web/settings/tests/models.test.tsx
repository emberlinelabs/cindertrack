import { act as inReact, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Agents } from '../../../protocol/services.ts';
import { drop, dropAll, failed, lastNote, takeBack } from '../../list/way-back.ts';
import { closeLive, openLive } from '../../live/here.ts';
import { FakeSocket, openFake } from '../../live/tests/help.ts';
import { setLanguage } from '../../words/words.ts';
import { ModelsPart } from '../models.tsx';
import { agent, agentsOf, coreOf } from './help.ts';

beforeEach(async () => {
  await setLanguage('en');
  openLive({ open: openFake });
  inReact(() => void FakeSocket.last.greets());
});
afterEach(() => {
  cleanup();
  closeLive();
  vi.unstubAllGlobals();
});

test('models are put first, hidden and added; each press says all of its list', async () => {
  const user = userEvent.setup();
  const its = agent('a', 'Ay');
  const now: Agents = agentsOf(its);
  const sent = coreOf({ '/api/agents': () => now, 'POST /api/agents/a/models': () => now });
  its.models[1]!.hidden = true;
  render(<ModelsPart agent={its} />);
  await user.click(screen.getByRole('button', { name: 'Put Ay Small first' }));
  await user.click(screen.getByRole('button', { name: 'Hide Ay Small' }));
  await user.click(screen.getByRole('button', { name: 'Show Ay Big again' }));
  await user.click(screen.getByRole('button', { name: 'Add…' }));
  await user.type(screen.getByLabelText('Add one by its id'), 'new-model{Enter}');
  await waitFor(() => expect(sent.filter(({ method }) => method === 'POST').map(({ body }) => body)).toEqual([{ first: ['a-small'] }, { hidden: ['a-big', 'a-small'] }, { hidden: ['a-small'] }, { own: ['new-model'] }]));
  await waitFor(() => expect(screen.queryByLabelText('Add one by its id')).toBeNull());
});

test('a model of one\'s own that was removed comes back at its place, beside what was added since', async () => {
  const own = (...ids: string[]) => agent('a', 'Ay', { models: ids.map((id, rank) => ({ id, label: id, efforts: [], defaultEffort: null, fast: false, context: null, rank, own: true })) });
  let now = own('one', 'two', 'three');
  const sent = coreOf({ '/api/agents': () => agentsOf(now), 'POST /api/agents/a/models': () => agentsOf(now) });
  render(<ModelsPart agent={now} />);
  await userEvent.click(screen.getByRole('button', { name: 'Remove two' }));
  await waitFor(() => expect(lastNote()?.text).toBe('two deleted'));
  now = own('one', 'three', 'four');
  await inReact(() => takeBack(lastNote()!, failed));
  expect(sent.map(({ body }) => body)).toEqual([{ own: ['one', 'three'] }, { own: ['one', 'two', 'three', 'four'] }]);
});

test('a second press before the list is told anew takes nothing away and brings no second way back', async () => {
  const its = agent('a', 'Ay', { models: [{ id: 'one', label: 'one', efforts: [], defaultEffort: null, fast: false, context: null, rank: 0, own: true }] });
  const sent = coreOf({ '/api/agents': agentsOf(its), 'POST /api/agents/a/models': agentsOf(its) });
  dropAll();
  render(<ModelsPart agent={its} />);
  const remove = screen.getByRole('button', { name: 'Remove one' });
  await userEvent.click(remove);
  await userEvent.click(remove);
  expect(sent.map(({ body }) => body)).toEqual([{ own: [] }]);
  drop(lastNote()!.id);
  expect(lastNote()).toBeUndefined();
});

test('of very many some stand there, and the rest is found by a word', async () => {
  const user = userEvent.setup();
  const its = agent('a', 'Ay', { models: Array.from({ length: 40 }, (_, at) => ({ id: `m${at}`, label: `Model ${at}`, efforts: [], defaultEffort: null, fast: false, context: null, rank: at })) });
  coreOf({ '/api/agents': agentsOf(its) });
  render(<ModelsPart agent={its} />);
  expect(screen.getAllByRole('button', { name: /^Hide / })).toHaveLength(12);
  expect(screen.getByText('28 more. Type to find one.')).toBeTruthy();
  await user.type(screen.getByRole('searchbox'), 'model 39');
  expect(screen.getAllByRole('button', { name: /^Hide / })).toHaveLength(1);
});
