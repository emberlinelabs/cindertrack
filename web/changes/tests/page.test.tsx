import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, test, vi } from 'vitest';
import { draftOf } from '../../chat/draft.ts';
import { goalLine } from '../../goals/tests/help.ts';
import { world } from '../../goals/tests/world.tsx';
import { keep } from '../../frame/kept.ts';
import { lastNote, takeBack } from '../../list/way-back.ts';
import { HistoryPage } from '../history.tsx';
import { Changes } from '../page.tsx';
import { setRemarks } from '../remarks.ts';

const page = world();
const file = (path: string, more = {}) => ({ path, from: null, how: 'edit', type: 'file', runs: null, added: 1, removed: 0, binary: false, conflict: false, staged: false, onlySpace: false, hit: false, mark: `m ${path}`, open: true, ...more });
const here = { state: 'here', head: 'h', branch: 'main', base: { branch: null, from: 'h' }, busy: null, files: [file('src/login.ts'), file('src/secret.env'), file('notes/spaces.md', { onlySpace: true })], total: 3, lines: { added: 3, removed: 0 }, rest: [], top: '/p', within: '', remote: null, defaultBase: null, behindBase: null, atWork: null };

/** The page over these three files, with the commit box open, and what was committed. */
async function open() {
  localStorage.clear();
  const committed: string[][] = [];
  page.core([]);
  const others = fetch;
  vi.stubGlobal('fetch', async (where: string, how?: RequestInit) => {
    if (where.includes('/git/commit')) return committed.push(JSON.parse(String(how!.body)).files), Response.json({ commit: 'c1' });
    if (where.includes('/git/changes')) return Response.json(here);
    if (where.includes('/git/diff')) return Response.json({ files: [], end: null });
    if (where.includes('/git/aside')) return Response.json({ aside: [] });
    return others(where, how);
  });
  render(<Changes chatId="c" />);
  page.shows([]);
  await userEvent.click(await screen.findByRole('button', { name: 'Commit…' }));
  const pick = async (item: RegExp, role = 'menuitem') => {
    await userEvent.click(screen.getByRole('button', { name: /which changes/i }));
    await userEvent.click(screen.getByRole(role, { name: item }));
  };
  // It is drawn anew when the changes are asked for in another way.
  const box = (label: RegExp) => screen.findByText(label, { selector: '.commit-box *' });
  const listed = () => within(screen.getByRole('list', { name: /file/i })).getAllByRole('checkbox');
  return { committed, pick, box, listed };
}

test('only what the search leaves on the screen is committed, and the box says what it hides', async () => {
  const { committed, pick, box, listed } = await open();
  await box(/^Commit 3 file/);
  await pick(/^Find/);
  await userEvent.type(screen.getByPlaceholderText(/find/i), 'login');
  await box(/^Commit 1 file/);
  expect(listed()).toHaveLength(1);
  await box(/^2 files are hidden by the search/);
  await userEvent.type(screen.getByRole('textbox', { name: /commit/i }), 'Mend the login');
  await userEvent.click(await box(/^Commit 1 file/));
  await waitFor(() => expect(committed).toEqual([['src/login.ts']]));
});

test('a goal that has landed gives way to the whole chat: its own differences cannot be asked for any more', async () => {
  const { pick, box } = await open();
  await box(/^Commit 3 file/);
  page.tells([goalLine('g1', { title: 'Mend it', state: 'ready' })]);
  await pick(/^Mend it/, 'menuitemradio');
  expect(screen.getByRole('button', { name: /Mend it.*which changes/i })).toBeTruthy();
  page.tells([goalLine('g1', { title: 'Mend it', state: 'done' })]);
  await userEvent.click(screen.getByRole('button', { name: /this whole chat.*which changes/i }));
  expect(screen.queryByRole('menuitemradio', { name: /^Mend it/ })).toBeNull();
  // What was chosen for the commit is chosen still.
  await box(/^Commit 3 file/);
});

