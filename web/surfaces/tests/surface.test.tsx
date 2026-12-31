import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Binding, SurfaceLine } from '../../../protocol/surfaces.ts';
import type { Action } from '../../../protocol/wire.ts';
import { go } from '../../frame/place.ts';
import { lastNote } from '../../list/way-back.ts';
import { closeLive, openLive } from '../../live/here.ts';
import { chatLine, FakeSocket, openFake } from '../../live/tests/help.ts';
import { setLanguage } from '../../words/words.ts';
import { SurfaceMention, SurfaceTabs } from '../mention.tsx';
import { SurfaceView } from '../surface.tsx';

const line = (more: Partial<SurfaceLine> = {}): SurfaceLine => ({ id: 's', projectId: 'p', chatId: 'c', goalId: null, title: 'Measure the speed', kind: 'drawing', version: 1, madeBy: 'claude', pinned: false, savedAs: null, changedAt: Date.now(), closedAt: null, ...more });
const at = (path: string) => ({ '@path': path });
type Part = Record<string, unknown> & { id: string; component: string };

beforeEach(() => {
  history.replaceState(null, '', '/');
  vi.stubGlobal('fetch', async () => new Response('{"versions":[]}', { headers: { 'content-type': 'application/json' } }));
  openLive({ open: openFake });
  FakeSocket.last.greets([chatLine('c', { folder: '/home/project' })]).says({ type: 'lists', whole: false, projects: [], chats: [], goals: [], surfaces: [line()], gone: [] });
});
afterEach(async () => {
  cleanup();
  closeLive();
  vi.unstubAllGlobals();
  await setLanguage('en');
});

function put(components: Part[], data: Record<string, unknown> = {}, bindings: Binding[] = []) {
  FakeSocket.last.says({ type: 'surface', surfaceId: 's', whole: true, version: 1, body: { kind: 'drawing', parts: { catalogId: 'cindertrack:parts/1', components } }, set: Object.fromEntries(Object.entries(data).map(([name, value]) => [`/${name}`, value])), bindings });
}
const show = (...given: Parameters<typeof put>) => {
  const view = render(<SurfaceView surfaceId="s" in="panel" />);
  act(() => put(...given));
  return view;
};
const change = (set: Record<string, unknown>) => act(() => void FakeSocket.last.says({ type: 'surface', surfaceId: 's', whole: false, version: 1, set }));
const done = <T extends Action['type']>(type: T) => FakeSocket.last.of('do').map(({ id, action }) => ({ id, ...action })).filter((action): action is { id: string } & Extract<Action, { type: T }> => action.type === type);
const say = async (id: string, text?: string) => act(async () => void FakeSocket.last.says({ type: 'did', id, ...(text && { error: { code: 'not-agreed', text } }) }));
const root = (...children: Part[]): Part[] => [{ id: 'root', component: 'Column', children: children.map(({ id }) => id) }, ...children];

test('whose it is stands over it, and what cannot be drawn is a quiet line that names it, without taking the rest along', () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  show(root(
    { id: 'a', component: 'Text', text: 'Runs **much** faster' },
    { id: 'b', component: 'Missing', text: '/1: there is no part "gauge"; there are text, picture.' },
    { id: 'c', component: 'Hologram' },
    { id: 'd', component: 'Missing', text: 'pics/not-there.png' },
    // Data is an agent's: any part gets the wrong thing one day.
    ...['Table', 'Chart', 'Steps', 'Progress', 'State', 'Compare', 'ChoicePicker', 'Slider', 'DateTimeInput', 'TextField', 'Log', 'Tabs', 'Button'].map((component, index) => ({ id: `x${index}`, component, rows: at('/odd'), points: at('/odd'), steps: at('/odd'), value: at('/odd'), state: at('/odd'), items: at('/odd'), options: at('/odd'), text: at('/odd'), tabs: 7, action: 3, child: 'nobody' })),
    { id: 'z', component: 'Text', text: 'Still here' },
  ), { odd: { deep: [null, 1] } });
  const frame = screen.getByRole('region', { name: 'Measure the speed' });
  expect(within(frame).getByRole('heading', { name: 'Measure the speed' })).toBeTruthy();
  expect(within(frame).getByText(/^Made by Claude,/)).toBeTruthy();
  expect(screen.getByText('much').tagName).toBe('STRONG');
  expect(screen.getByText('One piece could not be drawn: /1: there is no part "gauge"')).toBeTruthy();
  expect(screen.getByText(/“Hologram”/)).toBeTruthy();
  expect(screen.getByText('This picture is not there: pics/not-there.png')).toBeTruthy();
  expect(screen.getByText('Still here')).toBeTruthy();
});

