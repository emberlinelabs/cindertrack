import { act as inReact, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { EnvironmentWish } from '../../../protocol/more-settings.ts';
import { go, usePlace } from '../../frame/place.ts';
import { closeLive, openLive } from '../../live/here.ts';
import { FakeSocket, openFake } from '../../live/tests/help.ts';
import { Settings } from '../settings.tsx';
import { agent, agentsOf, coreOf, keepsSettings, unfold } from './help.ts';

const claude = agent('claude', 'Claude');
const env = (more = {}) => ({ names: [{ name: 'TOKEN', shown: '••••••7Q', pays: false }], args: [], files: [], living: 0, ...more });
const version = (more = {}) => ({ agents: [{ id: 'claude', version: '2.0.1', newest: '2.1.0', isOlder: true, command: 'claude update', update: null, ...more }] });

function Shown() {
  const place = usePlace();
  return <Settings page={place.view === 'settings' ? place.page : undefined} />;
}
function open(page: string, core: Record<string, unknown> = {}) {
  const sent = coreOf({ '/api/agents': agentsOf(claude), '/api/agents/versions': version(), '/api/settings/environment?agent=claude': env(), ...keepsSettings(), ...core });
  go({ view: 'settings', page });
  render(<Shown />);
  inReact(() => void FakeSocket.last.opens().says({ type: 'lists', whole: true, projects: [{ id: 'p', name: 'shop', path: '/shop', missing: false }], chats: [], goals: [], gone: [] }));
  return sent;
}
beforeEach(() => {
  openLive({ open: openFake });
});
afterEach(() => {
  closeLive();
  vi.unstubAllGlobals();
});
const press = async (name: string | RegExp, role = 'button') => userEvent.click(await screen.findByRole(role, { name }));
const part = async (name: string) => within((await screen.findByRole('heading', { name })).closest('section')!);

test('a newer version is told with the command it takes, and one press runs just that', async () => {
  const sent = open('agent-claude', { 'POST /api/agents/claude/update': { shellId: 's' } });
  const its = await part('Version');
  expect(its.getByText('2.1.0 is out')).toBeTruthy();
  expect(its.getByText('claude update')).toBeTruthy();
  await userEvent.click(its.getByRole('button', { name: 'Update' }));
  expect(sent).toEqual([{ method: 'POST', where: '/api/agents/claude/update', body: { command: 'claude update' } }]);
});

test('an update that failed says that the old version still works', async () => {
  open('agent-claude', { '/api/agents/versions': version({ update: { shellId: 's', was: '2.0.1', state: 'failed' } }) });
  expect(await screen.findByText(/Not updated, the old version still works/)).toBeTruthy();
});

test('all agents with a newer version stand together, with the commands one press runs one after the other', async () => {
  const of = (id: string, more = {}) => ({ id, version: '1.0.0', newest: '1.1.0', isOlder: true, command: `${id} update`, update: null, waits: null, ...more });
  let now = [of('claude'), of('codex'), of('pi', { newest: '1.0.0', isOlder: false }), of('hermes', { command: null })];
  const sent = open('server', { '/api/agents': agentsOf(claude, agent('codex', 'Codex'), agent('pi', 'Pi')), '/api/agents/versions': () => ({ agents: now }), 'POST /api/agents/versions': {} });
  const its = await part('Versions of your agents');
  expect(its.getAllByText('1.0.0 → 1.1.0')).toHaveLength(3);
  expect(its.queryByText('Pi')).toBeNull();
  expect(its.getAllByText(/Nobody can tell how this agent was installed/), 'only of the one no press can bring').toHaveLength(1);
  expect(its.getByText(/claude update\s+codex update/)).toBeTruthy();
  await userEvent.click(its.getByRole('button', { name: 'When nothing is at work' }));
  const agents = [{ id: 'claude', command: 'claude update' }, { id: 'codex', command: 'codex update' }];
  expect(sent.at(-1)).toEqual({ method: 'POST', where: '/api/agents/versions', body: { agents, when: 'quiet' } });
  await userEvent.click(its.getByRole('button', { name: 'Update all' }));
  expect(sent.at(-1)!.body).toEqual({ agents, when: 'now' });
  now = [of('claude', { update: { shellId: 's', was: '1.0.0', state: 'running' } }), of('codex', { waits: 'quiet' })];
  inReact(() => void FakeSocket.last.says({ type: 'changed', topics: ['agents'] }));
  expect(await its.findByText(/Waits until nothing is at work/)).toBeTruthy();
  expect(its.getByText(/Updating in the terminal “Update claude”/)).toBeTruthy();
  expect(its.queryByRole('button', { name: /^Update/ })).toBeNull();
  await userEvent.click(its.getByRole('button', { name: 'Not any more' }));
  expect(sent.at(-1)!.body).toEqual({ agents: [], when: 'never' });
});

test('names are kept with their values hidden; what was typed is gone afterwards; it says from when it holds', async () => {
  let now = env({ living: 2 });
  const sent = open('agent-claude', {
    '/api/settings/environment?agent=claude': () => now,
    'POST /api/settings/environment': ({ set = {}, remove = [] }: EnvironmentWish) => (now = { ...now, names: [...now.names.filter(({ name }) => !remove.includes(name)), ...Object.keys(set).map((name) => ({ name, shown: '••••••', pays: name === 'ANTHROPIC_API_KEY' }))] }),
  });
  await unfold();
  const its = await part('Environment');
  expect(await its.findByText('••••••7Q')).toBeTruthy();
  expect(its.queryByText(/In 2 chats it is still loaded/), 'nothing was changed yet').toBe(null);
  await userEvent.click(its.getByRole('button', { name: 'Add…' }));
  await userEvent.type(its.getByLabelText('Name'), 'ANTHROPIC_API_KEY');
  await userEvent.type(its.getByLabelText('Value'), 'secret-1');
  expect(its.getByLabelText<HTMLInputElement>('Value').type).toBe('password');
  await userEvent.click(its.getByRole('button', { name: 'Add' }));
  expect(sent.at(-1)!.body).toEqual({ agent: 'claude', set: { ANTHROPIC_API_KEY: 'secret-1' } });
  expect(await its.findByText(/an agent may bill this key/)).toBeTruthy();
  expect(its.getByText(/In 2 chats it is still loaded/)).toBeTruthy();
  expect(its.queryByLabelText('Value'), 'what was typed is gone').toBeNull();
  await userEvent.click(its.getByRole('button', { name: 'Acts for TOKEN' }));
  await press('Remove', 'menuitem');
  await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Remove' }));
  expect(sent.at(-1)!.body).toEqual({ agent: 'claude', remove: ['TOKEN'] });
  await userEvent.type(its.getByLabelText('More arguments'), '--add-dir{Enter}/more');
  await userEvent.click(its.getByRole('button', { name: 'Save the arguments' }));
  expect(sent.at(-1)!.body).toEqual({ agent: 'claude', args: ['--add-dir', '/more'] });
});

const project = { '/api/settings?project=p': keepsSettings()['/api/settings'], '/api/agents?project=p': agentsOf(claude), '/api/settings/servers?project=p': { agents: [] } };
async function openProject(core: Record<string, unknown>) {
  const sent = open('projects:p', { ...project, '/api/settings/environment?project=p': env({ args: null, files: ['.env'] }), ...core });
  await unfold();
  return sent;
}

test('a .env is shown before it comes: new names are chosen, one that would replace another or bill a key is not', async () => {
  const row = (name: string, state: string, more = {}) => ({ name, shown: '••••••', pays: false, state, why: null, ...more });
  const sent = await openProject({
    '/api/settings/environment/file?project=p&file=.env': { rows: [row('A', 'new'), row('B', 'other'), row('OPENAI_API_KEY', 'new', { pays: true }), row('PATH', 'refused', { why: 'CinderTrack needs "PATH" itself.' })] },
    'POST /api/settings/environment/file': env({ args: null }),
  });
  await press('Take from .env…');
  expect(await screen.findByRole('switch', { name: /^A\b/, checked: true })).toBeTruthy();
  for (const name of ['B', 'OPENAI_API_KEY', 'PATH']) expect(screen.getByRole('switch', { name: new RegExp(`^${name}\\b`), checked: false })).toBeTruthy();
  expect(screen.getByText(/^Cannot be set here/)).toBeTruthy();
  expect(sent).toEqual([]);
  await press(/^B\b/, 'switch');
  await press('Take 2');
  expect(sent.at(-1)).toEqual({ method: 'POST', where: '/api/settings/environment/file', body: { project: 'p', file: '.env', take: ['A', 'B'] } });
});

test('tool servers of a project: what each costs, one press to ask, and why an agent cannot leave one out', async () => {
  const server = (name: string, more = {}) => ({ name, side: 'person', place: 0, version: 'v1', line: `run ${name}`, offThere: false, on: true, cost: null, ...more });
  const servers = { agents: [{ id: 'claude', label: 'Claude', can: true, servers: [server('zebra', { cost: { tokens: 4200, tools: 9, at: 1 } }), server('lion')] }, { id: 'pi', label: 'Pi', can: false, servers: [server('cat')] }] };
  const sent = await openProject({ '/api/settings/servers?project=p': servers, 'POST /api/settings/servers': servers, 'POST /api/agent-files/servers/ask': { ok: false, text: 'It ended with 1' } });
  expect(await screen.findByText('4,200')).toBeTruthy();
  await press(/^zebra/, 'switch');
  expect(sent.at(-1)!.body).toEqual({ project: 'p', agent: 'claude', name: 'zebra', on: false });
  expect(screen.getByRole<HTMLInputElement>('switch', { name: /^cat/ }).disabled).toBe(true);
  expect(screen.getByText(/Pi has no way to leave one server out/)).toBeTruthy();
  await userEvent.click(within(screen.getByRole('switch', { name: /^lion/ }).closest<HTMLElement>('.server')!).getByRole('button', { name: 'Measure' }));
  expect(sent.at(-1)!.body).toEqual({ project: 'p', spot: { agent: 'claude', side: 'person', place: 0, name: 'lion' }, version: 'v1' });
  expect(await screen.findByText('lion did not answer: It ended with 1')).toBeTruthy();
});

test('a program is chosen for files, or a command that has to name the file', async () => {
  const sent = open('chat', { '/api/programs': { programs: [{ id: 'zed', label: 'Zed' }, { id: 'system', label: 'macOS' }] } });
  await press('CinderTrack’s own page');
  await press('Zed', 'menuitemradio');
  expect(sent.at(-1)!.body).toEqual({ set: { openIn: 'zed' } });
  await press('Zed');
  await press('Another command…', 'menuitemradio');
  await userEvent.type(screen.getByLabelText('Command'), 'vim');
  expect(screen.getByText('The command needs {file}')).toBeTruthy();
  await userEvent.type(screen.getByLabelText('Command'), ' {{file}');
  await press('Use this command');
  expect(sent.at(-1)!.body).toEqual({ set: { openIn: 'vim {file}' } });
});

test('folders are left out with how many chats that hides, and come back', async () => {
  const sent = open('outside', { '/api/outside/skipped': { folders: [{ folder: '/old', chats: 12 }] }, 'POST /api/outside/skipped': { folders: [] } });
  expect(await screen.findByText('hides 12 chats')).toBeTruthy();
  await press('Show again');
  expect(sent.at(-1)!.body).toEqual({ folder: '/old', on: false });
  expect(await screen.findByText(/^No folder is left out/)).toBeTruthy();
  await press('Add…');
  await userEvent.type(screen.getByLabelText('Folder'), '~/x{Enter}');
  expect(sent.at(-1)!.body).toEqual({ folder: '~/x', on: true });
});

test('space: sizes as they come; what would go is named, nothing is chosen by itself, and it is asked once more', async () => {
  const kind = (id: string, more = {}) => ({ id, bytes: 0, state: 'known', canGo: 0, pieces: 0, at: 1, ...more });
  const kinds = [kind('chats', { bytes: 1_234_000_000, canGo: 3_000_000, pieces: 1 }), kind('files'), kind('logs', { state: 'waiting', at: null }), kind('worktrees', { bytes: 5e9, state: 'cut' }), kind('steps'), kind('browser'), kind('agents')];
  const sent = open('space', {
    '/api/space': { kinds }, '/api/space/chats': { pieces: [{ id: 'c1', name: 'Old chat', bytes: 2_000_000, at: 5 }, { id: 'c2', name: 'Other chat', bytes: 1_000_000, at: 5 }], stays: 3 },
    'POST /api/space/chats': { pieces: [], stays: 4, gone: [], left: [{ id: 'c1', why: 'It holds work' }] },
  });
  await press(/^Chat/);
  expect(screen.getByText('3 MB can go, 1.2 GB')).toBeTruthy();
  expect(screen.getByText('over 5 GB')).toBeTruthy();
  const first = await screen.findByRole<HTMLInputElement>('checkbox', { name: /Old chat/ });
  expect(first.checked).toBe(false);
  expect(screen.getByText(/3 are in use or hold work/)).toBeTruthy();
  await userEvent.click(first);
  await press('Clear 2 MB');
  expect(sent).toEqual([]);
  await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Clear 2 MB' }));
  expect(sent.at(-1)!.body).toEqual({ ids: ['c1'] });
  expect(await screen.findByText('Old chat stays: It holds work')).toBeTruthy();
});

test('space: after a clearing the sizes are read again, and all that stayed is counted, also of the same name', async () => {
  let isCleared = false;
  const kinds = () => [{ id: 'chats', bytes: 1, state: 'known', canGo: isCleared ? 0 : 7_000_000, pieces: 7, at: 1 }];
  const pieces = Array.from({ length: 8 }, (_, n) => ({ id: `c${n}`, name: 'Chat', bytes: 1_000_000, at: 5 }));
  const cleared = [{ id: 'k', kind: 'chats', piece: 'c7', name: 'Chat', bytes: 1_000_000, goesAt: Date.now() + 1e8 }];
  open('space', {
    '/api/space': () => ({ kinds: kinds(), cleared: isCleared ? cleared : [] }), '/api/space/chats': { pieces, stays: 0 },
    'POST /api/space/chats': () => { isCleared = true; return { pieces: [], stays: 7, gone: ['c7'], left: pieces.slice(0, 7).map(({ id }) => ({ id, why: 'It holds work' })) }; },
  });
  await press(/^Chat/);
  const all = await screen.findByRole('checkbox', { name: 'Choose all' }) as HTMLInputElement;
  await userEvent.click(screen.getAllByRole('checkbox', { name: /^Chat/ })[0]!);
  expect([all.checked, all.indeterminate]).toEqual([false, true]);
  await userEvent.click(all);
  await press('Clear 8 MB');
  await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Clear 8 MB' }));
  expect(await screen.findAllByText('Chat stays: It holds work')).toHaveLength(5);
  expect(screen.getByText('2 more')).toBeTruthy();
  expect(await screen.findByText(/1 cleared/)).toBeTruthy();
});

test('space: what was cleared stands there with its last day, comes back at one press and goes at once only when asked twice', async () => {
  const cleared = [{ id: 'k1', kind: 'files', piece: 'bin', name: null, bytes: 2_000_000, goesAt: Date.now() + 5 * 24 * 3600_000 }];
  const sent = open('space', { '/api/space': { kinds: [], cleared }, 'POST /api/space/cleared/k1/back': {}, 'DELETE /api/space/cleared/k1': {} });
  expect(await screen.findByText('The app’s own bin')).toBeTruthy();
  expect(screen.getByText(/2 MB, goes/)).toBeTruthy();
  await press('Bring back');
  expect(sent.at(-1)).toMatchObject({ method: 'POST', where: '/api/space/cleared/k1/back' });
  await press('Delete now');
  expect(sent).toHaveLength(1);
  await userEvent.click(within(await screen.findByRole('dialog', { name: 'Delete The app’s own bin now?' })).getByRole('button', { name: 'Delete now' }));
  await waitFor(() => expect(sent.at(-1)).toMatchObject({ method: 'DELETE', where: '/api/space/cleared/k1' }));
});

test('keeping the computer awake: what is chosen, and what holds it now', async () => {
  const awake = { setting: 'working', state: 'held', by: { chats: [{ id: 'a', title: 'A' }, { id: 'b', title: 'B' }], rings: 0, runs: [] } };
  const sent = open('server', { '/api/awake': awake });
  const its = await part('Startup and sleep');
  expect(await its.findByText(/Awake now because 2 chats are at work/)).toBeTruthy();
  expect(its.getByText(/A closed laptop sleeps all the same/)).toBeTruthy();
  await userEvent.click(its.getByRole('button', { name: 'While agents work' }));
  await press('Always', 'menuitemradio');
  expect(sent.at(-1)!.body).toEqual({ set: { keepAwake: 'always' } });
});

test('a computer that cannot be kept awake says so', async () => {
  open('server', { '/api/awake': { setting: 'working', state: 'cannot', by: { chats: [], rings: 0, runs: [] } } });
  expect(await screen.findByText(/Nothing on this computer can do it/)).toBeTruthy();
});

test('at login: switched on here, and stopping the server is asked once more', async () => {
  const state = { can: true, state: 'off', isSo: false, offer: false, log: 'Port 3010 is taken', logFile: '/data/at-login.log' };
  const house = { version: '2.0.0', first: false, language: null, layout: 'inline', colours: 'night', computer: { name: 'studio', system: 'mac', home: '/' }, device: { id: 'd', name: 'Chrome' } };
  const sent = open('server', { '/api/at-login': state, 'POST /api/at-login': { ...state, state: 'blocked' }, '/api/house': house, 'POST /api/stop': {} });
  await press(/^Start when I sign in to the computer/, 'switch');
  expect(sent.at(-1)).toEqual({ method: 'POST', where: '/api/at-login', body: { on: true } });
  expect(await screen.findByText(/CinderTrack will not start at the next sign-in/)).toBeTruthy();
  await unfold();
  expect(screen.getByText('Port 3010 is taken')).toBeTruthy();
  await press('Stop');
  expect(sent).toHaveLength(1);
  await userEvent.click(within(await screen.findByRole('dialog', { name: 'Stop CinderTrack on studio?' })).getByRole('button', { name: 'Stop' }));
  await waitFor(() => expect(sent.at(-1)!.where).toBe('/api/stop'));
});

test('the licence stands under the version, and the notices of the packages open there', async () => {
  let notices: Response | null = null;
  open('server', {});
  const others = fetch;
  vi.stubGlobal('fetch', async (where: string, how?: RequestInit) => (where === '/notices.txt' ? (notices ?? new Response('', { status: 404 })) : others(where, how)));
  await unfold();
  expect(await screen.findByText('Copyright (c) 2026 CinderTrack contributors')).toBeTruthy();
  await press('Licences of the packages in it');
  expect(await screen.findByText(/and this one was not/)).toBeTruthy();
  notices = new Response('react 19 (MIT)');
  await press('Licences of the packages in it');
  await press('Licences of the packages in it');
  expect((await screen.findByText('react 19 (MIT)')).getAttribute('role')).toBe('region');
  expect(screen.queryByText(/and this one was not/)).toBeNull();
});

const weight = (bytes: number | null) => ({ bytes, since: new Date(2026, 0, 2, 14, 5).getTime() });
const running = {
  core: weight(120e6), log: 'Chat x could not be served',
  chats: [{ id: 'a', title: 'Tidy the docs', adapter: 'claude', isBusy: false, ...weight(90e6) }, { id: 'b', title: 'Fix the login', adapter: 'codex', isBusy: true, ...weight(410e6) }],
  shells: [{ id: 's', name: 'zsh 1', program: 'vim', ...weight(8e6) }],
  servers: [{ port: 5173, program: 'node', projectId: 'p', chatId: 'b', pid: 77, ...weight(60e6) }, { port: 9000, program: 'claude', projectId: 'p', chatId: null, pid: null, ...weight(null) }],
};

test('what runs stands there with its memory, the heaviest first, and one of it is stopped alone', async () => {
  const sent = open('server', { '/api/running': running, 'POST /api/running/a/stop': {}, 'POST /api/running/b/stop': {}, 'DELETE /api/shells/s?force=1': {}, 'POST /api/projects/p/ports/stop?chat=b': {} });
  const its = await part('What runs');
  await its.findByText('Fix the login');
  const names = [...its.getByRole('heading', { name: 'What runs' }).closest('section')!.querySelectorAll('.leaf-line bdi')].map(({ textContent }) => textContent);
  expect(names.slice(0, 6)).toEqual(['CinderTrack', 'Fix the login', 'Tidy the docs', 'zsh 1', 'node', 'claude']);
  // The day stands there too, and its year once that is not this one.
  expect(its.getByText(/^at work · 410 MB · since Jan 2, (2026, )?02:05\sPM/)).toBeTruthy();
  const stop = (name: string) => userEvent.click(within(its.getByText(name).closest<HTMLElement>('.leaf-line')!).getByRole('button', { name: 'Stop' }));
  expect(within(its.getByText('claude').closest<HTMLElement>('.leaf-line')!).queryByRole('button')).toBeNull();

  await stop('Tidy the docs');
  await waitFor(() => expect(sent.at(-1)!.where).toBe('/api/running/a/stop'));
  for (const [name, tells, where] of [['Fix the login', /stops in the middle of its turn/, '/api/running/b/stop'], ['zsh 1', /vim is running/, '/api/shells/s?force=1'], ['node', /port 5173/, '/api/projects/p/ports/stop?chat=b']] as const) {
    const before = sent.length;
    await stop(name);
    const dialog = within(await screen.findByRole('dialog', { name: `Stop ${name}?` }));
    expect(dialog.getByText(tells)).toBeTruthy();
    expect(sent).toHaveLength(before);
    await userEvent.click(dialog.getByRole('button', { name: 'Stop' }));
    await waitFor(() => expect(sent.at(-1)!.where).toBe(where));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: `Stop ${name}?` })).toBeNull());
  }
  expect(sent.at(-1)!.body).toEqual({ port: 5173, pid: 77 });
  await unfold();
  expect(screen.getByText('Chat x could not be served')).toBeTruthy();
});

