import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, test, vi } from 'vitest';
import { useKept } from '../kept.ts';
import { addressOf, bothAt, bothNow, closeOne, focusOn, go, goUp, openBeside, placeAt, placeNow, settingsPage, takeLinks, talkOf, usePlace, type Place } from '../place.ts';

const places: Place[] = [
  { view: 'list' }, { view: 'new' }, { view: 'new', projectId: 'p 1' }, { view: 'chat', chatId: 'c1' }, { view: 'chat', chatId: 'c1', itemId: 'i/9' }, { view: 'helper', chatId: 'c1', helperId: 'a/7' }, { view: 'helper', chatId: 'c1', helperId: 'a7', itemId: 'i/9' }, { view: 'goal', goalId: 'g1' },
  { view: 'goals', chatId: 'c1' }, { view: 'all' }, { view: 'schedules' }, { view: 'settings' }, { view: 'settings', page: 'look' }, { view: 'settings', page: 'skills:/a b', project: 'p 1' }, { view: 'changes', chatId: 'c1', path: 'src/a b.ts:12' },
  { view: 'files', chatId: 'c1' }, { view: 'terminal', chatId: 'c1' }, { view: 'pair' }, { view: 'surface', surfaceId: 's1' }, { view: 'surface', surfaceId: 's1', full: true },
  { view: 'agent', chatId: 'c1', path: 'c2' }, { view: 'agent', chatId: 'c1', path: 'act:a/7', itemId: 'i/9' },
];

beforeEach(() => history.replaceState(null, '', '/'));

test('every place has an address, and the address leads back to it', () => {
  for (const place of places) expect(placeAt(new URL(addressOf(place), 'http://localhost'))).toEqual(place);
  for (const pathname of ['/no/such', '/chat', '/goal/', '/%E0%A4%A']) expect(placeAt({ pathname, search: '' })).toEqual({ view: 'list' });
});

const Here = () => <p role="status">{JSON.stringify(usePlace())}</p>;
const here = () => JSON.parse(screen.getByRole('status').textContent) as Place;

test('going up is the way back where one came from there, and else takes the place of where one is', async () => {
  render(<Here />);
  act(() => go({ view: 'chat', chatId: 'c1' }));
  act(() => go({ view: 'chat', chatId: 'c1' }));
  expect(here()).toEqual({ view: 'chat', chatId: 'c1' });
  const steps = history.length;
  act(() => go({ view: 'settings' }, { replace: true }));
  expect(history.length).toBe(steps);
  act(() => goUp({ view: 'chat', chatId: 'c2' }));
  expect(here()).toEqual({ view: 'chat', chatId: 'c2' });
  expect(history.length).toBe(steps);
  // Back to the list it came from: the browser's own step, which the page hears of later.
  act(() => goUp({ view: 'list' }));
  await screen.findByText('{"view":"list"}');
});

test('a step forward that comes from outside, such as the menu of the desktop app, closes what lies over the page and stays', async () => {
  render(<Here />);
  act(() => go({ view: 'settings' }));
  const open = ['dialog', 'one below'];
  // The page of these tests knows no dialog that lies over it.
  const all = vi.spyOn(document, 'querySelectorAll').mockImplementation((what) => (String(what) === 'dialog:modal' ? open.map(() => ({ close: () => open.pop() })) : []) as never);
  act(() => {
    history.pushState({ depth: ((history.state as { depth?: number }).depth ?? 0) + 1 }, '', '/chat/c9');
    dispatchEvent(new PopStateEvent('popstate'));
  });
  all.mockRestore();
  expect(open).toEqual([]);
  expect(here()).toEqual({ view: 'chat', chatId: 'c9' });
  act(() => goUp({ view: 'list' }));
});

test('a press with ⌘, on a file, to elsewhere or for a new page is left to the browser', async () => {
  const end = takeLinks();
  const left: string[] = [];
  const hear = (event: Event) => { if (!event.defaultPrevented) left.push((event.target as HTMLElement).textContent); event.preventDefault(); };
  window.addEventListener('click', hear);
  render(<><a href="/chat/c1">Chat</a><a href="/api/files/x">File</a><a href="https://example.com/chat/c2">Elsewhere</a><a href="/goals" target="_blank">New page</a></>);
  for (const name of ['File', 'Elsewhere', 'New page']) await userEvent.click(screen.getByText(name));
  fireEvent.click(screen.getByText('Chat'), { metaKey: true });
  expect(left).toEqual(['File', 'Elsewhere', 'New page', 'Chat']);
  window.removeEventListener('click', hear);
  end();
});

