import { act as inReact, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { closeLive, openLive } from '../../live/here.ts';
import { FakeSocket, openFake } from '../../live/tests/help.ts';
import { Keys } from '../keys.tsx';
import { coreOf } from './help.ts';

const project = { id: 'p1', name: "Ann's app", path: '/w/app', missing: false };
const key = { id: 'k1', name: 'CI', projects: ['p1'], repositories: ['acme/tool'], budget: 0.05, waitMinutes: 60, free: false, push: false, endsAt: Date.now() + 86_400_000, usedAt: null, over: false };

beforeEach(() => {
  openLive({ open: openFake });
  inReact(() => void FakeSocket.last.opens().says({ type: 'lists', whole: true, projects: [project, { ...project, id: 'p2', name: 'Other' }], chats: [], goals: [], gone: [] }));
});
afterEach(() => {
  // Before the line ends: a page would ask again.
  cleanup();
  closeLive();
  vi.unstubAllGlobals();
});
const press = async (name: string | RegExp, role = 'button') => userEvent.click(await screen.findByRole(role, { name }));

test('a key is made with its places and limits, is shown once, and stands in an example that can be pasted', async () => {
  let keys: object[] = [];
  const sent = coreOf({ '/api/keys': () => keys, 'POST /api/keys': (body: { name: string }) => (keys = [{ ...key, name: body.name }], { key: { ...key, name: body.name }, secret: 'ct_secret' }) });
  render(<Keys />);
  expect(await screen.findByText(/There is no key yet/)).toBeTruthy();
  expect(screen.queryByText('Try it'), 'nothing to try without a key').toBe(null);
  await press('New key…');
  const make = () => screen.getByRole('button', { name: 'Make the key' });
  expect(make().getAttribute('aria-disabled')).toBe('true');
  await userEvent.type(screen.getByLabelText('Name, to know who uses it'), 'CI');
  expect(make().getAttribute('aria-disabled'), 'a key that opens nothing cannot be made').toBe('true');
  await press('Add a project');
  await press('Other', 'menuitem');
  await press('Add a project');
  await press("Ann's app", 'menuitem');
  expect(screen.queryByRole('button', { name: 'Add a project' }), 'there is none left').toBe(null);
  await userEvent.click(screen.getAllByRole('button', { name: 'Leave out' })[1]!);
  await userEvent.type(screen.getByLabelText('Repositories on GitHub'), 'acme/tool, acme/other');
  await press('30 days', 'radio');
  expect(screen.getAllByRole<HTMLInputElement>('switch').map(({ checked }) => checked), 'neither pushing nor working without permission is given by itself').toEqual([false, false]);
  await press(/^Its goals may push/, 'switch');
  const before = Date.now();
  await userEvent.click(make());

  expect(await screen.findByText('ct_secret')).toBeTruthy();
  const { body } = sent[0]!;
  const { endsAt, ...rest } = body;
  expect(rest).toEqual({ name: 'CI', projects: ['p1'], repositories: ['acme/tool', 'acme/other'], budget: 0.05, waitMinutes: 60, free: false, push: true });
  expect(Math.round((endsAt - before) / 86_400_000)).toBe(30);
  const example = screen.getByText(/^curl/).textContent!;
  expect(example).toContain(`curl -sS ${location.origin}/api/v1/goals`);
  expect(example).toContain('Bearer ct_secret');
  expect(example).toContain(`-d '{"project":"Ann'\\''s app"`);

  await press('I have kept it');
  expect(document.body.textContent).not.toContain('ct_secret');
  expect(screen.getByText(/^curl/).textContent).toContain('Bearer ct_…');
});

test('the keys say what they open, how far and until when; one is taken back after a second yes', async () => {
  let keys = [key, { ...key, id: 'k2', name: 'Old', projects: ['gone'], repositories: [], budget: null, free: true, push: true, endsAt: 1000, usedAt: Date.now(), over: true }];
  const sent = coreOf({ '/api/keys': () => keys, 'DELETE /api/keys/k1': () => (keys = keys.slice(1), {}) });
  render(<Keys />);
  expect((await screen.findByText(/github\.com\/acme\/tool/)).parentElement!.textContent).toMatch(/^Ann's app, github\.com\/acme\/tool5% of the week, until .+, not used yet$/);
  expect(screen.getByText('opens nothing any more').parentElement!.textContent).toMatch(/^opens nothing any moreended .*1970.*, may push, without permissions, last used /);
  await userEvent.click(screen.getAllByRole('button', { name: 'Take back…' })[0]!);
  const dialog = await screen.findByRole('dialog', { name: 'Take back the key “CI”?' });
  expect(sent).toEqual([]);
  await userEvent.click(within(dialog).getByRole('button', { name: 'Take back' }));
  await waitFor(() => expect(screen.queryByText('CI')).toBe(null));
  expect(sent.map(({ method, where }) => `${method} ${where}`)).toEqual(['DELETE /api/keys/k1']);
});

test('what the core refuses is said where it was pressed, and what was typed stays', async () => {
  coreOf({ '/api/keys': [], 'POST /api/keys': Response.json({ error: { code: 'bad-address', text: '"x/y/z" is no repository' } }, { status: 400 }) });
  render(<Keys />);
  await press('New key…');
  await userEvent.type(screen.getByLabelText('Name, to know who uses it'), 'CI');
  await userEvent.type(screen.getByLabelText('Repositories on GitHub'), 'x/y/z{Enter}');
  expect((await screen.findByRole('alert')).textContent).toContain('"x/y/z" is no repository');
  expect((screen.getByLabelText('Repositories on GitHub') as HTMLInputElement).value).toBe('x/y/z');
});

test('keys that cannot be loaded are not told as none', async () => {
  coreOf({});
  render(<Keys />);
  expect((await screen.findByRole('alert')).textContent).toContain('The keys could not be loaded');
  expect(screen.queryByText(/There is no key yet/)).toBe(null);
});

test('the guide stands on the page itself, and is read only when somebody opens it', async () => {
  const guide = vi.fn(() => ({ text: '# The API\n\n## With curl\n\nBegin a goal.' }));
  coreOf({ '/api/keys': () => [], '/api/keys/guide': guide });
  render(<Keys />);
  await screen.findByText(/There is no key yet/);
  expect(guide).not.toHaveBeenCalled();
  await press(/^The guide/);
  expect(await screen.findByRole('heading', { name: 'With curl' })).toBeTruthy();
  expect(screen.queryByRole('heading', { name: 'The API' }), 'the page has its name already').toBe(null);
});