const restart = { needed: false, can: true, waits: false, newer: null };
test('a restart is begun now, or waits until nothing is at work', async () => {
  const sent = open('server', { '/api/restart': restart, 'POST /api/restart': {} });
  const its = await part('Restart and stop');
  await userEvent.click(its.getByRole('button', { name: 'When nothing is at work' }));
  await userEvent.click(its.getByRole('button', { name: 'Now' }));
  await waitFor(() => expect(sent.map((one) => one.body)).toEqual([{ when: 'quiet' }, { when: 'now' }]));
});
test('one that waits can be called off', async () => {
  const later = open('server', { '/api/restart': { ...restart, waits: true }, 'POST /api/restart': {} });
  await press('Not any more');
  await waitFor(() => expect(later.at(-1)!.body).toEqual({ when: 'never' }));
});

test('a newer version is told with what brings it, and asking for it can be switched off', async () => {
  const sent = open('server', { '/api/restart': { needed: false, can: true, waits: false, newer: { version: '2.1.0', page: 'https://github.com/emberlinelabs/cindertrack/releases/tag/v2.1.0', command: 'npm install -g cindertrack@latest' } } });
  expect(await screen.findByText('Version 2.1.0 is out')).toBeTruthy();
  expect(screen.getByText(/npm install -g cindertrack@latest/)).toBeTruthy();
  expect(screen.getByRole('link', { name: 'What is new' }).getAttribute('href')).toMatch(/v2\.1\.0$/);
  await press(/^Say when a new version is out/, 'switch');
  expect(sent.at(-1)!.body).toEqual({ set: { tellNewer: false } });
});

