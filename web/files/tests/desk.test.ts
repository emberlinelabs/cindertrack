import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { createDesk, deskOf, type FilesDesk } from '../desk.ts';
import { keepPanel, panelOf, takePanelAlong } from '../../frame/open-tabs.ts';

/** A disk behind `fetch`, which answers as the core does. */
let disk: Map<string, string>;
let bin: Map<string, [string, string]>;
let desk: FilesDesk;
const hashOf = (text: string) => `#${text}`;
const refuse = (status: number, code: string, more = {}) => Response.json({ error: { code, text: code, ...more } }, { status });
const version = (text: string) => ({ time: 1, size: text.length, hash: hashOf(text) });

async function core(way: string, init?: RequestInit): Promise<Response> {
  const url = new URL(way, 'http://core');
  const what = url.pathname.split('/files/')[1];
  const body = init?.body ? JSON.parse(String(init.body)) : {};
  const path = body.path ?? url.searchParams.get('path');
  switch (what) {
    case 'folder': {
      const names = new Map<string, 'file' | 'folder'>();
      for (const file of disk.keys()) {
        if (path !== '' && !file.startsWith(`${path}/`)) continue;
        const [name, ...more] = file.slice(path === '' ? 0 : path.length + 1).split('/');
        names.set(name!, more.length > 0 ? 'folder' : 'file');
      }
      const entries = [...names].sort().map(([name, kind]) => ({ name, path: name, kind, ignored: false, link: null }));
      return Response.json({ path, count: entries.length, entries });
    }
    case 'open': {
      const text = disk.get(path);
      if (text === undefined) return refuse(404, 'gone');
      return Response.json({ path, outside: false, size: text.length, changedAt: 1, kind: 'text', text, encoding: 'utf-8', mayWrite: true, version: version(text), part: null });
    }
    case 'save': {
      const now = disk.get(path);
      if ((now === undefined ? null : hashOf(now)) !== body.hash) return refuse(409, 'changed', { version: version(now ?? '') });
      disk.set(path, body.text);
      return Response.json({ version: version(body.text) });
    }
    case 'move':
      disk.set(body.to, disk.get(body.from)!);
      disk.delete(body.from);
      return Response.json({ path: body.to });
    case 'delete':
      bin.set('1', [path, disk.get(path)!]);
      disk.delete(path);
      return Response.json({ where: 'ours', id: '1' });
    case 'restore':
      disk.set(...bin.get(body.id)!);
      return Response.json({ path: bin.get(body.id)![0] });
  }
  return refuse(404, 'not-found');
}

beforeEach(() => {
  localStorage.clear();
  disk = new Map([['a.ts', 'one\n'], ['src/b.ts', 'two\n'], ['src/deep/c.ts', 'three\n']]);
  bin = new Map();
  vi.stubGlobal('fetch', vi.fn(core));
  desk = createDesk({ projectId: 'p' }, { look: () => [] });
  desk.subscribe(() => {});
});
afterEach(() => vi.unstubAllGlobals());

const tab = (path: string) => desk.now().tabs.find((one) => one.path === path);
const opened = (path: string) => vi.waitFor(() => expect(tab(path)?.opened).toBeTruthy());
const type = (path: string, insert: string) => desk.editorOf(path)!.view.dispatch({ changes: { from: 0, insert } });

test('a look gives way to the next one, a file that is kept or edited stays; its way in the folders is open', async () => {
  desk.openFile('src/deep/c.ts');
  await opened('src/deep/c.ts');
  expect([...desk.now().tree.open]).toEqual(['src', 'src/deep']);
  await vi.waitFor(() => expect(desk.now().tree.folders.get('src/deep')?.entries?.map(({ path }) => path)).toEqual(['src/deep/c.ts']));
  desk.openFile('src/b.ts');
  await opened('src/b.ts');
  expect(desk.now().tabs.map(({ path }) => path)).toEqual(['src/b.ts']);
  type('src/b.ts', 'x');
  desk.openFile('a.ts');
  await opened('a.ts');
  expect(desk.now()).toMatchObject({ shown: 'a.ts', tabs: [{ path: 'src/b.ts', isLook: false }, { path: 'a.ts', isLook: true }] });
  // Left, and so saved at once.
  await vi.waitFor(() => expect(disk.get('src/b.ts')).toBe('xtwo\n'));
});