test('one part for each entry, and only what changed is another', () => {
  show([{ id: 'root', component: 'Grid', children: { path: '/list', componentId: 'one' } }, { id: 'one', component: 'State', state: at('state'), label: at('name') }], { list: [{ name: 'Review', state: 'working' }, { name: 'Translate', state: 'needs-you' }] });
  expect(screen.getAllByRole('img').map((mark) => mark.getAttribute('aria-label')).filter((name) => name !== 'Claude')).toEqual(['working', 'awaiting decision']);
  const second = screen.getByText('Translate');
  change({ '/list/0/state': 'done' });
  expect(screen.getByRole('img', { name: 'done' })).toBeTruthy();
  expect(screen.getByText('Translate')).toBe(second);
});

test('what somebody types stands as they type it, whatever comes from the agent or comes back from the core', async () => {
  const user = userEvent.setup();
  show(root({ id: 'f', component: 'TextField', label: 'Name', value: at('/name') }, { id: 'n', component: 'TextField', variant: 'number', label: 'Number', value: at('/count') }), { name: 'old', count: 3 });
  const field = screen.getByLabelText<HTMLInputElement>('Name');
  await user.clear(field);
  await user.type(field, 'new');
  change({ '/name': "the agent's" });
  expect(field.value).toBe('new');
  await waitFor(() => expect(done('surface-fill').at(-1)).toMatchObject({ set: { '/name': 'new' } }));
  // An older word of ours comes back late, then the agent changes another place.
  change({ '/name': 'ne' });
  change({ '/count': 5 });
  expect(field.value).toBe('new');
  expect(screen.getByLabelText<HTMLInputElement>('Number').value).toBe('5');

  await user.clear(screen.getByLabelText('Number'));
  await user.type(screen.getByLabelText('Number'), '1,5x');
  expect(screen.getByRole('alert').textContent).toBe('This has to be a number');
  await user.type(screen.getByLabelText('Number'), '{Backspace}');
  await waitFor(() => expect(done('surface-fill').at(-1)).toMatchObject({ set: { '/count': 1.5 } }));

  // Nobody is in the field, it was sent and answered: from here on the agent's word counts again.
  await user.tab();
  for (const { id } of done('surface-fill')) await say(id);
  change({ '/name': "the agent's" });
  expect(field.value).toBe("the agent's");
});

test('typed without a line, it is sent when there is one again', async () => {
  const user = userEvent.setup();
  show(root({ id: 'f', component: 'TextField', label: 'Name', value: at('/name') }));
  act(() => FakeSocket.last.close());
  await user.type(screen.getByLabelText('Name'), 'a');
  const before = FakeSocket.all.length;
  act(() => void window.dispatchEvent(new Event('online')));
  expect(FakeSocket.all.length).toBe(before + 1);
  act(() => void FakeSocket.last.greets());
  expect(FakeSocket.last.of('watch-surface')).toEqual([{ type: 'watch-surface', surfaceId: 's', on: true }]);
  act(() => put(root({ id: 'f', component: 'TextField', label: 'Name', value: at('/name') }), { name: 'old' }));
  expect(screen.getByLabelText<HTMLInputElement>('Name').value).toBe('a');
  await waitFor(() => expect(done('surface-fill')).toMatchObject([{ set: { '/name': 'a' } }]));
});