test('whether a newer version is out can be checked at once; the page says that it is asked, when that was, and what went wrong', async () => {
  let now: object = { ...restart, checked: { at: null } };
  let answer: (its: object) => void = () => {};
  const sent = open('server', { '/api/restart': () => now, 'POST /api/releases': () => new Promise((done) => (answer = done)) });
  const says = async (more: object) => {
    now = { ...restart, ...more };
    inReact(() => void FakeSocket.last.says({ type: 'changed', topics: ['restart'] }));
  };
  const its = await part('New version');
  const check = await its.findByRole('button', { name: 'Check now' });
  const status = its.getByRole('status');
  expect(status.textContent, 'nobody has answered yet').toBe('');
  await userEvent.click(check);
  expect(sent.at(-1)).toMatchObject({ where: '/api/releases' });
  expect(check.textContent).toBe('Checking…');
  await says({ checked: { at: new Date(2020, 0, 2, 9, 5).getTime() } });
  await waitFor(() => expect(status.textContent).toMatch(/^CinderTrack is up to date · Last check: .*2020/));
  await inReact(async () => answer({}));
  await waitFor(() => expect(check.textContent).toBe('Check now'));

  await userEvent.click(check);
  await inReact(async () => answer(Response.json({ error: { code: 'no-answer', text: 'GitHub did not say which version is the newest. Try again later.' } }, { status: 502 })));
  const why = await its.findByText('GitHub did not say which version is the newest. Try again later.');
  expect(status.textContent, 'what was known stays').toMatch(/2020/);
  const tell = its.getByRole('switch', { name: /Say when a new version is out/ });
  expect(tell.compareDocumentPosition(why) & Node.DOCUMENT_POSITION_FOLLOWING, 'why stands last').toBeTruthy();

  await says({ checked: { at: new Date(2021, 0, 2).getTime() }, press: true, newer: { version: '2.1.0', page: 'https://github.com/emberlinelabs/cindertrack/releases/tag/v2.1.0', command: null } });
  const update = await its.findByRole('button', { name: 'Update' });
  expect(status.textContent).toMatch(/^Last check: .*2021/);
  expect(check.compareDocumentPosition(update) & Node.DOCUMENT_POSITION_FOLLOWING, 'a second press does not land on Update').toBeTruthy();
});
test('where nobody asks for new versions there is nothing to check', async () => {
  open('server', { '/api/restart': { ...restart, checked: null } });
  const its = await part('New version');
  expect(await its.findByRole('switch', { name: /Say when a new version is out/ })).toBeTruthy();
  expect(its.queryByRole('button', { name: 'Check now' })).toBeNull();
});

