import { act as inReact, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { ServerSchema, type DeskAgent, type HelperLine, type ServerLine, type SkillLine, type TextLine } from '../../../../protocol/agent-files.ts';
import { go, takeLinks, usePlace } from '../../../frame/place.ts';
import { dropAll, lastNote } from '../../../list/way-back.ts';
import { forgetAnswers } from '../../../live/answers.ts';
import { closeLive, openLive } from '../../../live/here.ts';
import { FakeSocket, openFake } from '../../../live/tests/help.ts';
import { setLanguage } from '../../../words/words.ts';
import { useScope } from '../../pieces.tsx';
import { catalogue } from '../server-catalogue.ts';
import { draftOf, serverOf } from '../server-draft.ts';
import { Settings } from '../../settings.tsx';
import { agent, agentsOf, coreOf } from '../../tests/help.ts';

const of = (id: string, label: string, more: Partial<DeskAgent> = {}): DeskAgent => ({ id, label, side: 'person', instructions: true, helpers: true, skillSwitch: true, plugins: true, pluginActs: null, servers: [{ file: `/home/.${id}`, folder: true, streams: [], fills: true }], ...more });
const skill = (name: string, more: Partial<SkillLine> = {}): SkillLine => ({
  name, about: `About ${name}`, at: [{ path: `/s/${name}`, side: 'person', link: null }], version: 'v1', files: [], tokens: { listed: 20, whole: 400 },
  agents: [{ id: 'claude', side: 'person', on: true, canSwitch: true }], ...more,
});
const server = (agentId: string, name: string, more: Partial<ServerLine> = {}): ServerLine => ({
  agent: agentId, side: 'person', place: 0, name, file: '/f', version: `${agentId}-1`, on: true, canSwitch: true, onlyHere: false, server: { command: 'npx', args: [name], env: { KEY: '••••••ab' } }, line: `npx ${name}`, more: [], ...more,
});
const file = (path: string, more: Partial<TextLine> = {}): TextLine => ({ path, side: 'person', agents: ['claude'], version: 'v1', there: true, bytes: 400, link: null, ...more });

const from = '/api/agent-files';
const all = {
  '/api/agents': agentsOf(agent('claude', 'Claude'), agent('codex', 'Codex'), agent('grok', 'Grok', { installed: false })),
  '/api/house': { version: '2', first: false, language: 'en', layout: 'inline', colours: 'night', computer: { name: 'mac', system: 'mac', home: '/home' }, device: { id: 'd', name: 'x' } },
  [`${from}/agents`]: [of('claude', 'Claude'), of('codex', 'Codex', { skillSwitch: false }), of('grok', 'Grok')],
  [`${from}/skills`]: [] as SkillLine[], [`${from}/servers`]: { servers: [] as ServerLine[], troubles: [] }, '/api/settings/servers': { agents: [] }, [`${from}/helpers`]: [] as HelperLine[], [`${from}/instructions`]: [] as TextLine[],
};

function Shown() {
  const place = usePlace();
  return <Settings page={place.view === 'settings' ? place.page : undefined} />;
}
function open(page: string, core: Record<string, unknown> = {}, projects: { id: string; name: string; path: string; missing: boolean }[] = []) {
  const sent = coreOf({ ...all, ...core });
  go({ view: 'settings', page });
  render(<Shown />);
  inReact(() => void FakeSocket.last.opens().says({ type: 'lists', whole: true, projects, chats: [], goals: [], gone: [] }));
  return sent;
}
let endLinks = () => {};
beforeEach(() => {
  openLive({ open: openFake });
  endLinks = takeLinks();
});
afterEach(async () => {
  await setLanguage('en');
  endLinks();
  closeLive();
  forgetAnswers();
  dropAll();
  vi.unstubAllGlobals();
});
const press = async (name: string | RegExp, role = 'button') => userEvent.click(await screen.findByRole(role, { name }));
const rowOf = (name: string) => screen.getByRole('rowheader', { name: new RegExp(`^${name}`) }).closest('tr')!;

test('who has which skill is seen at once, only for agents that are installed; a press on one shows what it gets, with switches', async () => {
  const both: SkillLine['agents'] = [{ id: 'claude', side: 'person', on: false, canSwitch: true }, { id: 'codex', side: 'person', on: true, canSwitch: false }, { id: 'grok', side: 'person', on: true, canSwitch: true }];
  const sent = open('skills', { [`${from}/skills`]: [skill('lean'), skill('ship', { agents: both })], [`POST ${from}/turn`]: {} });
  await screen.findByText('All 2 skills');
  expect(screen.queryByText('Grok')).toBe(null);
  expect(within(rowOf('ship')).getByText('Claude has it, switched off')).toBeTruthy();
  expect(within(rowOf('ship')).getByText('Codex has it')).toBeTruthy();
  expect(within(rowOf('lean')).queryByText('Codex has it')).toBe(null);
  expect(screen.getByText('1 skill, 1 off')).toBeTruthy();

  await press('Claude');
  await press(/^ship/, 'switch');
  expect(sent.at(-1)).toMatchObject({ where: `${from}/turn`, body: { kind: 'skill', path: '/s/ship', agent: 'claude', side: 'person', on: true } });
  await press('Codex');
  expect(await screen.findByText('Codex has no way to switch off a single skill')).toBeTruthy();
  await press('See all');
});

const many = Array.from({ length: 20 }, (_, at) => ({ id: `a${at}`, label: `Agent ${at}` }));
const withMany = { '/api/agents': agentsOf(...many.map(({ id, label }) => agent(id, label))), [`${from}/agents`]: many.map(({ id, label }) => of(id, label)) };
const seen = (count: number, off = 0): SkillLine['agents'] => many.slice(0, count).map(({ id }, at) => ({ id, side: 'person', on: at >= off, canSwitch: true }));

test('of many agents a line says in words how many have a skill, and names them when they are few', async () => {
  open('skills', { ...withMany, [`${from}/skills`]: [skill('everywhere', { agents: seen(20) }), skill('most', { agents: seen(16, 2) }), skill('rare', { agents: seen(2, 1) })] });
  await screen.findByText('All 3 skills');
  expect(screen.getAllByRole('columnheader').map(({ textContent }) => textContent)).toEqual(['Skill', 'Agents', 'tokens']);
  expect(within(rowOf('everywhere')).getByText('All agents')).toBeTruthy();
  expect(within(rowOf('most')).getByText('16 of 20 agents, 2 off')).toBeTruthy();
  expect(within(rowOf('rare')).getByText('Agent 0 has it, switched off')).toBeTruthy();
  expect(within(rowOf('rare')).getByText('Agent 1 has it')).toBeTruthy();
});

test('of many agents five stand open, the others are folded and can be chosen as well', async () => {
  open('skills', { ...withMany, [`${from}/skills`]: [skill('lean', { agents: seen(20) })] });
  const gets = within((await screen.findByRole('heading', { name: 'What each agent gets' })).closest('section')!);
  expect(gets.getAllByRole('button', { name: /^Agent \d/ })).toHaveLength(5);
  await userEvent.click(gets.getByRole('button', { name: 'Other agents, 15' }));
  await userEvent.click(gets.getByRole('button', { name: /^Agent 19/ }));
  expect(await screen.findByRole('switch', { name: /^lean/ })).toBeTruthy();
});

test('a skill is deleted at once, and the way back is offered', async () => {
  const sent = open('skills:/s/lean', { [`${from}/skills`]: [skill('lean')], [`POST ${from}/remove`]: { copy: 'c1' }, [`POST ${from}/copies/c1/back`]: {}, [`${from}/text?path=%2Fs%2Flean%2FSKILL.md`]: { path: '/s/lean/SKILL.md', side: 'person', agents: [], link: null, text: 'x', version: 'v1' } });
  await press('Delete');
  await waitFor(() => expect(lastNote()?.text).toBe('lean deleted'));
  expect(sent.at(-1)!.body).toMatchObject({ path: '/s/lean', version: 'v1' });
  expect(location.pathname).toBe('/settings/skills');
  await lastNote()!.back!();
  expect(sent.at(-1)!.where).toBe(`${from}/copies/c1/back`);
});

test.each([
  ['a skill of one agent', 'skills', { [`${from}/skills`]: [skill('lean'), skill('ship')] }, 'Claude', /^lean/, /^ship/],
  ['a server of one agent', 'servers', { [`${from}/servers`]: { servers: [server('claude', 'notes'), server('claude', 'vault')], troubles: [] } }, 'Claude', /^notes/, /^vault/],
  ['one server of several agents', 'servers:notes', { [`${from}/servers`]: { servers: [server('claude', 'notes'), server('codex', 'notes')], troubles: [] } }, null, /^Claude/, /^Codex/],
])('a refused switch says why behind the last row, and moves none of them: %s', async (_, page, core, choose, first, last) => {
  open(page, { ...core, [`POST ${from}/turn`]: Response.json({ error: { code: 'changed', text: 'x' } }, { status: 409 }) });
  if (choose) await userEvent.click((await screen.findAllByRole('button', { name: new RegExp(`^${choose}`) }))[0]!);
  await press(first, 'switch');
  const why = await screen.findByRole('alert');
  const row = screen.getByRole('switch', { name: last });
  expect(row.compareDocumentPosition(why) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(why.closest('.leaf-rows')!.contains(row), 'in the card it was pressed in').toBe(true);
  expect(why.closest('.desk-switch')).toBeNull();
  // Which agent was chosen is kept for the next page.
  if (choose) await press('See all');
});

test('agents that start a server in the same way are changed together, each over its own version, and dots stay', async () => {
  const servers = [server('claude', 'vault'), server('codex', 'vault')];
  const sent = open('servers:vault', { [`${from}/servers`]: { servers, troubles: [] }, [`POST ${from}/servers`]: { version: 'n' } });
  await press('Change…');
  const line = screen.getByLabelText('Command');
  await userEvent.type(line, ' --fast');
  await press('Save for Claude, Codex');
  await waitFor(() => expect(sent.filter(({ where }) => where === `${from}/servers`)).toHaveLength(2));
  expect(sent.map(({ body }) => [body.spot.agent, body.version, body.server])).toEqual([
    ['claude', 'claude-1', { command: 'npx', args: ['vault', '--fast'], env: { KEY: '••••••ab' } }], ['codex', 'codex-1', { command: 'npx', args: ['vault', '--fast'], env: { KEY: '••••••ab' } }],
  ]);
});

test('a broken file is named by its line and the other servers stay; asking a server tells what its tools cost', async () => {
  const troubles = [{ agent: 'codex', side: 'person', file: '/home/.codex/config.toml', line: 7, text: 'x' }];
  let cost: object | null = null;
  const line = { name: 'notes', side: 'person', place: 0, version: 'claude-1', line: 'npx notes', offThere: false, on: true };
  open('servers', {
    '/api/settings/servers': () => ({ agents: [{ id: 'claude', label: 'Claude', can: true, servers: [{ ...line, cost }] }] }),
    [`${from}/servers`]: { servers: [server('claude', 'notes')], troubles },
    [`POST ${from}/servers/ask`]: { ok: true, tokens: 150, who: 'notes 1', tools: [{ name: 'a', about: 'A', tokens: 100 }, { name: 'b', about: '', tokens: 50 }], text: null, needsSignIn: false },
  });
  expect((await screen.findByRole('alert')).textContent).toContain('config.toml is broken in line 7');
  expect(screen.getByText(/~\/\.codex\/config\.toml/)).toBeTruthy();
  await userEvent.click(within(rowOf('notes')).getByRole('link'));
  await press('Test it');
  expect(await screen.findByText('150 tokens per chat')).toBeTruthy();
  cost = { tokens: 150, tools: 2, at: 1 };
  inReact(() => void FakeSocket.last.says({ type: 'changed', topics: ['settings'] }));
  inReact(() => go({ view: 'settings', page: 'servers' }));
  await waitFor(() => expect(within(rowOf('notes')).getByText('150')).toBeTruthy());
});

test('in a project a server is left out for our own chats, where the agent lets us; the agent\'s own switch is turned where it does not', async () => {
  const one = (id: string, can: boolean, on = true) => ({ id, label: id, can, servers: [{ name: 'notes', side: 'person', place: 0, version: `${id}-1`, line: 'npx notes', offThere: false, on, cost: null }] });
  const where = '?project=p';
  const sent = open('servers:notes', {
    [`${from}/agents${where}`]: all[`${from}/agents`], [`${from}/servers${where}`]: { servers: [server('claude', 'notes', { canSwitch: false }), server('codex', 'notes')], troubles: [] }, [`${from}/servers`]: { servers: [server('claude', 'notes', { canSwitch: false })], troubles: [] },
    [`/api/settings/servers${where}`]: { agents: [one('claude', true), one('codex', false)] }, 'POST /api/settings/servers': { agents: [one('claude', true, false), one('codex', false)] }, [`POST ${from}/turn`]: {},
  }, [{ id: 'p', name: 'shop', path: '/work', missing: false }]);
  expect(await screen.findByRole('switch', { name: /^Claude/ })).toHaveProperty('disabled', true);
  const { result } = renderHook(() => useScope());
  inReact(() => result.current[1]('p'));
  await press(/^Codex/, 'switch');
  await press(/^Claude/, 'switch');
  expect(sent.map(({ where: to, body }) => [to, body])).toEqual([
    [`${from}/turn`, { project: 'p', kind: 'server', spot: { agent: 'codex', side: 'person', place: 0, name: 'notes' }, on: false }], ['/api/settings/servers', { project: 'p', agent: 'claude', name: 'notes', on: false }],
  ]);
  await waitFor(() => expect(screen.getByRole('switch', { name: /^Claude/ })).toHaveProperty('checked', false));
  inReact(() => result.current[1](null));
});

test('a server from a readme fills the form; one agent that refuses does not cost the others, and only it is asked again', async () => {
  let isBroken = true;
  const sent = open('servers:new', {
    [`POST ${from}/servers/read`]: { servers: [{ name: 'time', server: { command: 'uvx', args: ['time'] } }] },
    [`POST ${from}/servers`]: ({ spot }: { spot: { agent: string } }) => (spot.agent === 'codex' && isBroken ? Response.json({ error: { code: 'exists', text: 'There is one.' } }, { status: 409 }) : { version: 'n' }),
  });
  await userEvent.type(await screen.findByLabelText('Paste from a readme'), 'uvx time');
  await press('Fill in the form');
  await waitFor(() => expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('time'));
  await press('Codex', 'switch');
  await press('Add for 2 agents');
  expect(await screen.findByText('Not added for Codex: there is one of that name already')).toBeTruthy();
  isBroken = false;
  await press('Add for 2 agents');
  await waitFor(() => expect(location.pathname).toBe('/settings/servers%3Atime'));
  expect(sent.filter(({ where }) => where === `${from}/servers`).map(({ body }) => body.spot.agent)).toEqual(['claude', 'codex', 'codex']);
});

test('an agent without instructions is told with the place for them; one that is not installed is not', async () => {
  open('instructions', { [`${from}/instructions`]: [file('/home/.claude/CLAUDE.md'), file('/home/.codex/AGENTS.md', { agents: ['codex'], there: false, version: null }), file('/home/.grok/AGENTS.md', { agents: ['grok'], there: false, version: null })] });
  expect(await screen.findByText('Codex has no instructions yet')).toBeTruthy();
  expect(screen.queryByText(/\.grok/)).toBe(null);
  expect(within(rowOf('CLAUDE.md')).getByText('100')).toBeTruthy();
});

test('the search of the settings finds a page by its words, and things by their own names', async () => {
  // The words of a page are searched without their marks, so this one reads them in Vietnamese.
  await setLanguage('vi');
  open('work', {'/api/settings': { error: 1 }, [`${from}/skills`]: [skill('lean'), skill('ship')], [`${from}/servers`]: { servers: [server('claude', 'shipper'), server('grok', 'shipping')], troubles: [] } });
  await userEvent.type(screen.getByRole('searchbox'), 'ship');
  expect((await screen.findByRole('link', { name: /^ship\b/ })).getAttribute('href')).toBe('/settings/skills%3A%2Fs%2Fship');
  expect(screen.getByRole('link', { name: /^shipper/ })).toBeTruthy();
  expect(screen.queryByRole('link', { name: /^shipping/ })).toBe(null);
  await userEvent.clear(screen.getByRole('searchbox'));
  await userEvent.type(screen.getByRole('searchbox'), 'bien moi truong');
  expect(await screen.findByRole('link', { name: /^Máy chủ MCP/ })).toBeTruthy();
});

test('Escape ends the taking of a key for a quick command, and what was written stays', async () => {
  open('commands', { [`${from}/commands`]: [] });
  await press('Add…');
  await userEvent.type(screen.getByLabelText('Name'), 'Dev');
  await userEvent.click(screen.getByRole('button', { name: 'Press the keys to use' }));
  const left = vi.fn();
  document.addEventListener('keydown', left, { once: true });
  await userEvent.keyboard('{Escape}');
  expect(left.mock.calls[0]![0].defaultPrevented, 'nobody else hears it').toBe(true);
  expect(document.activeElement).toBe(document.body);
  expect(screen.getByLabelText<HTMLInputElement>('Name').value).toBe('Dev');
});

test('a key is taken only once its field was pressed, not from who comes by with Tab', async () => {
  open('commands', { [`${from}/commands`]: [] });
  await press('Add…');
  const field = screen.getByRole('button', { name: 'Press the keys to use' });
  inReact(() => field.focus());
  await userEvent.keyboard('{Alt>}{F7}{/Alt}');
  expect(field.textContent).toBe('Press the keys to use');
  await userEvent.click(field);
  await userEvent.keyboard('{Alt>}{F7}{/Alt}');
  expect(field.textContent).toContain('F7');
});

test('a plugin that could not be installed is said, and its name stays to be tried again', async () => {
  open('plugins', {
    [`${from}/agents`]: [of('claude', 'Claude', { pluginActs: { example: 'one@place', source: null } })],
    [`${from}/plugins`]: { plugins: [], troubles: [] },
    [`POST ${from}/plugins/run`]: Response.json({ error: { code: 'too-many', text: 'There are too many terminals.' } }, { status: 409 }),
  });
  await press('Add…');
  const field = await screen.findByLabelText<HTMLInputElement>('Its name');
  await userEvent.type(field, 'new@shop{Enter}');
  expect((await screen.findByRole('alert')).textContent).toBe('There are too many terminals.');
  expect(field.value).toBe('new@shop');
});

test('an older version of a project is seen and brought back also from where all projects are meant', async () => {
  const copy = { id: 'c1', path: '/work/AGENTS.md', why: 'deleted', what: 'file', at: 1, project: 'p' };
  const sent = open('copies', { [`${from}/copies`]: [copy], [`${from}/copies/c1?project=p`]: { kind: 'text', was: 'Words', now: null }, [`POST ${from}/copies/c1/back`]: {} }, [{ id: 'p', name: 'shop', path: '/work', missing: false }]);
  await press(/^AGENTS\.md/, 'button');
  await screen.findByText('Words');
  await press('Bring this back');
  await waitFor(() => expect(sent.at(-1)).toMatchObject({ where: `${from}/copies/c1/back`, body: { project: 'p' } }));
});

test('a plugin is installed, updated and removed by its agent, in a terminal on the page, and nothing else is begun meanwhile', async () => {
  const user = userEvent.setup();
  const plugin = (id: string, more = {}) => ({ id, name: id.split('@')[0], version: '1', on: true, scope: 'user', agent: 'claude', side: 'person', canSwitch: true, skills: [], ...more });
  const sent = open('plugins', {
    [`${from}/agents`]: [of('claude', 'Claude', { pluginActs: { example: 'one@place', source: 'owner/repo' } }), of('codex', 'Codex')],
    [`${from}/plugins`]: { plugins: [plugin('lean@shop'), plugin('house@org', { scope: 'managed' })], troubles: [] },
    [`POST ${from}/plugins/run`]: { id: 's1' }, 'DELETE /api/shells/s1': {},
  });
  await press('Add…');
  await user.type(await screen.findByLabelText('Its name'), 'new@shop{Enter}');
  await screen.findByRole('button', { name: 'Close' });
  expect(sent.filter(({ method }) => method === 'POST').map(({ body }) => body)).toEqual([{ project: null, agent: 'claude', side: 'person', act: 'add', name: 'new@shop' }]);
  expect(screen.getByRole('button', { name: 'Add…' }).getAttribute('aria-disabled')).toBe('true');
  await user.click(screen.getByRole('button', { name: 'Close' }));
  await waitFor(() => expect(sent.some(({ method, where }) => method === 'DELETE' && where.startsWith('/api/shells/s1'))).toBe(true));
  // What the organisation has put there is not the person's to take away.
  expect(screen.queryByRole('button', { name: 'Update or remove house' })).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Update or remove lean' }));
  await user.click(await screen.findByRole('menuitem', { name: 'Remove' }));
  await waitFor(() => expect(sent.filter(({ method }) => method === 'POST').at(-1)!.body).toEqual({ project: null, agent: 'claude', side: 'person', act: 'remove', name: 'lean@shop', scope: 'user' }));
});

test('a well-known server fills the form, with the page of its maker beside it; each entry is one the core takes', async () => {
  for (const { name, server: its, source } of catalogue) {
    expect(ServerSchema.safeParse(its).success, name).toBe(true);
    expect(serverOf(draftOf(name, its)), name).toEqual({ server: its });
    expect([/^[\w-]{1,64}$/.test(name), new URL(source).protocol, its.address?.startsWith('https://') ?? true], name).toEqual([true, 'https:', true]);
  }
  const user = userEvent.setup();
  const sent = open('servers:new', { [`POST ${from}/servers`]: {} });
  await user.click(await screen.findByRole('button', { name: 'Choose one' }));
  await user.type((await screen.findAllByRole('searchbox')).at(-1)!, 'linear');
  await user.click(await screen.findByRole('menuitemradio', { name: /^Linear/ }));
  expect(screen.getByRole('link', { name: /Linear/ }).getAttribute('href')).toBe('https://linear.app/docs/mcp');
  await user.click(screen.getByRole('button', { name: /^Add/ }));
  await waitFor(() => expect(sent.filter(({ method }) => method === 'POST').at(-1)).toMatchObject({ body: { spot: { agent: 'claude', name: 'linear' }, server: { address: 'https://mcp.linear.app/mcp' } } }));
});