test('lines that cannot be told from those of others are asked about before they are discarded, and what the chat did is not denied', async () => {
  localStorage.clear();
  const sent: unknown[] = [];
  let files = [file('src/login.ts')];
  page.core([]);
  const others = fetch;
  vi.stubGlobal('fetch', async (where: string, how?: RequestInit) => {
    if (where.includes('/git/discard')) {
      const body = JSON.parse(String(how!.body));
      sent.push([body.chat, body.evenMixed]);
      if (body.evenMixed.length === 0) return Response.json({ state: 'mixed', files: ['src/login.ts', ...['b', 'c', 'd', 'e', 'f', 'g'].map((name) => `src/${name}.ts`)] });
      files = [];
      return Response.json({ state: 'done', step: null, lost: [] });
    }
    if (where.includes('/git/changes')) return Response.json({ ...here, files, edited: true });
    if (where.includes('/git/diff')) return Response.json({ files: [], end: null });
    if (where.includes('/git/aside')) return Response.json({ aside: [] });
    return others(where, how);
  });
  render(<Changes chatId="c" />);
  page.shows([]);
  await userEvent.click(await screen.findByRole('button', { name: 'Commit…' }));
  await userEvent.click(await screen.findByRole('button', { name: /^Discard the changes of 1 file/ }));
  // Five by name, and how many more would be lost.
  expect(await screen.findByText(/src\/login\.ts.*src\/e\.ts and 2 more files.*nobody can tell/)).toBeTruthy();
  expect(sent).toEqual([['c', []]]);
  await userEvent.click(screen.getByRole('button', { name: 'Discard them' }));
  await waitFor(() => expect(sent).toEqual([['c', []], ['c', expect.arrayContaining(['src/login.ts', 'src/g.ts'])]]));
  expect(await screen.findByText('Nothing this chat edited is different any more')).toBeTruthy();
});

test('⌘⏎ commits also after a file was ticked, and not from the message box', async () => {
  const { committed, box, listed } = await open();
  await box(/^Commit 3 file/);
  await userEvent.type(screen.getByRole('textbox', { name: /commit/i }), 'Mend the login');
  await userEvent.click(listed()[1]!);
  const field = document.body.appendChild(document.createElement('textarea'));
  field.focus();
  await userEvent.keyboard('{Control>}{Enter}{/Control}');
  expect(committed).toEqual([]);
  field.remove();
  await userEvent.keyboard('{Control>}{Enter}{/Control}');
  await waitFor(() => expect(committed).toEqual([['src/login.ts', 'notes/spaces.md']]));
});

test('one remark whose file is not in the list any more can still be sent or dropped', async () => {
  localStorage.clear();
  page.core([]);
  const others = fetch;
  vi.stubGlobal('fetch', async (where: string, how?: RequestInit) => {
    if (where.includes('/git/changes')) return Response.json({ ...here, top: '/remarks' });
    if (where.includes('/git/diff')) return Response.json({ files: [], end: null });
    if (where.includes('/git/aside')) return Response.json({ aside: [] });
    return others(where, how);
  });
  const note = { id: '1', path: 'src/login.ts', side: 'new', first: 3, last: 3, text: 'Why?', code: 'let a;' } as const;
  setRemarks('/remarks chat', () => [note]);
  render(<Changes chatId="c" />);
  page.shows([]);
  await screen.findByRole('button', { name: 'Commit…' });
  expect(screen.queryByRole('button', { name: 'Drop all' })).toBeNull();
  act(() => setRemarks('/remarks chat', () => [{ ...note, path: 'src/gone.ts' }]));
  await userEvent.click(screen.getByRole('button', { name: 'Add all to the message' }));
  expect(draftOf('c').text).toContain('src/gone.ts:3\n> let a;\nWhy?');
  expect(screen.queryByRole('button', { name: 'Drop all' })).toBeNull();
});

test('files hidden for their white space stay out, and are chosen again when they are back', async () => {
  const { pick, box, listed } = await open();
  await pick(/white space/, 'menuitemradio');
  await box(/^Commit 2 file/);
  await box(/^1 file is hidden/);
  await pick(/white space/, 'menuitemradio');
  await box(/^Commit 3 file/);
  expect(listed().map((one) => (one as HTMLInputElement).checked)).toEqual([true, true, true]);
});