test('a button tells its agent what stands there now, after what was typed', async () => {
  const user = userEvent.setup();
  show(root(
    { id: 'f', component: 'TextField', label: 'Name', value: at('/name') },
    { id: 'l', component: 'Text', text: 'Take' },
    { id: 'b', component: 'Button', variant: 'primary', child: 'l', action: { event: { name: 'take', context: { name: at('/name') } } } },
    { id: 'c', component: 'Button', child: 'l', '@checks': [{ condition: { '@call': 'required', args: { value: at('/lost') } }, message: 'A date is missing' }], action: { event: { name: 'no' } } },
  ));
  await user.type(screen.getByLabelText('Name'), 'blue');
  const [button, off] = screen.getAllByRole('button', { name: 'Take' });
  expect(off!.getAttribute('aria-disabled')).toBe('true');
  expect(screen.getByText('A date is missing')).toBeTruthy();
  await user.click(button!);
  const all = FakeSocket.last.of('do').map(({ action }) => action);
  expect(all.slice(-2)).toMatchObject([{ type: 'surface-fill', set: { '/name': 'blue' } }, { type: 'surface-tell', version: 1, name: 'take', values: { name: 'blue' } }]);
  await say(done('surface-tell')[0]!.id);
  expect(screen.getByText('Sent to Claude')).toBeTruthy();
});