test('one press brings a newer version, and the page says how far it is, what went wrong, and the way back', async () => {
  const newer = { version: '2.1.0', page: 'https://github.com/emberlinelabs/cindertrack/releases/tag/v2.1.0', command: 'npm install -g cindertrack@latest' };
  let now: object = { ...restart, newer, press: true };
  const sent = open('server', { '/api/restart': () => now, 'POST /api/update': {} });
  const its = await part('New version');
  expect(its.queryByText(/npm install/), 'it takes no command').toBeNull();
  const say = async (more: object) => {
    now = { ...restart, ...more };
    inReact(() => void FakeSocket.last.says({ type: 'changed', topics: ['restart'] }));
  };
  await userEvent.click(its.getByRole('button', { name: 'Update' }));
  expect(sent.at(-1)).toMatchObject({ where: '/api/update', body: { to: 'newer' } });
  await say({ newer, press: true, under: { version: '2.1.0', step: 'trying' } });
  expect(await its.findByText('Trying 2.1.0 with a copy of your data…')).toBeTruthy();
  expect(its.queryByRole('button', { name: 'Update' })).toBeNull();
  await say({ newer, press: true, failed: { version: '2.1.0', at: 1, why: 'That version is not there any more.', isBare: false } });
  expect(await its.findByText('2.1.0 could not take over, and nothing was changed')).toBeTruthy();
  expect(its.getByText('That version is not there any more.')).toBeTruthy();
  expect(its.queryByRole('button', { name: 'Update' }), 'nobody is led to one that has just failed').toBeNull();
  expect(its.getByRole('button', { name: 'Try again' })).toBeTruthy();
  await say({ press: true, before: '2.0.0' });
  await userEvent.click(await its.findByRole('button', { name: 'Go back' }));
  expect(sent.at(-1)!.body).toEqual({ to: 'before' });
});

