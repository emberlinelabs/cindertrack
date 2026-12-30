import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, onTestFinished, test, vi } from 'vitest';
import type { ClientFrame, ServerFrame } from '../../protocol/wire.ts';
import { App } from '../app.tsx';
import { keep } from '../frame/kept.ts';
import { go } from '../frame/place.ts';
import { answers, chats, socketOf } from '../frame/show-world.ts';
import { closeLive, openLive } from '../live/here.ts';

const world = () => (window as unknown as { world: { did: ClientFrame[]; cut(): void; say(frame: ServerFrame): void } }).world;
function open(name: string, layout = 'inline'): void {
  const scene = { layout, look: 'night', name };
  const answer = answers(scene);
  vi.stubGlobal('fetch', async (address: string, init?: RequestInit) => {
    const said = answer(address, init?.body ? JSON.parse(String(init.body)) : undefined);
    return said ? Response.json(said) : Response.json({ error: { code: 'not-found', text: 'Not here' } }, { status: 404 });
  });
  openLive({ open: socketOf(scene), page: async () => ({ items: [], epoch: 0, more: false }) });
  render(<App />);
}
beforeEach(() => {
  localStorage.clear();
  history.replaceState(null, '', '/');
});
afterEach(() => {
  closeLive();
  vi.unstubAllGlobals();
});

test('a device that is not in stands before the door, and one that was in hears that it was signed out', async () => {
  open('signed-out');
  expect(await screen.findByRole('textbox', { name: 'Code' })).toBeTruthy();
  expect(screen.queryByText(/was signed out/)).toBeNull();
});