test('a command is asked for word for word, once, outside of what the agent drew; and it says what came of it', async () => {
  const user = userEvent.setup();
  const command = { type: 'command', command: 'npm test -- --all', every: 30 } as const;
  const source: Binding = { id: '/ms', path: '/ms', label: 'Measure', state: 'asked', does: command, ran: null };
  const press: Binding = { id: 'go', path: null, label: 'go', state: 'asked', does: { type: 'command', command: 'npm publish' }, ran: null };
  const drawing = root({ id: 'l', component: 'Text', text: 'Publish' }, { id: 'b', component: 'Button', variant: 'primary', child: 'l', action: { functionCall: { '@call': 'run', args: { id: 'go' } } } });
  const { container } = show(drawing, {}, [source, { ...source, id: '/more', path: '/more' }, press]);
  const asks = screen.getAllByRole('region', { name: 'This screen wants to run a command' });
  expect(asks).toHaveLength(2);
  expect(asks[0]!.textContent).toContain('npm test -- --all');
  expect(asks[0]!.textContent).toContain('30 sec');
  expect(asks[0]!.textContent).toContain('/home/project');
  expect(asks[1]!.textContent).toContain('Publish');
  expect(container.querySelector('.made')!.contains(asks[0]!)).toBe(false);
  expect(container.querySelectorAll('.made [data-kind="main"]')).toHaveLength(0);
  await user.click(within(asks[0]!).getByRole('button', { name: 'Let it run' }));
  expect(done('surface-agree')).toMatchObject([{ bindingId: '/ms', command: 'npm test -- --all', every: 30, agreed: true }]);

  const set = (bindings: Binding[]) => act(() => void FakeSocket.last.says({ type: 'surface', surfaceId: 's', whole: false, version: 1, bindings }));
  set([{ ...source, state: 'failed', ran: { at: 1, said: 'no such script' } }, { ...press, state: 'running' }]);
  expect(screen.queryByRole('region', { name: 'This screen wants to run a command' })).toBeNull();
  expect(screen.getByText('no such script')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Running' }).getAttribute('aria-disabled')).toBe('true');
  set([{ ...source, state: 'resting' }, { ...press, state: 'failed', ran: { at: 2, said: 'npm ERR! 403' } }]);
  expect(screen.getByText('npm ERR! 403')).toBeTruthy();
  await user.click(screen.getByRole('button', { name: 'Publish' }));
  expect(done('surface-run')).toMatchObject([{ bindingId: 'go' }]);
  // What the core refuses with is told in the language of the person.
  await setLanguage('de');
  await say(done('surface-run')[0]!.id, 'This was not agreed to yet.');
  expect(screen.getByText('Das wurde noch nicht erlaubt.')).toBeTruthy();
});

test('a button that does not read as what was agreed to says what it does', () => {
  const button = (words: unknown) => root({ id: 'b', component: 'Button', child: 'w', action: { functionCall: { '@call': 'run', args: { id: 'go' } } } }).concat({ id: 'w', component: 'Text', text: words });
  const press: Binding = { id: 'go', path: null, label: 'Publish', state: 'resting', does: { type: 'command', command: './publish.sh' }, ran: null };
  show(button('Publish'), {}, [press]);
  expect(screen.queryByText('./publish.sh')).toBeNull();
  cleanup();
  show(button(at('/words')), { words: 'See the result' }, [press]);
  expect(screen.getByRole('button', { name: 'See the result' }).closest('.surface-button')!.textContent).toContain('./publish.sh');
});

test('choices, a list one ticks, a slider and tabs, by keyboard too', async () => {
  const user = userEvent.setup();
  const tell = (path: string) => ({ event: { name: path, context: { value: at(path) } } });
  show(root(
    { id: 'a', component: 'ChoicePicker', label: 'Kind', variant: 'mutuallyExclusive', options: [{ label: 'A', value: 'a' }, { label: 'B', value: 'b' }], value: at('/kind'), action: tell('/kind') },
    { id: 'b', component: 'ChoicePicker', label: 'Finished', variant: 'multipleSelection', options: [{ label: 'One', value: '1' }, { label: 'Two', value: '2' }], value: at('/done') },
    { id: 'c', component: 'Slider', label: 'Corner', min: 0, max: 10, steps: 10, value: at('/corner'), action: tell('/corner') },
    { id: 'd', component: 'Tabs', tabs: [{ title: 'Earlier', child: 't1' }, { title: 'Later', child: 't2' }] },
  ).concat({ id: 't1', component: 'Text', text: 'page one' }, { id: 't2', component: 'Text', text: 'page two' }), { done: ['2'], corner: 4 });
  await user.click(screen.getByLabelText('B'));
  expect(done('surface-tell').at(-1)).toMatchObject({ name: '/kind', values: { value: 'b' } });
  await user.click(screen.getByLabelText('One'));
  await waitFor(() => expect(done('surface-fill').at(-1)!.set).toMatchObject({ '/done': ['1', '2'] }));

  const slider = screen.getByLabelText<HTMLInputElement>('Corner');
  const tells = done('surface-tell').length;
  for (const value of [5, 6, 7]) fireEvent.change(slider, { target: { value } });
  expect(done('surface-tell')).toHaveLength(tells);
  fireEvent.pointerUp(slider);
  expect(done('surface-tell').slice(tells)).toMatchObject([{ name: '/corner', values: { value: 7 } }]);

  screen.getByRole('tab', { name: 'Earlier' }).focus();
  await user.keyboard('{ArrowRight}');
  expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'Later', selected: true }));
  expect(screen.getByRole('tabpanel', { name: 'Later' }).textContent).toBe('page two');
});