test('a file nobody edits here follows the disk; with unsaved words nothing is written over, until the person says which', async () => {
  desk.openFile('a.ts');
  await opened('a.ts');
  disk.set('a.ts', 'by the agent\n');
  desk.changed(['a.ts']);
  await vi.waitFor(() => expect(desk.editorOf('a.ts')!.text()).toBe('by the agent\n'));
  expect(tab('a.ts')).toMatchObject({ save: { is: 'saved' }, changedAt: expect.any(Number) });

  type('a.ts', 'mine ');
  disk.set('a.ts', 'by the agent again\n');
  desk.changed(['a.ts']);
  expect(await desk.save('a.ts')).toBe(false);
  expect(tab('a.ts')!.save).toEqual({ is: 'changed' });
  expect([desk.editorOf('a.ts')!.text(), disk.get('a.ts')]).toEqual(['mine by the agent\n', 'by the agent again\n']);
  expect(await desk.close('a.ts')).toBe(false);
  expect(desk.isSafe()).toBe(false);
  await desk.keepMine('a.ts');
  expect(disk.get('a.ts')).toBe('mine by the agent\n');

  type('a.ts', 'more ');
  disk.set('a.ts', 'theirs\n');
  await desk.save('a.ts');
  await desk.takeTheirs('a.ts');
  expect([desk.editorOf('a.ts')!.text(), tab('a.ts')!.save, desk.isSafe()]).toEqual(['theirs\n', { is: 'saved' }, true]);
});

test('a file that is gone keeps its text here and can be written again', async () => {
  desk.openFile('a.ts');
  await opened('a.ts');
  disk.delete('a.ts');
  desk.changed(['a.ts', '']);
  await vi.waitFor(() => expect(tab('a.ts')!.isGone).toBe(true));
  await vi.waitFor(() => expect(desk.now().tree.folders.get('')?.entries?.map(({ name }) => name)).toEqual(['src']));
  await desk.keepMine('a.ts');
  expect([disk.get('a.ts'), tab('a.ts')!.isGone]).toEqual(['one\n', false]);

  disk.delete('a.ts');
  desk.changed(['a.ts']);
  await vi.waitFor(() => expect(tab('a.ts')!.isGone).toBe(true));
  disk.set('a.ts', 'by the agent\n');
  expect(await desk.keepMine('a.ts')).toBe(false);
  expect([disk.get('a.ts'), tab('a.ts')]).toMatchObject(['by the agent\n', { isGone: false, save: { is: 'changed' } }]);
});

test('unsaved words go along when a file is moved; one that was deleted comes back', async () => {
  desk.openFile('a.ts', { keep: true });
  await opened('a.ts');
  type('a.ts', 'new ');
  await desk.move('a.ts', 'src/z.ts');
  await opened('src/z.ts');
  expect([disk.get('src/z.ts'), disk.has('a.ts'), desk.now().shown]).toEqual(['new one\n', false, 'src/z.ts']);
  const back = await desk.remove('src/z.ts');
  expect([disk.has('src/z.ts'), desk.now().tabs]).toEqual([false, []]);
  await back!();
  expect(disk.get('src/z.ts')).toBe('new one\n');
});