test('whose name stands under the commits of a project, and which account of gh works there', async () => {
  const where = '/api/projects/p/git/identity';
  const its = { name: 'Grace', email: 'grace@home.example', own: { name: false, email: true }, gh: 'there', accounts: [{ id: 'github.com/ada', active: true }, { id: 'github.com/ada-work', active: false }], account: null };
  const sent = await openProject({ [where]: its, [`POST ${where}`]: { ...its, account: 'github.com/ada-work' } });
  const git = await part('Git and GitHub');
  expect([git.getByText('from your own Git settings'), git.getByText('this project only')]).toHaveLength(2);
  await userEvent.clear(git.getByLabelText('Name in commits'));
  await userEvent.type(git.getByLabelText('Name in commits'), 'Grace at work{Enter}');
  await waitFor(() => expect(sent.at(-1)).toEqual({ method: 'POST', where, body: { name: 'Grace at work' } }));
  await userEvent.click(git.getByRole('button', { name: /^ada/ }));
  await press('ada, active in gh', 'menuitemradio');
  await waitFor(() => expect(sent.at(-1)!.body).toEqual({ account: null }));
  await userEvent.click(git.getByRole('button', { name: 'ada-work' }));
  await press('ada-work', 'menuitemradio');
  await waitFor(() => expect(sent.at(-1)!.body).toEqual({ account: 'github.com/ada-work' }));
});