test('a table is sorted by its heads and searched without the marks over letters', async () => {
  const user = userEvent.setup();
  show([{ id: 'root', component: 'Table', label: 'Orders', filter: true, columns: [{ key: 'town', label: 'Town' }, { key: 'sum', label: 'Sum' }], rows: at('/rows') }], { rows: [{ town: 'Huế', sum: 20000 }, { town: 'Đà Nẵng', sum: 3 }, { town: 'Hà Nội' }, { town: 'Hà Giang', sum: 100 }] });
  const towns = () => screen.getAllByRole('row').slice(1).map((row) => row.firstElementChild!.textContent);
  const head = screen.getByRole('columnheader', { name: 'Sum' });
  await user.click(within(head).getByRole('button'));
  expect(towns()).toEqual(['Đà Nẵng', 'Hà Giang', 'Huế', 'Hà Nội']);
  await user.click(within(head).getByRole('button'));
  expect(towns()).toEqual(['Huế', 'Hà Giang', 'Đà Nẵng', 'Hà Nội']);
  expect(head.getAttribute('aria-sort')).toBe('descending');
  await user.click(within(head).getByRole('button'));
  await user.type(screen.getByRole('searchbox'), 'ha');
  await waitFor(() => expect(towns()).toEqual(['Hà Nội', 'Hà Giang']));
  expect(screen.getByText('2 of 4 rows')).toBeTruthy();
  // đ is a letter of its own, which taking the marks off does not turn into d.
  await user.clear(screen.getByRole('searchbox'));
  await user.type(screen.getByRole('searchbox'), 'da nang');
  await waitFor(() => expect(towns()).toEqual(['Đà Nẵng']));
  await user.type(screen.getByRole('searchbox'), 'zzz');
  expect(await screen.findByText('No row fits')).toBeTruthy();
  change({ '/rows': [] });
  expect(screen.getByText('Orders: No rows yet')).toBeTruthy();
});

test('a chart is read by the keys and as a table', async () => {
  const user = userEvent.setup();
  show([{ id: 'root', component: 'Chart', as: 'line', label: 'Orders', points: at('/days') }], { days: [{ day: '2026-12-01', web: 1200, app: 7 }, { day: '2026-12-02', web: 1300.5, app: null }] });
  const picture = screen.getByRole('slider', { name: /^Orders, 2 points, from/ });
  expect(picture.getAttribute('aria-valuetext')).toContain('web 1300.5, app –');
  picture.focus();
  await user.keyboard('{Home}');
  expect(picture.getAttribute('aria-valuetext')).toContain('web 1200, app 7');
  await user.click(screen.getByRole('button', { name: 'See the numbers' }));
  expect(screen.getAllByRole('columnheader').map((one) => one.textContent)).toEqual(['day', 'web', 'app']);
  expect(screen.getAllByRole('cell').map((one) => one.textContent)).toContain('1300.5');
});