test('one box chooses all files or none, says when only some are chosen, and leaves alone what the search hides', async () => {
  const { committed, pick, box, listed } = await open();
  await box(/^Commit 3 file/);
  const all = () => screen.getByRole<HTMLInputElement>('checkbox', { name: 'Choose all' });
  const stands = () => [all().checked, all().indeterminate];
  expect(stands()).toEqual([true, false]);
  await userEvent.click(listed()[1]!);
  await box(/^Commit 2 file/);
  expect(stands()).toEqual([false, true]);
  await userEvent.click(all());
  await box(/^Commit 3 file/);
  expect(stands()).toEqual([true, false]);
  await userEvent.click(all());
  await box(/^Commit 0 file/);
  expect(stands()).toEqual([false, false]);
  await pick(/^Find/);
  await userEvent.type(screen.getByPlaceholderText(/find/i), 'src');
  await waitFor(() => expect(listed()).toHaveLength(2));
  await userEvent.click(all());
  await box(/^Commit 2 file/);
  expect(stands()).toEqual([true, false]);
  await userEvent.type(screen.getByRole('textbox', { name: /commit/i }), 'Mend the login');
  await userEvent.click(await box(/^Commit 2 file/));
  await waitFor(() => expect(committed).toEqual([['src/login.ts', 'src/secret.env']]));
});

test('a file that came later is not chosen by the box for all, cannot be where it is in conflict, and only what is chosen is discarded', async () => {
  localStorage.clear();
  const gone: string[][] = [];
  let files = [file('src/a.ts'), file('src/b.ts'), file('src/c.ts', { conflict: true })];
  page.core([]);
  const others = fetch;
  vi.stubGlobal('fetch', async (where: string, how?: RequestInit) => {
    if (where.includes('/git/discard')) return gone.push(JSON.parse(String(how!.body)).files.map((one: { path: string }) => one.path)), Response.json({ state: 'done', step: null, lost: [] });
    if (where.includes('/git/changes')) return Response.json({ ...here, top: '/late', files, total: files.length });
    if (where.includes('/git/diff')) return Response.json({ files: [], end: null });
    if (where.includes('/git/aside')) return Response.json({ aside: [] });
    return others(where, how);
  });
  render(<Changes chatId="c" />);
  page.shows([]);
  await userEvent.click(await screen.findByRole('button', { name: 'Commit…' }));
  const all = () => screen.getByRole<HTMLInputElement>('checkbox', { name: 'Choose all' });
  const of = (path: string) => screen.getByRole<HTMLInputElement>('checkbox', { name: `Choose ${path}` });
  // One in conflict is none of those that may be chosen.
  expect([all().checked, all().indeterminate, of('src/c.ts').disabled]).toEqual([true, false, true]);
  files = [...files, file('src/late.ts')];
  act(() => { document.dispatchEvent(new Event('visibilitychange')); });
  await waitFor(() => expect(of('src/late.ts').checked).toBe(false));
  expect([all().checked, all().indeterminate]).toEqual([false, true]);
  await userEvent.click(await screen.findByRole('button', { name: /^Discard the changes of 2 files/ }));
  await waitFor(() => expect(gone).toEqual([['src/a.ts', 'src/b.ts']]));
});

test('files that come back by an Undo are chosen again, however soon the box is opened', async () => {
  localStorage.clear();
  const committed: string[][] = [];
  let files = here.files;
  let isBack = Promise.resolve();
  page.core([]);
  const others = fetch;
  vi.stubGlobal('fetch', async (where: string, how?: RequestInit) => {
    if (where.includes('/git/commit/take-back')) return (files = here.files), Response.json({});
    if (where.includes('/git/commit')) return committed.push(JSON.parse(String(how!.body)).files), (files = here.files.slice(2)), Response.json({ commit: 'c1' });
    if (where.includes('/git/changes')) return await isBack, Response.json({ ...here, files, total: files.length });
    if (where.includes('/git/diff')) return Response.json({ files: [], end: null });
    if (where.includes('/git/aside')) return Response.json({ aside: [] });
    return others(where, how);
  });
  render(<Changes chatId="c" />);
  page.shows([]);
  const press = async (name: string | RegExp) => userEvent.click(await screen.findByRole('button', { name }));
  await press('Commit…');
  await userEvent.click(within(screen.getByRole('list', { name: /file/i })).getAllByRole('checkbox')[2]!);
  await userEvent.type(screen.getByRole('textbox', { name: /commit/i }), 'Mend the login');
  await press(/^Commit 2 file/);
  await waitFor(() => expect(screen.queryByText('secret.env')).toBeNull());

  const answer = Promise.withResolvers<void>();
  isBack = answer.promise;
  const undone = takeBack(lastNote()!, String);
  await press('Commit…');
  await screen.findByRole('button', { name: /^Commit 1 file/ });
  answer.resolve();
  await undone;
  await screen.findByText('secret.env');
  await press(/^Commit \d file/);
  await waitFor(() => expect(committed).toEqual([['src/login.ts', 'src/secret.env'], here.files.map((one) => one.path)]));
});