test('HTML files open in the browser of the app, or in the one of the computer when that is chosen', async () => {
  const sent = open('chat', { '/api/programs': { programs: [] } });
  await press('The browser in CinderTrack');
  await press('This computer’s browser', 'menuitemradio');
  expect(sent.at(-1)!.body).toEqual({ set: { htmlIn: 'computer' } });
});

test('space: the folder with all of it stands first, with how to back it up, and opens before the computer itself', async () => {
  const sent = open('space', { '/api/space': { kinds: [], cleared: [], folder: '/data/.cindertrack' }, 'POST /api/space/folder/open': {} });
  const its = await part('Data folder');
  expect(its.getByText('/data/.cindertrack')).toBeTruthy();
  expect(its.getByText(/stop the server and copy the whole folder/)).toBeTruthy();
  expect(its.getByRole('button', { name: 'Copy the path' })).toBeTruthy();
  await userEvent.click(its.getByRole('button', { name: 'Open' }));
  expect(sent.at(-1)).toMatchObject({ method: 'POST', where: '/api/space/folder/open' });
});

test('space: a folder that does not open says why until one closes it', async () => {
  open('space', { '/api/space': { kinds: [], cleared: [], folder: '/data/.cindertrack' }, 'POST /api/space/folder/open': Response.json({ error: { code: 'cannot', text: 'No program opens folders here' } }, { status: 500 }) });
  const its = await part('Data folder');
  await userEvent.click(its.getByRole('button', { name: 'Open' }));
  const why = await its.findByRole('alert');
  expect(why.textContent).toContain('No program opens folders here');
  await userEvent.click(within(why).getByRole('button', { name: 'Close' }));
  expect(its.queryByRole('alert')).toBeNull();
});