test('what is kept stays when the screen is left, and is the same everywhere', async () => {
  const Fold = ({ name }: { name: string }) => {
    const [open, setOpen] = useKept(`open:${name}`, false);
    return <button onClick={() => setOpen(!open)}>{open ? 'open' : 'closed'}</button>;
  };
  const { unmount } = render(<><Fold name="a" /><Fold name="a" /><Fold name="b" /></>);
  await userEvent.click(screen.getAllByRole('button')[0]!);
  const said = () => screen.getAllByRole('button').map((it) => it.textContent);
  expect(said()).toEqual(['open', 'open', 'closed']);
  unmount();
  render(<Fold name="a" />);
  expect(said()).toEqual(['open']);
});

test('a page of the settings about one thing is told from an agent whose id has a colon', () => {
  expect(settingsPage('skills:/a/b:c')).toEqual({ page: 'skills', thing: '/a/b:c' });
  expect([settingsPage('skills'), settingsPage('agent-own:lantern')]).toEqual([{ page: 'skills' }, { page: 'agent-own:lantern' }]);
});

test('two chats stand in the address in their order, and the path says which one has the focus', () => {
  (window as unknown as { happyDOM: { setViewport(size: { width: number }): void } }).happyDOM.setViewport({ width: 1440 });
  const two = '?both=c1,c2';
  const at = () => location.pathname + location.search;
  go({ view: 'chat', chatId: 'c1' });
  openBeside('c2');
  expect([at(), bothNow()]).toEqual([`/chat/c2${two}`, ['c1', 'c2']]);
  const steps = history.length;
  focusOn('c1');
  expect([at(), history.length]).toEqual([`/chat/c1${two}`, steps]);
  // Its goals and pages keep the other one beside it.
  go({ view: 'goal', goalId: 'g1' });
  expect(at()).toBe(`/goal/g1${two}`);
  // From the list: the other one gets the focus, a third one takes the place of the one that had it.
  go({ view: 'chat', chatId: 'c2' });
  expect(at()).toBe(`/chat/c2${two}`);
  go({ view: 'chat', chatId: 'c3' });
  expect(at()).toBe('/chat/c3?both=c1,c3');
  openBeside('c4');
  expect(at()).toBe('/chat/c4?both=c4,c3');
  closeOne('c4');
  expect([at(), bothNow()]).toEqual(['/chat/c3', null]);
  go({ view: 'settings' });
  openBeside('c5');
  expect(at()).toBe('/chat/c5');
  for (const wrong of ['?both=c1', '?both=c1,c1', '?both=c8,c9', '?both=c5,c1,c2']) expect(bothAt(new URL(`/chat/c5${wrong}`, 'http://localhost'))).toBeNull();
  expect(bothAt(new URL('/settings?both=c1,c2', 'http://localhost'))).toBeNull();
});

test('a sub agent that is read stays beside a page of the panel and beside the other chat, until its chat is opened', () => {
  const agent: Place = { view: 'helper', chatId: 'c1', helperId: 'a1' };
  go(agent);
  go({ view: 'files', chatId: 'c1', path: 'a.ts' });
  expect(talkOf('c1')).toEqual(agent);
  go({ view: 'chat', chatId: 'c1' });
  expect(talkOf('c1')).toEqual({ view: 'chat', chatId: 'c1' });

  go(agent);
  openBeside('c2');
  expect([placeNow(), talkOf('c1')]).toEqual([{ view: 'chat', chatId: 'c2' }, agent]);
  focusOn('c1');
  expect(placeNow()).toEqual(agent);
  closeOne('c2');
  expect(placeNow()).toEqual(agent);
  // Another chat alone: what was read is left.
  go({ view: 'chat', chatId: 'c3' });
  go({ view: 'flow', chatId: 'c1' });
  expect(talkOf('c1')).toEqual({ view: 'chat', chatId: 'c1' });
});