test('a closed one says so and comes back; one that is not there says that', async () => {
  const user = userEvent.setup();
  show(root({ id: 'a', component: 'Text', text: 'Numbers' }));
  act(() => void FakeSocket.last.says({ type: 'lists', whole: false, projects: [], chats: [], goals: [], surfaces: [line({ closedAt: 5 })], gone: [] }));
  await user.click(screen.getByRole('button', { name: 'Open again' }));
  expect(done('surface-close')).toMatchObject([{ closed: false }]);
  cleanup();
  render(<SurfaceView surfaceId="nobody" in="full" />);
  expect(screen.getByText('This screen is not there any more')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Leave full screen' })).toBeTruthy();
});

test('older versions are in a menu, and one of them is brought back', async () => {
  const user = userEvent.setup();
  vi.stubGlobal('fetch', async (where: string) => new Response(JSON.stringify({ versions: where === '/api/surfaces/s/versions' ? [{ version: 1, title: 'a', madeBy: 'codex', byChat: 'c', at: 1 }, { version: 2, title: 'a', madeBy: 'claude', byChat: null, at: 2 }] : [] })));
  act(() => void FakeSocket.last.says({ type: 'lists', whole: false, projects: [], chats: [], goals: [], surfaces: [line({ version: 2 })], gone: [] }));
  show(root({ id: 'a', component: 'Text', text: 'x' }));
  await user.click(screen.getByRole('button', { name: 'Version 2' }));
  await user.click(await screen.findByRole('menuitemradio', { name: /Version 1.*Codex/ }));
  expect(done('surface-back')).toMatchObject([{ surfaceId: 's', version: 1 }]);
});

test('a line in the talk and a tab lead to it; closed ones wait in the menu', async () => {
  const user = userEvent.setup();
  act(() => void FakeSocket.last.says({ type: 'lists', whole: false, projects: [], chats: [], goals: [], surfaces: [line({ id: 't', title: 'Old table', closedAt: 3 })], gone: [] }));
  render(<><SurfaceMention surfaceId="s" /><nav><SurfaceTabs chatId="c" now="s" onShow={(surfaceId) => go({ view: 'surface', surfaceId })} onLeave={() => {}} /></nav></>);
  expect(within(screen.getByRole('navigation')).getByRole('link', { name: /Measure the speed/ }).getAttribute('aria-current')).toBe('page');
  for (const link of screen.getAllByRole('link', { name: /Measure the speed/ })) expect(link.getAttribute('href')).toBe('/surface/s');
  expect(screen.queryByRole('link', { name: /Old table/ })).toBeNull();
  await user.click(screen.getByRole('button', { name: 'The screens of this chat' }));
  await user.click(screen.getByRole('menuitem', { name: /Old table/ }));
  expect(location.pathname).toBe('/surface/t');
});

test('from its card and from its menu a screen opens in the browser, whole and within the app; under a finger neither offers it', async () => {
  const user = userEvent.setup();
  const open = vi.fn();
  vi.stubGlobal('open', open);
  const pointer = (hovers: boolean) => vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('hover: hover') && hovers, addEventListener() {}, removeEventListener() {} }));
  pointer(true);
  const view = render(<><SurfaceMention surfaceId="s" /><SurfaceView surfaceId="s" in="panel" /></>);
  await user.click(screen.getByRole('button', { name: 'Open in this computer’s browser' }));
  await user.click(screen.getByRole('button', { name: 'More' }));
  await user.click(screen.getByRole('menuitem', { name: 'Open in this computer’s browser' }));
  expect(open.mock.calls).toEqual(Array(2).fill(['/surface/s/full', '_blank', 'noopener,noreferrer']));
  view.unmount();
  pointer(false);
  const card = render(<SurfaceMention surfaceId="s" />);
  expect(screen.getByRole('link', { name: /Measure the speed.*Open$/ })).toBeTruthy();
  expect(screen.queryByRole('button')).toBeNull();
  card.unmount();
  render(<SurfaceView surfaceId="s" in="panel" />);
  await user.click(screen.getByRole('button', { name: 'More' }));
  expect(screen.getAllByRole('menuitem').map(({ textContent }) => textContent)).not.toContain('Open in this computer’s browser');
});

test('in the desktop app its window opens the browser, and one from before that cannot do it does not offer it', async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
  const [open, openInBrowser] = [vi.fn(), vi.fn(async () => {})];
  vi.stubGlobal('open', open);
  const within = async (bridge: object) => {
    vi.stubGlobal('cindertrack', bridge);
    vi.resetModules();
    return import('../mention.tsx');
  };
  const now = await within({ openInBrowser });
  await now.openInBrowser('abc123def456~s');
  expect([now.hasBrowser(), openInBrowser.mock.calls, open.mock.calls]).toEqual([true, [['/surface/abc123def456~s/full']], []]);
  expect((await within({})).hasBrowser()).toBe(false);
});

test('how a screen stands is said before who made it, so that a phone cuts the rest', () => {
  act(() => void FakeSocket.last.says({ type: 'lists', whole: false, projects: [], chats: [], goals: [], surfaces: [line({ version: 2 }), line({ id: 't', closedAt: 3 })], gone: [] }));
  render(<><SurfaceMention surfaceId="s" /><SurfaceMention surfaceId="t" /></>);
  expect(screen.getByText(/^Version 2 · Made by Claude,/)).toBeTruthy();
  expect(screen.getByText(/^Closed · Made by Claude,/)).toBeTruthy();
});

