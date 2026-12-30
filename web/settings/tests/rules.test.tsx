import { act as inReact, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import type { OwnRule, Rule, RuleWish } from '../../../protocol/services.ts';
import type { Asked } from '../../../protocol/stats.ts';
import { closeLive, openLive } from '../../live/here.ts';
import { FakeSocket, openFake } from '../../live/tests/help.ts';
import { go } from '../../frame/place.ts';
import { dropAll, failed, lastNote, takeBack } from '../../list/way-back.ts';
import { jumpTo } from '../jump.ts';
import { LastingRules, RulesPage } from '../rules.tsx';
import { agent, agentsOf, coreOf } from './help.ts';

const rule = (more: Partial<Rule>): Rule => ({ chatId: 'c', askId: 'a', adapter: 'claude', projectId: 'p', allows: true, lasts: 'project', rule: 'Bash(npm test:*)', at: Date.now(), canUndo: true, ...more });
let rules: Rule[];
beforeEach(() => {
  FakeSocket.all = [];
  openLive({ open: openFake });
  FakeSocket.last.opens().says({ type: 'lists', whole: true, projects: [{ id: 'p', name: 'cindertrack', path: '/p', missing: false }], chats: [], goals: [], gone: [] });
  vi.stubGlobal('fetch', async () => Response.json({ rules }));
});
afterEach(() => {
  cleanup();
  closeLive();
  vi.unstubAllGlobals();
});

test('what was allowed stands there with where it holds, and goes when it is taken back', async () => {
  rules = [rule({}), rule({ askId: 'b', lasts: 'always', rule: 'Bash(git push:*)' })];
  render(<LastingRules agent="claude" label="Claude" />);
  expect(await screen.findByText(/in cindertrack/)).toBeTruthy();
  expect(screen.getByText(/In every project/)).toBeTruthy();
  await userEvent.click(screen.getAllByRole('button', { name: 'Ask again from now on…' })[0]!);
  expect((await screen.findByRole('dialog', { name: 'Take this rule back?' })).textContent).toContain('Bash(npm test:*)');
  expect(FakeSocket.last.of('do'), 'only an answer gives it again, so it goes only on a yes').toEqual([]);
  await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Ask again from now on' }));
  const { id, action } = FakeSocket.last.of('do')[0]!;
  expect(action).toEqual({ type: 'rule-undo', chatId: 'c', askId: 'a' });
  rules = rules.slice(1);
  await inReact(async () => void FakeSocket.last.says({ type: 'did', id }));
  await waitFor(() => expect(screen.queryByText('Bash(npm test:*)')).toBeNull());
  expect(screen.getByText('Bash(git push:*)')).toBeTruthy();
});

test('why one could not be taken back stands behind the rules; among those of other agents its part is found by its name alone', async () => {
  rules = [rule({}), rule({ askId: 'b', rule: 'Bash(git push:*)' })];
  const { container } = render(<LastingRules agent="claude" label="Claude" isNamed />);
  await userEvent.click((await screen.findAllByRole('button', { name: 'Ask again from now on…' }))[0]!);
  await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Ask again from now on' }));
  const { id } = FakeSocket.last.of('do')[0]!;
  await inReact(async () => void FakeSocket.last.says({ type: 'did', id, error: { code: 'cannot', text: 'Only the agent itself can' } }));
  const why = await screen.findByRole('alert');
  expect(screen.getByText('Bash(git push:*)').compareDocumentPosition(why) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  jumpTo(container, 'Allowed from earlier answers');
  expect(container.querySelector('[data-found] h2')!.textContent).toBe('Claude: Allowed from earlier answers');
});

test('without any nothing stands there, and what only the agent can take back says so', async () => {
  rules = [rule({ canUndo: false })];
  const { unmount } = render(<LastingRules agent="pi" label="Pi" />);
  expect(await screen.findByText('Only Pi itself can take these back')).toBeTruthy();
  expect(screen.queryByRole('button')).toBeNull();
  unmount();
  rules = [];
  const { container } = render(<LastingRules agent="pi" label="Pi" />);
  await waitFor(() => expect(container.textContent).toBe(''));
});

test('whoever comes from what asked them finds its words and its project filled in, and nothing allowed yet', async () => {
  const sent = coreOf({ '/api/agents': { agents: [], first: null }, '/api/rules': { rules: [], own: [] } });
  go({ view: 'settings', page: 'rules:npm run lint', project: 'p' });
  render(<RulesPage at="npm run lint" />);
  expect((await screen.findByRole<HTMLInputElement>('textbox', { name: 'The command begins with' })).value).toBe('npm run lint');
  expect(screen.getByRole('button', { name: /cindertrack/ })).toBeTruthy();
  expect(sent.filter(({ method }) => method === 'POST')).toEqual([]);
});

test('a rule is written once for all agents or for one project, stands in the list, and goes again', async () => {
  let own: OwnRule[] = [];
  const sent = coreOf({
    '/api/agents': { agents: [], first: null },
    '/api/rules': () => ({ rules: [], own }),
    'POST /api/rules': (wish: RuleWish) => { own = [{ ...wish, id: 'r', at: 1 }]; return { rules: [], own }; },
    'DELETE /api/rules/r': () => { own = []; return { rules: [], own }; },
  });
  render(<RulesPage />);
  expect(await screen.findByText(/^No rules yet/)).toBeTruthy();
  await userEvent.click(screen.getByRole('button', { name: 'Add…' }));
  expect(screen.getByRole<HTMLInputElement>('radio', { name: 'Ask' }).checked, 'what is written in haste allows nothing').toBe(true);
  await userEvent.type(screen.getByRole('textbox', { name: 'The command begins with' }), 'git push');
  await userEvent.click(screen.getByRole('radio', { name: 'Refuse' }));
  await userEvent.click(screen.getByRole('button', { name: /All projects/ }));
  await userEvent.click(await screen.findByRole('menuitemradio', { name: 'cindertrack' }).catch(() => screen.findByText('cindertrack')));
  await userEvent.click(screen.getByRole('button', { name: 'Add the rule' }));
  expect(await screen.findByText('git push …')).toBeTruthy();
  expect(screen.getByText(/^refused/).textContent).toBe('refused, cindertrack');
  expect(sent.at(-1)).toEqual({ method: 'POST', where: '/api/rules', body: { of: 'command', how: 'refuse', text: 'git push', projectId: 'p' } });
  await userEvent.click(screen.getByRole('button', { name: 'Remove' }));
  await waitFor(() => expect(screen.queryByText('git push …')).toBeNull());
  expect(lastNote()!.text).toBe('git push … deleted');
  await inReact(() => takeBack(lastNote()!, failed));
  expect(await screen.findByText('git push …')).toBeTruthy();
  expect(sent.at(-1)!.body).toEqual({ of: 'command', how: 'refuse', text: 'git push', projectId: 'p' });

  await userEvent.click(screen.getByRole('button', { name: 'Remove' }));
  await waitFor(() => expect(own).toEqual([]));
  // Allowed since, on another device: the way back does not refuse it again.
  own = [{ id: 'other', of: 'command', how: 'allow', text: 'git push', projectId: 'p', at: 2 }];
  await inReact(() => takeBack(lastNote()!, failed));
  expect(own).toMatchObject([{ id: 'other', how: 'allow' }]);
  expect(lastNote()!.text).toMatch(/changed since/);
  dropAll();
});

test('a rule that could not be removed says so in the list it stands in, not under the form', async () => {
  coreOf({ '/api/agents': agentsOf(), '/api/rules': { rules: [], own: [{ id: 'r', of: 'command', how: 'allow', text: 'npm test', projectId: null, at: 1 }] }, 'DELETE /api/rules/r': () => Response.json({ error: { code: 'failed', text: 'The disk is full' } }, { status: 500 }) });
  render(<RulesPage />);
  await userEvent.click(await screen.findByRole('button', { name: 'Remove' }));
  expect((await screen.findByRole('alert')).closest('section')!.textContent).toContain('npm test …');
  expect(lastNote()).toBeUndefined();
});

test('what asked the person in the last days stands under the rules: how often, how long agents waited, and the way to a rule with its words filled in', async () => {
  const one = (what: string, kind: Asked['most'][number]['kind'], count: number, isRule = false) => ({ what, kind, count, rule: isRule, adapter: 'claude', projectId: 'p', last: Date.now() - 3_600_000 });
  const asked: Asked = { count: 12, waited: 3.2 * 3_600_000, perGoal: 1.4, most: [one('npm run lint', 'run', 9, true), one('curl …', 'run', 2), one('', 'change', 1)] };
  coreOf({ '/api/rules': { rules: [], own: [] }, '/api/agents': agentsOf(agent('claude', 'Claude')), '/api/stats/asked': asked });
  render(<RulesPage />);
  const part = within((await screen.findByRole('heading', { name: 'What asked you' })).closest('section')!);
  expect(part.getByText('Last 30 days')).toBeTruthy();
  expect(part.getByText(/^12 questions, agents waited 3.hr 12.min for you, for each landed goal: 1\.4$/)).toBeTruthy();
  const lines = [...document.querySelectorAll('.leaf-line')].map((line) => line.textContent);
  expect(lines).toEqual([expect.stringMatching(/^npm run lint9 times.*Claude.*Allow in cindertrack…$/), expect.stringMatching(/^curl …2 times.*Claude/), expect.stringMatching(/^Changing files1 time/)]);
  expect(part.getAllByRole('link').map((link) => link.getAttribute('href'))).toEqual(['/settings/rules%3Anpm%20run%20lint?in=p']);
});