test('what was typed goes into the bin with its file, and one that cannot be saved is not deleted', async () => {
  desk.openFile('src/b.ts', { keep: true });
  await opened('src/b.ts');
  type('src/b.ts', 'new ');
  const back = await desk.remove('src/b.ts');
  await back!();
  expect(disk.get('src/b.ts')).toBe('new two\n');

  desk.openFile('src/b.ts', { keep: true });
  await opened('src/b.ts');
  desk.openFile('a.ts', { keep: true });
  await opened('a.ts');
  type('src/b.ts', 'mine ');
  disk.set('src/b.ts', 'by the agent\n');
  await expect(desk.remove('src/b.ts')).rejects.toThrow(/^b\.ts: .+ .+/);
  expect([disk.get('src/b.ts'), desk.editorOf('src/b.ts')!.text(), desk.now().shown, tab('src/b.ts')!.save.is]).toEqual(['by the agent\n', 'mine new two\n', 'src/b.ts', 'changed']);
});

test('"keep mine" writes over the version that was looked at, and over no newer one', async () => {
  desk.openFile('a.ts', { keep: true });
  await opened('a.ts');
  type('a.ts', 'mine ');
  disk.set('a.ts', 'second\n');
  await desk.save('a.ts');
  expect(await desk.theirs('a.ts')).toBe('second\n');
  disk.set('a.ts', 'third\n');
  expect(await desk.keepMine('a.ts')).toBe(false);
  expect([disk.get('a.ts'), tab('a.ts')!.save.is, desk.editorOf('a.ts')!.text()]).toEqual(['third\n', 'changed', 'mine one\n']);
  expect(await desk.theirs('a.ts')).toBe('third\n');
  expect(await desk.keepMine('a.ts')).toBe(true);
  expect(disk.get('a.ts')).toBe('mine one\n');
});

test('"keep mine" without a look at theirs writes over the version that was reported, and says so again when it is another by now', async () => {
  desk.openFile('a.ts', { keep: true });
  await opened('a.ts');
  type('a.ts', 'mine ');
  disk.set('a.ts', 'second\n');
  await desk.save('a.ts');
  disk.set('a.ts', 'third\n');
  expect(await desk.keepMine('a.ts')).toBe(false);
  expect([disk.get('a.ts'), tab('a.ts')!.save.is]).toEqual(['third\n', 'changed']);
  // That was a report as well: of the third one.
  expect(await desk.keepMine('a.ts')).toBe(true);
  expect(disk.get('a.ts')).toBe('mine one\n');
});

test('an answer that comes late never lands in what was opened since', async () => {
  let let1Go = () => {};
  const held = new Promise<void>((resolve) => (let1Go = resolve));
  let count = 0;
  vi.stubGlobal('fetch', async (way: string, init?: RequestInit) => {
    const answer = await core(way, init);
    if (way.includes('/open') && ++count === 1) await held;
    return answer;
  });
  desk.openFile('a.ts');
  disk.set('a.ts', 'newer\n');
  desk.again('a.ts');
  await opened('a.ts');
  let1Go();
  await vi.waitFor(() => expect(desk.editorOf('a.ts')!.text()).toBe('newer\n'));
  await new Promise((resolve) => setImmediate(resolve));
  expect(desk.editorOf('a.ts')!.text()).toBe('newer\n');
});

test('the files of a folder are asked for as the chat that shows them, also when the one before is deleted', async () => {
  const gone = new Set<string | null>();
  vi.stubGlobal('fetch', async (way: string, init?: RequestInit) => (gone.has(new URL(way, 'http://core').searchParams.get('chat')) ? refuse(404, 'not-found') : core(way, init)));
  const of = (chatId: string) => (desk = deskOf({ projectId: 'p', chatId }, '/p', { look: () => [], isGone: (one) => gone.has(one) }));
  const leave = of('one').subscribe(() => {});
  desk.openFile('a.ts', { keep: true });
  await opened('a.ts');
  gone.add('one');
  type('a.ts', 'mine ');
  expect(await desk.save('a.ts')).toBe(false);
  desk.openFile('src/b.ts', { keep: true });
  await vi.waitFor(() => expect([tab('src/b.ts')!.error, desk.now().tree.folders.get('src')?.error]).toEqual(['not-found', 'not-found']));
  leave();

  // What had failed is tried again by itself.
  of('two').subscribe(() => {});
  await opened('src/b.ts');
  await vi.waitFor(() => expect([disk.get('a.ts'), desk.isSafe(), desk.now().tree.folders.get('src')?.error]).toEqual(['mine one\n', true, null]));
});