test('what "close all" could not close is said', async () => {
  const user = userEvent.setup();
  act(() => void FakeSocket.last.says({ type: 'lists', whole: false, projects: [], chats: [], goals: [], surfaces: [line({ id: 't' })], gone: [] }));
  render(<SurfaceTabs chatId="c" now={null} onShow={() => {}} onLeave={() => {}} />);
  await user.click(screen.getByRole('button', { name: 'The screens of this chat' }));
  await user.click(screen.getByRole('menuitem', { name: 'Close all' }));
  const [first, second] = done('surface-close');
  await say(first!.id);
  await say(second!.id, 'The disk is full');
  expect(lastNote()?.text).toContain('The disk is full');
});

test('one that is being written shows what is finished, and says that it is being written', () => {
  const { container } = render(<SurfaceView surfaceId="new" in="talk" />);
  const grow = (components: Part[]) => act(() => void FakeSocket.last.says({ type: 'surface', surfaceId: 'new', whole: false, version: 1, body: { kind: 'drawing', parts: { components } } }));
  // Its first piece names one that has not come yet.
  grow([{ id: 'root', component: 'Column', children: ['a', 'b'] }, { id: 'a', component: 'Text', text: 'First part' }]);
  expect(screen.getByText('First part')).toBeTruthy();
  expect(container.querySelector('.surface-missing')).toBeNull();
  expect(container.querySelector('.surface > header')!.textContent).toContain('is making this screen');
  grow([{ id: 'root', component: 'Column', children: ['a', 'b'] }, { id: 'a', component: 'Text', text: 'First part' }, { id: 'b', component: 'Text', text: 'Second part' }]);
  act(() => void FakeSocket.last.says({ type: 'lists', whole: false, projects: [], chats: [], goals: [], surfaces: [line({ id: 'new', title: 'New' })], gone: [] }));
  expect(screen.getByText('Second part')).toBeTruthy();
  expect(container.querySelector('.surface > header')!.textContent).toMatch(/^NewMade by Claude,/);
});

test('a page stays as it is over a new line, and is another one in a new version', () => {
  const page = (address: string, version: number, whole: boolean) => act(() => void FakeSocket.last.says({ type: 'surface', surfaceId: 's', whole, version, body: { kind: 'page', address, height: 300, waiting: ['Sketching'] } }));
  const { container } = render(<SurfaceView surfaceId="s" in="panel" />);
  page('about:blank#one', 1, true);
  const frame = container.querySelector('iframe')!;
  expect([frame.getAttribute('sandbox'), frame.getAttribute('allow'), frame.title]).toEqual(['allow-scripts', '', 'A page written by Claude']);
  expect(screen.getByText('Sketching')).toBeTruthy();
  page('about:blank#two', 1, true);
  expect(container.querySelector('iframe')).toBe(frame);
  expect(frame.getAttribute('src')).toBe('about:blank#one');
  act(() => void FakeSocket.last.says({ type: 'lists', whole: false, projects: [], chats: [], goals: [], surfaces: [line({ version: 2, kind: 'page' })], gone: [] }));
  page('about:blank#three', 2, false);
  expect(container.querySelector('iframe')!.getAttribute('src')).toBe('about:blank#three');
});

test('a page out of the files of a project says where it is from, one an agent just made does not', () => {
  const body = { kind: 'page', address: 'about:blank#one' } as const;
  const tell = (more: Partial<SurfaceLine>) => act(() => void FakeSocket.last.says({ type: 'lists', whole: false, projects: [], chats: [], goals: [], surfaces: [line({ kind: 'page', ...more })], gone: [] }));
  tell({});
  render(<SurfaceView surfaceId="s" in="full" />);
  act(() => void FakeSocket.last.says({ type: 'surface', surfaceId: 's', whole: true, version: 1, body }));
  expect(screen.queryByText(/from files of the project/)).toBeNull();
  tell({ chatId: null, savedAs: 'x' });
  expect(screen.getByText(/from files of the project/)).toBeTruthy();
});