test('a pull that open changes stop leads on: these files are committed first, or put aside', async () => {
  localStorage.clear();
  const sent: [string, unknown][] = [];
  const remote = { state: 'published', remote: 'origin', branch: 'main', ahead: 0, behind: 1, theirs: 't', fetchedAt: 1 };
  page.core([]);
  const others = fetch;
  vi.stubGlobal('fetch', async (where: string, how?: RequestInit) => {
    const body = how?.body ? JSON.parse(String(how.body)) : null;
    if (where.includes('/git/commit')) return sent.push(['commit', body.files]), Response.json({ commit: 'c1' });
    if (where.includes('/git/pull')) {
      sent.push(['pull', body]);
      const isFree = body.aside || sent.some(([what]) => what === 'commit');
      return isFree ? Response.json({ state: 'done' }) : Response.json({ error: { code: 'stuck', text: 'x', stuck: { kind: 'dirty', why: 'open', files: ['src/login.ts'], folder: '/p' } } }, { status: 409 });
    }
    if (where.includes('/git/changes')) return Response.json({ ...here, remote });
    if (where.includes('/git/diff')) return Response.json({ files: [], end: null });
    if (where.includes('/git/aside')) return Response.json({ aside: [] });
    if (where.includes('/git/request')) return Response.json({ request: null });
    return others(where, how);
  });
  render(<Changes chatId="c" />);
  page.shows([]);
  const press = async (name: string | RegExp) => userEvent.click(await screen.findByRole('button', { name }));
  await press('Pull');
  expect((await screen.findByRole('alert')).textContent).toContain('src/login.ts');
  await press('Put aside and pull');
  await waitFor(() => expect(sent).toEqual([['pull', { aside: false }], ['pull', { aside: true }]]));
  sent.length = 0;
  await press('Pull');
  await press('Commit and pull…');
  await userEvent.type(await screen.findByRole('textbox', { name: /commit/i }), 'Mend the login');
  await press(/^Commit 1 file/);
  await waitFor(() => expect(sent).toEqual([['pull', { aside: false }], ['commit', ['src/login.ts']], ['pull', { aside: false }]]));
});

test('a branch behind the one it was cut from says so, explains what happens, and leads past open changes', async () => {
  localStorage.clear();
  const sent: unknown[] = [];
  let behindBase = 2;
  page.core([]);
  const others = fetch;
  vi.stubGlobal('fetch', async (where: string, how?: RequestInit) => {
    if (where.includes('/git/bring-in')) {
      const body = JSON.parse(String(how!.body));
      sent.push(body);
      if (!body.aside) return Response.json({ error: { code: 'stuck', text: 'x', stuck: { kind: 'dirty', why: 'open', files: ['src/login.ts'], folder: '/p' } } }, { status: 409 });
      behindBase = 0;
      return Response.json({ state: 'done' });
    }
    if (where.includes('/git/changes')) return Response.json({ ...here, branch: 'goal/mend', defaultBase: 'refs/heads/main', behindBase });
    if (where.includes('/git/diff')) return Response.json({ files: [], end: null });
    if (where.includes('/git/aside')) return Response.json({ aside: [] });
    if (where.includes('/git/request')) return Response.json({ request: null });
    return others(where, how);
  });
  render(<Changes chatId="c" />);
  page.shows([]);
  const press = async (name: string | RegExp) => userEvent.click(await screen.findByRole('button', { name }));
  expect(await screen.findByText('2 commits behind main')).toBeTruthy();
  await press('Bring up to date…');
  expect(sent).toEqual([]);
  expect(screen.getByText(/^Merges 2 commits of main into goal\/mend\. .*both changed/)).toBeTruthy();
  await press('Merge main');
  expect((await screen.findByRole('alert')).textContent).toContain('src/login.ts');
  await press('Put aside, then merge');
  await waitFor(() => expect(sent).toEqual([{ ref: 'refs/heads/main', aside: false }, { ref: 'refs/heads/main', aside: true }]));
  await waitFor(() => expect(screen.queryByText(/2 commits behind/)).toBeNull());
});

