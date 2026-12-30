import { act as inReact, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { z } from 'zod';
import { ruleEffects, type OwnRules, type OwnRuleWishSchema } from '../../../protocol/agent-own.ts';
import { dropAll, failed, lastNote, takeBack } from '../../list/way-back.ts';
import { go } from '../../frame/place.ts';
import { closeLive, openLive } from '../../live/here.ts';
import { FakeSocket, openFake } from '../../live/tests/help.ts';
import { OwnRulesPart } from '../own-rules.tsx';
import { agent, coreOf } from './help.ts';

type Place = OwnRules['places'][number];
type Row = Place['rows'][number];
let rows: Row[];
let isOrdered: boolean;
let sent: ReturnType<typeof coreOf>;
/** As the core shows them: without an order of their own what refuses comes first. The version is made of the rows as they stand. */
const place = (): Place => {
  const shown = isOrdered ? rows : ruleEffects.flatMap((effect) => rows.filter((one) => one.effect === effect)).concat(rows.filter(({ effect }) => effect === null));
  return { side: 'person', place: 0, file: '/home/.a.json', isOrdered, version: JSON.stringify(shown), trouble: null, rows: shown };
};
function act({ version, act }: z.infer<typeof OwnRuleWishSchema>) {
  const now = place();
  if (version !== now.version) return Response.json({ error: { code: 'changed', text: 'Somebody else has changed this file.' } }, { status: 409 });
  rows = act.do === 'add' ? [...now.rows, act.rule] : act.do === 'drop' ? now.rows.toSpliced(act.index, 1) : now.rows;
  return { places: [place()] };
}
beforeEach(() => {
  isOrdered = false;
  openLive({ open: openFake });
  sent = coreOf({ '/api/agent-files/rules?agent=a': () => ({ places: [place()] }), 'POST /api/agent-files/rules': act });
});
afterEach(() => {
  cleanup();
  closeLive();
  dropAll();
  vi.unstubAllGlobals();
});
const allow = (what: string): Row => ({ effect: 'allow', what, on: null });
const show = () => render(<OwnRulesPart agent={agent('a', 'Ay')} />);
const remove = async (name: string) => userEvent.click(await screen.findByRole('button', { name: `Take away ${name}` }));
const names = () => rows.map(({ what }) => what).toSorted();

test.each([['the last one first', [1, 0]], ['the first one first', [0, 1]]])('two rules that were removed both come back, %s', async (_, order) => {
  rows = [allow('Bash(a)'), allow('Bash(b)'), allow('Read')];
  show();
  await remove('Bash(a)');
  await waitFor(() => expect(lastNote()?.text).toBe('Bash(a) deleted'));
  const first = lastNote()!;
  await remove('Bash(b)');
  await waitFor(() => expect(lastNote()?.text).toBe('Bash(b) deleted'));
  const notes = [first, lastNote()!];
  for (const at of order) await inReact(() => takeBack(notes[at]!, failed));
  expect(names()).toEqual(['Bash(a)', 'Bash(b)', 'Read']);
  expect(lastNote()).toBeUndefined();
});

test('both come back also when the second is taken back before the first has', async () => {
  rows = [allow('Bash(a)'), allow('Bash(b)')];
  show();
  await remove('Bash(a)');
  await waitFor(() => expect(lastNote()?.text).toBe('Bash(a) deleted'));
  const first = lastNote()!;
  await remove('Bash(b)');
  await waitFor(() => expect(lastNote()?.text).toBe('Bash(b) deleted'));
  const second = lastNote()!;
  await inReact(async () => void (await Promise.all([takeBack(second, failed), takeBack(first, failed)])));
  expect(names()).toEqual(['Bash(a)', 'Bash(b)']);
});

test('a rule somebody has written again since does not stand there twice', async () => {
  rows = [allow('Read')];
  show();
  await remove('Read');
  await waitFor(() => expect(lastNote()).toBeTruthy());
  rows = [allow('Edit'), allow('Read')];
  await inReact(() => takeBack(lastNote()!, failed));
  expect(names()).toEqual(['Edit', 'Read']);
  expect(lastNote()).toBeUndefined();
});

test.each([
  ['one we do not know', { effect: null, what: '{"tool":"x"}', on: null }],
  ['one that is no text', { effect: 'allow', what: '{"odd":1}', on: null }],
  ['a word of JSON, which would come back as text', { effect: 'deny', what: 'null', on: null }],
  ['one with a sign nobody sees', { effect: 'allow', what: 'Bash(rm\u200b)', on: null }],
  ['one longer than the core takes', { effect: 'allow', what: `Bash(${'a'.repeat(2000)})`, on: null }],
] as [string, Row][])('what the core would not write again is asked about before it goes: %s', async (_, row) => {
  rows = [row];
  show();
  await userEvent.click(await screen.findByRole('button', { name: /^Take away / }));
  expect(await screen.findByRole('dialog', { name: 'Remove this rule?' })).toBeTruthy();
  await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(sent).toEqual([]);
  await userEvent.click(screen.getByRole('button', { name: /^Take away / }));
  await userEvent.click(screen.getByRole('button', { name: 'Remove' }));
  await waitFor(() => expect(rows).toEqual([]));
  expect(lastNote()).toBeUndefined();
});

test('where the order counts every rule is asked about: at another place it would mean something else', async () => {
  isOrdered = true;
  rows = [{ effect: 'deny', what: 'shell', on: '*' }, { effect: 'allow', what: 'shell', on: '' }];
  show();
  await remove('shell *');
  expect((await screen.findByRole('dialog', { name: 'Remove this rule?' })).textContent).toContain('This cannot be undone here.');
  expect(sent).toEqual([]);
  await userEvent.click(screen.getByRole('button', { name: 'Remove' }));
  await waitFor(() => expect(rows).toHaveLength(1));
  expect(lastNote()).toBeUndefined();
});

test('with a project chosen its own rules say that a change holds for it alone', async () => {
  rows = [];
  coreOf({ '/api/agent-files/rules?agent=a&project=p': { places: [{ ...place(), side: 'project' }] } });
  go({ view: 'settings', page: 'agent-a', project: 'p' });
  show();
  inReact(() => void FakeSocket.last.opens().says({ type: 'lists', whole: true, projects: [{ id: 'p', name: 'shop', path: '/shop', missing: false }], chats: [], goals: [], gone: [] }));
  expect((await screen.findByText('shop', { selector: '.leaf-part p bdi' })).parentElement!.textContent).toContain('Changes here hold for shop only');
  localStorage.clear();
  go({ view: 'new' });
});