test('one that is written for the first time can be looked at and nothing else; when it breaks off it is gone', () => {
  const made = line({ id: 'new', title: '', beingMadeIn: 'call' });
  const tell = (more: { surfaces?: SurfaceLine[]; gone?: string[] }) => act(() => void FakeSocket.last.says({ type: 'lists', whole: false, projects: [], chats: [], goals: [], gone: [], ...more }));
  const show = (version: number, text: string, hasRest?: boolean) => act(() => void FakeSocket.last.says({ type: 'surface', surfaceId: 'new', whole: false, version, body: { kind: 'drawing', parts: { hasRest, components: [{ id: 'root', component: 'Column', children: ['a'] }, { id: 'a', component: 'Text', text }] } } }));
  tell({ surfaces: [made] });
  const { container } = render(<><SurfaceMention surfaceId="new" /><SurfaceView surfaceId="new" in="panel" /></>);
  const rest = () => container.querySelector('.to-come');
  expect(rest()).toBeTruthy();
  show(0, 'First part', true);
  expect(screen.getByRole('link').textContent).toBe('Claude is making this screenbeing madeOpen');
  const first = screen.getByText('First part');
  expect([Boolean(first.closest('[inert]')), first.closest('[aria-busy]')!.getAttribute('aria-busy'), Boolean(rest())]).toEqual([true, 'true', true]);
  // Nothing is said of each piece: what is inert is not there for a screen reader, and the rest is hidden from it.
  expect([...container.querySelectorAll('[role="status"], [aria-live]')].filter((one) => one.textContent !== '')).toEqual([]);
  expect(screen.queryByRole('button', { name: 'More' })).toBeNull();
  tell({ surfaces: [{ ...made, title: 'Measurements' }] });
  expect(screen.getByRole('heading', { name: 'Measurements' })).toBeTruthy();

  // Kept, but what stands there is still the half: only with the whole one it may be pressed, and what stood there stays.
  tell({ surfaces: [line({ id: 'new', title: 'Measurements' })] });
  expect(first.closest('[inert]')).toBeTruthy();
  show(1, 'First part');
  expect([screen.getByText('First part') === first, first.closest('[inert]'), rest()]).toEqual([true, null, null]);

  tell({ surfaces: [line({ id: 'new', beingMadeIn: 'call' })] });
  tell({ gone: ['new'] });
  expect(container.textContent).toBe('This screen is not there any more');
});

test('the next page is loaded behind the one that is seen, and takes its place when it is there', () => {
  const show = (version: number, address: string) => act(() => void FakeSocket.last.says({ type: 'surface', surfaceId: 's', whole: false, version, body: { kind: 'page', height: 300, waiting: ['A moment'], address } }));
  const { container } = render(<SurfaceView surfaceId="s" in="full" />);
  const frames = () => [...container.querySelectorAll('iframe')].map((one) => [one.src.split('#')[1], one.hasAttribute('data-behind'), one.hasAttribute('inert')]);
  const frame = (name: string) => [...container.querySelectorAll('iframe')].find((one) => one.src.endsWith(name))!;
  // No page is loaded here, so somebody stands in for what is in the frame.
  const says = (name: string, type: string) => {
    if (!frame(name).contentWindow) Object.defineProperty(frame(name), 'contentWindow', { value: { postMessage() {} } });
    act(() => void window.dispatchEvent(Object.assign(new Event('message'), { source: frame(name).contentWindow, data: { cindertrack: 1, type } })));
  };
  show(0, '');
  expect([frames(), screen.getByText('A moment').closest('[role="status"]')]).toEqual([[], null]);
  show(0, 'about:blank#half');
  says('half', 'ready');
  expect([frames(), screen.queryByText('A moment')]).toEqual([[['half', false, true]], null]);
  show(1, 'about:blank#whole');
  says('whole', 'ready');
  says('whole', 'alive');
  expect(frames()).toEqual([['half', false, true], ['whole', true, true]]);
  act(() => void frame('whole').dispatchEvent(new Event('load')));
  says('whole', 'alive');
  expect(frames()).toEqual([['whole', false, false]]);
});