test('a commit of another branch can be taken over from the history, one that is here already cannot', async () => {
  localStorage.clear();
  const sent: unknown[] = [];
  const commit = { id: 'c0ffee', parents: [], subject: 'Mend the door', author: 'Ann', at: 1, refs: [], own: false };
  page.core([]);
  const others = fetch;
  vi.stubGlobal('fetch', async (where: string, how?: RequestInit) => {
    if (where.includes('/git/pick')) return sent.push(JSON.parse(String(how!.body))), Response.json({ state: 'done' });
    if (where.includes('/git/history/')) return Response.json({ message: 'Mend the door', files: [] });
    if (where.includes('/git/history')) return Response.json({ tip: 'c0ffee', commits: [commit], more: false });
    if (where.includes('/git/changes')) return Response.json(here);
    return others(where, how);
  });
  const wayOf = (what: string) => `/api/projects/p/git/${what}`;
  const shown = (branch?: string) => <HistoryPage key={branch} of={{ projectId: 'p', chatId: 'c' } as never} wayOf={wayOf} onView={() => {}} branch={branch} />;
  const { rerender } = render(shown());
  await userEvent.click(await screen.findByRole('button', { name: /Mend the door/ }));
  expect(screen.queryByRole('button', { name: 'More' })).toBeNull();
  rerender(shown('refs/heads/other'));
  await userEvent.click(await screen.findByRole('button', { name: /Mend the door/ }));
  await userEvent.click(await screen.findByRole('button', { name: 'More' }));
  await userEvent.click(await screen.findByRole('menuitem', { name: 'Take over into main' }));
  await waitFor(() => expect(sent).toEqual([{ commit: 'c0ffee' }]));
});

test('before a chat is there the history is asked for without it, for the core does not know it yet', async () => {
  localStorage.clear();
  page.core([]);
  const asked: (string | undefined)[] = [];
  vi.stubGlobal('fetch', async (where: string) => (where.includes('/git/changes') ? Response.json(here) : Response.json({ tip: null, commits: [], more: false })));
  const wayOf = (what: string, query: Record<string, unknown> = {}) => (what === 'history' && asked.push(query.chat as string | undefined), `/api/projects/p/git/${what}`);
  render(<HistoryPage of={{ projectId: 'p', chatId: 'new:p' } as never} wayOf={wayOf} onView={() => {}} branch={undefined} />);
  await waitFor(() => expect(asked.length).toBeGreaterThan(0));
  expect(new Set(asked)).toEqual(new Set([undefined]));
});

test('a merge that stopped names its files and can be handed to the agent, also where the chat changed none of them', async () => {
  localStorage.clear();
  page.core([]);
  const others = fetch;
  const sent: unknown[] = [];
  const half = { ...here, busy: 'merge' };
  keep('changes scope c', { is: 'chat' });
  vi.stubGlobal('fetch', async (where: string, how?: RequestInit) => {
    if (where.includes('/git/go-on')) return sent.push(JSON.parse(String(how!.body))), Response.json({ state: 'done' });
    if (where.includes('/git/changes')) return Response.json(where.includes('chat=') ? { ...half, files: [], others: 1 } : { ...half, files: [file('src/cart.ts', { conflict: true })] });
    if (where.includes('/git/aside')) return Response.json({ aside: [] });
    return others(where, how);
  });
  render(<Changes chatId="c" />);
  page.shows([]);
  expect((await screen.findByText(/src\/cart\.ts/)).textContent).toMatch(/conflict/i);
  expect(screen.getByRole('button', { name: "Have the chat's agent fix it" })).toBeTruthy();
  await userEvent.click(screen.getByRole('button', { name: 'Go on' }));
  await waitFor(() => expect(sent).toEqual([{ solved: ['src/cart.ts'] }]));
});