test('each chat has its own open files, also in one folder', async () => {
  const of = (chatId: string) => deskOf({ projectId: 'each', chatId }, '/p', { look: () => [] });
  of('one').openFile('a.ts', { keep: true });
  of('two').openFile('src/b.ts', { keep: true });
  expect([of('one').now().shown, of('two').now().shown]).toEqual(['a.ts', 'src/b.ts']);
  expect(of('one').now().tabs.map(({ path }) => path)).toEqual(['a.ts']);
});

test('a chat that was begun beside open files goes on with them, and with the page of the panel', () => {
  const of = (chatId: string) => deskOf({ projectId: 'begun', chatId }, '/p', { look: () => [] });
  history.replaceState(null, '', '/new?in=begun&tool=files');
  of('new:begun').openFile('a.ts', { keep: true });
  keepPanel('new:begun', { open: true, tab: 'files' });
  takePanelAlong('real');
  expect([of('real').now().shown, panelOf('real')]).toEqual(['a.ts', { open: true, tab: 'files' }]);
  // The next new chat begins with nothing open.
  expect(of('new:begun').now().shown).toBe(null);
  // What is opened beside that one is not for a chat that was begun before it and shows files only now.
  takePanelAlong('late');
  of('new:begun').openFile('src/b.ts', { keep: true });
  expect([of('late').now().shown, of('new:begun').now().shown]).toEqual([null, 'src/b.ts']);
  // One that was begun without a panel takes none along.
  history.replaceState(null, '', '/new?in=begun');
  takePanelAlong('other');
  expect(panelOf('other')).toBeUndefined();
});

test('files that nobody looked at for a while are read again when somebody does', async () => {
  const of = deskOf({ projectId: 'again', chatId: 'c' }, '/p', { look: () => [] });
  const leave = of.subscribe(() => {});
  of.openFile('a.ts', { keep: true });
  await vi.waitFor(() => expect(of.editorOf('a.ts')?.text()).toBe('one\n'));
  leave();
  disk.set('a.ts', 'newer\n');
  of.subscribe(() => {});
  await vi.waitFor(() => expect(of.editorOf('a.ts')!.text()).toBe('newer\n'));
});

test('unsaved words of a deleted chat are saved where another one has files of its own open', async () => {
  localStorage.setItem('cindertrack.saves-by-itself', 'false');
  const gone = new Set<string>();
  const of = (chatId: string) => (desk = deskOf({ projectId: 'orphan', chatId }, '/p', { look: () => [], isGone: (one) => gone.has(one) }));
  of('two').subscribe(() => {});
  of('one').openFile('a.ts', { keep: true });
  await opened('a.ts');
  type('a.ts', 'mine ');
  gone.add('one');
  of('two');
  await vi.waitFor(() => expect(disk.get('a.ts')).toBe('mine one\n'));
});

test('of many folders the first ones are let go, but none with unsaved words', async () => {
  localStorage.setItem('cindertrack.saves-by-itself', 'false');
  const of = (folder: string) => deskOf({ projectId: 'many' }, folder, { look: () => [] });
  const [safe, unsaved] = [of('/safe'), (desk = of('/unsaved'))];
  desk.openFile('a.ts', { keep: true });
  await opened('a.ts');
  type('a.ts', 'mine ');
  for (let count = 0; count < 25; count++) of(`/${count}`);
  expect([of('/safe') === safe, of('/unsaved') === unsaved]).toEqual([false, true]);
});