test('without a core the page says so and offers to connect', async () => {
  open('no-core');
  expect(await screen.findByRole('heading', { name: 'CinderTrack does not answer' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Connect now' })).toBeTruthy();
});

test('the first time it shows the agents, the folders and one button; after that a new chat', async () => {
  open('first');
  expect(await screen.findByRole('heading', { name: 'Welcome to CinderTrack' })).toBeTruthy();
  expect((await screen.findByRole<HTMLInputElement>('radio', { name: /cindertrack/ })).checked).toBe(false);
  expect(screen.getByRole<HTMLInputElement>('radio', { name: /aurora-shop/ }).checked).toBe(true);
  expect(await screen.findByText('3 more agents, can be added later')).toBeTruthy();
  // What that button does stands in start/tests/agent-sign-in.test.tsx.
  expect(screen.getByRole('button', { name: 'Sign in' })).toBeTruthy();
  await act(async () => screen.getByRole('button', { name: 'Begin' }).click());
  expect(await screen.findByRole('heading', { name: 'aurora-shop' })).toBeTruthy();
  expect(location.pathname + location.search).toBe('/new?in=aurora-shop');
});

test('whoever goes on to a folder of another computer has begun, also while there is no chat', async () => {
  open('first');
  await screen.findByRole('heading', { name: 'Welcome to CinderTrack' });
  await act(async () => keep('new folder', { id: 'studiostudio', name: 'studio', state: 'on' }));
  expect(await screen.findByRole('region', { name: 'Choose a folder on studio' })).toBeTruthy();
  await act(async () => keep('new folder', false));
  expect(screen.queryByRole('heading', { name: 'Welcome to CinderTrack' })).toBeNull();
});

test('without a folder "Begin" says what is missing; to take one is to begin there, and the page does not come back', async () => {
  open('first-folder');
  const begin = await screen.findByRole('button', { name: 'Begin' });
  expect(begin.getAttribute('aria-disabled')).toBe('true');
  expect(await screen.findByText('Choose a folder first')).toBeTruthy();
  await act(async () => (await screen.findByRole('button', { name: 'Take this folder' })).click());
  // That there is a project now is told over the line, which is silent here.
  expect(await screen.findByRole('heading', { name: 'Choose a project' })).toBeTruthy();
  expect(location.pathname + location.search).toBe('/new?in=aurora-shop');
  cleanup();
  closeLive();
  open('first-folder');
  expect(await screen.findByRole('heading', { name: 'Choose a project' })).toBeTruthy();
});

test('who wants in from outside is asked about where there is no list yet: at the first start, and before the way to the Home Screen', async () => {
  const knocks = (name: string) => {
    open(name);
    const real = fetch;
    vi.stubGlobal('fetch', async (where: string, init?: RequestInit) => (where === '/api/knocks' ? Response.json({ open: [{ id: 'k', name: 'iPhone · Safari', words: 'amber otter', until: Date.now() + 300_000, code: 'ABCD' }], closedUntil: null }) : real(where, init)));
  };
  knocks('first');
  expect(await screen.findByRole('heading', { name: 'Welcome to CinderTrack' })).toBeTruthy();
  expect(await screen.findByText('amber otter')).toBeTruthy();
  cleanup();
  closeLive();
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (iPhone; CPU iPhone OS 19_2 like Mac OS X)');
  onTestFinished(() => void vi.restoreAllMocks());
  history.replaceState(null, '', '/#in=K7Q4-M2XP');
  knocks('');
  expect(await screen.findByRole('button', { name: 'Go on here' })).toBeTruthy();
  expect(await screen.findByText('amber otter')).toBeTruthy();
});

test('when the line is cut the chat stays and says that it is old', async () => {
  history.replaceState(null, '', '/chat/smooth');
  open('');
  expect(await screen.findByRole('heading', { name: 'A smoother app' })).toBeTruthy();
  act(() => world().cut());
  expect(await screen.findByText(/^No connection to the computer since/)).toBeTruthy();
  expect(screen.getByRole('heading', { name: 'A smoother app' })).toBeTruthy();
});

test('what an agent opened in the panel gives its place back, whoever takes it away', async () => {
  const { innerWidth: before, happyDOM } = window as unknown as { innerWidth: number; happyDOM: { setViewport(size: { width: number }): void } };
  happyDOM.setViewport({ width: 1440 });
  onTestFinished(() => happyDOM.setViewport({ width: before }));
  localStorage.setItem('cindertrack.panel', JSON.stringify({ open: true, tab: 'changes' }));
  history.replaceState(null, '', '/chat/smooth');
  open('');
  const panel = await screen.findByRole('complementary', { name: 'Panel' });
  // The core shows something only to a page that has said that it is at this chat.
  await waitFor(() => expect(world().did).toContainEqual(expect.objectContaining({ type: 'visible', chatId: 'smooth' })));
  const standing = () => panel.querySelector('[aria-current=page]')?.textContent;
  const show = (closed?: true) => act(async () => world().say({ type: 'show', id: 's', chatId: 'smooth', what: { view: 'files' }, ...(closed && { closed }) }));
  expect(standing()).toBe('Changes');
  await show();
  expect(standing()).toBe('Files');
  await show(true);
  expect(standing()).toBe('Changes');
  await show();
  await act(async () => screen.getByRole('button', { name: 'Undo' }).click());
  expect(standing()).toBe('Changes');
});

/** A window of this width, until the test is over. */
function wide(width: number): void {
  const { innerWidth: before, happyDOM } = window as unknown as { innerWidth: number; happyDOM: { setViewport(size: { width: number }): void } };
  happyDOM.setViewport({ width });
  onTestFinished(() => happyDOM.setViewport({ width: before }));
}
const panel = () => screen.queryByRole('complementary', { name: 'Panel' });
const standing = () => panel()?.querySelector('[aria-current=page]')?.textContent ?? null;
const to = (chatId: string) => act(async () => go({ view: 'chat', chatId }));

test('each chat keeps its own panel: what stood in it is there untouched when one comes back, and another chat changes nothing of it', async () => {
  wide(1440);
  localStorage.setItem('cindertrack.panel', JSON.stringify({ open: false, tab: 'changes' }));
  history.replaceState(null, '', '/chat/e2e');
  open('');
  const turn = (name: string) => act(async () => within(panel()!).getByRole('link', { name }).click());
  await screen.findByRole('button', { name: 'Show the panel' });

  // Opened by an address, as the terminal of an agent is.
  await act(async () => go({ view: 'terminal', chatId: 'e2e', path: 'chat' }));
  await waitFor(() => expect(panel()!.querySelector('.panel-body > *')).not.toBeNull());
  const [its, body] = [panel()!, panel()!.querySelector('.panel-body > *')];
  expect(standing()).toBe('Terminal');
  await to('pay');
  // The panel was shut on this device, and what was opened beside the other chat is not opened here.
  expect(panel()).toBeNull();
  await act(async () => screen.getByRole('button', { name: 'Show the panel' }).click());
  await turn('Files');
  expect(standing()).toBe('Files');
  await to('e2e');
  expect([standing(), panel() === its, its.querySelector('.panel-body > *') === body]).toEqual(['Terminal', true, true]);
  // The same chat pressed once more changes nothing either.
  await to('e2e');
  expect(standing()).toBe('Terminal');
  await to('pay');
  expect(standing()).toBe('Files');
  await act(async () => within(panel()!).getByRole('button', { name: 'Close the panel' }).click());
  await to('e2e');
  expect(standing()).toBe('Terminal');
  await to('pay');
  expect(panel()).toBeNull();
});

test('a step back within a chat gives the panel the page it had before', async () => {
  wide(1440);
  localStorage.setItem('cindertrack.panel', JSON.stringify({ open: false, tab: 'changes' }));
  history.replaceState(null, '', '/chat/german');
  open('');
  await screen.findByRole('button', { name: 'Show the panel' });
  await act(async () => go({ view: 'files', chatId: 'german', path: 'a.ts' }));
  expect(screen.queryByRole('complementary', { name: 'Panel' })).not.toBeNull();
  await act(async () => history.back());
  await waitFor(() => expect(screen.queryByRole('complementary', { name: 'Panel' })).toBeNull());
});

test('a drawer, too, stands there untouched when one comes back to its chat, until somebody shuts it', async () => {
  wide(1000);
  history.replaceState(null, '', '/chat/metrics');
  open('');
  await screen.findByRole('button', { name: 'Show the panel' });
  await act(async () => go({ view: 'terminal', chatId: 'metrics', path: 'chat' }));
  await waitFor(() => expect(panel()!.querySelector('.panel-body > *')).not.toBeNull());
  const [its, body] = [panel()!, panel()!.querySelector('.panel-body > *')];
  await to('tables');
  expect(panel()).toBeNull();
  await to('metrics');
  expect([standing(), panel() === its, its.querySelector('.panel-body > *') === body]).toEqual(['Terminal', true, true]);
  await act(async () => document.querySelector<HTMLElement>('.veil')!.click());
  await waitFor(() => expect(panel()).toBeNull());
  await to('tables');
  await to('metrics');
  expect(panel()).toBeNull();
  // Shut is not gone: the button brings the same one.
  await act(async () => screen.getByRole('button', { name: 'Show the panel' }).click());
  expect([standing(), panel() === its]).toEqual(['Terminal', true]);
});

test('an agent closes what it opened also after the person was at another chat', async () => {
  wide(1440);
  localStorage.setItem('cindertrack.panel', JSON.stringify({ open: true, tab: 'changes' }));
  history.replaceState(null, '', '/chat/node');
  open('');
  await screen.findByRole('complementary', { name: 'Panel' });
  await waitFor(() => expect(world().did).toContainEqual(expect.objectContaining({ type: 'visible', chatId: 'node' })));
  const show = (closed?: true) => act(async () => world().say({ type: 'show', id: 's', chatId: 'node', what: { view: 'files' }, ...(closed && { closed }) }));
  const before = standing();
  await show();
  expect(standing()).toBe('Files');
  await to('tables');
  await to('node');
  expect(standing()).toBe('Files');
  await show(true);
  expect(standing()).toBe(before);
});

test('one press shuts the panel also in a page that began with the address of a goal', async () => {
  wide(1440);
  history.replaceState({ from: '/chat/smooth', depth: 1 }, '', '/goal/ring');
  open('', 'beside');
  await screen.findByRole('complementary', { name: 'Panel' });
  // The browser takes the step a moment later.
  vi.spyOn(history, 'back').mockImplementation(() => void setTimeout(() => {
    history.replaceState(null, '', '/chat/smooth');
    dispatchEvent(new PopStateEvent('popstate'));
  }));
  onTestFinished(() => void vi.restoreAllMocks());
  await act(async () => within(panel()!).getByRole('button', { name: 'Close the panel' }).click());
  await waitFor(() => expect(location.pathname).toBe('/chat/smooth'));
  expect(panel()).toBeNull();
});

test('the terminal of the agent goes from the panel as soon as it is closed, also while its agent still works, and what stood there before comes back', async () => {
  wide(1440);
  localStorage.setItem('cindertrack.panel', JSON.stringify({ open: true, tab: 'changes' }));
  history.replaceState(null, '', '/chat/pounds');
  open('');
  await screen.findByRole('complementary', { name: 'Panel' });
  const line = chats.find(({ id }) => id === 'pounds')!;
  const shared = (inTerminal?: true) => act(async () => world().say({ type: 'lists', whole: false, projects: [], chats: [{ ...line, state: 'working', since: 1, ...(inTerminal && { inTerminal }) }], goals: [], gone: [] }));
  const before = standing();
  const openIt = async () => {
    await act(async () => go({ view: 'terminal', chatId: 'pounds', path: 'chat' }));
    // The page is there a moment before the core has told that the terminal comes.
    expect(standing()).toBe('Terminal');
    await waitFor(() => expect(panel()!.querySelector('.terminal-page')).not.toBeNull());
    await shared(true);
    expect(standing()).toBe('Terminal');
  };
  await openIt();
  await shared();
  expect([standing(), location.pathname]).toEqual([before, '/chat/pounds']);

  // Closed while one is at another chat, it moves nobody; back again it is gone.
  await openIt();
  await to('tags');
  await shared();
  expect(location.pathname).toBe('/chat/tags');
  await to('pounds');
  expect(standing()).toBe(before);
});
