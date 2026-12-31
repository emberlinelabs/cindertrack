// The app itself, as Electron runs it, with the scripted agent and folders of its own.
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test, type TestContext } from 'node:test';
import { _electron, type ElectronApplication } from 'playwright-core';
import { scriptedEnvironment, type Script } from '../../adapters/testkit/scripted.ts';
import { reachCore, type Reached } from '../../core/command/reach.ts';
import type { Standing } from '../../core/command/standing.ts';
import { endRunners, options, until } from '../../core/chats/tests/world.ts';
import { isHeld } from '../../core/hold.ts';
import { openStore } from '../../core/store/open.ts';
import { newId } from '../../protocol/ids.ts';

const here = path.join(import.meta.dirname, '..');
const command = path.join(here, '../cindertrack.mjs');
const electron = createRequire(import.meta.url)('electron') as unknown as string;
const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'cindertrack-window-')));
// Nobody is there to press: each question is kept, and answered with the button of the number `press`.
const nobody = path.join(root, 'nobody.cjs');
writeFileSync(nobody, `
  const { dialog } = require('electron');
  globalThis.kept = { asked: [], press: 0 };
  dialog.showMessageBox = async (...given) => { kept.asked.push(given.at(-1)); return { response: kept.press }; };
`);
after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));

function place(t: TestContext) {
  const folder = path.join(root, `Café ${newId()}`);
  const [home, work, go] = [path.join(folder, 'data'), path.join(folder, 'work'), path.join(folder, 'go')];
  mkdirSync(home, { recursive: true, mode: 0o700 });
  mkdirSync(work);
  const store = openStore(path.join(home, 'cindertrack.db'));
  store.projects.add({ id: 'p', name: 'Project', path: work, missing: false });
  store.chats.add({ id: 'before', projectId: 'p', title: 'Earlier chat', adapter: 'scripted', options, folder: work, createdAt: 1 });
  store.settings.set('all', 'push-manner', { language: 'en' });
  store.close();
  /** Every turn goes on until the file `go` is there. */
  const script: Script = [{ type: 'turn-began', turnId: 'turn-{n}' }, { step: 'person' }, { step: 'go', file: go }, { type: 'turn-over', turnId: 'turn-{n}', how: 'done' }];
  const env = { ...scriptedEnvironment(path.join(folder, 'script.json'), script), HOME: folder, TERM: 'xterm', CINDERTRACK_HOME: home, CINDERTRACK_PORT: '0', npm_node_execpath: process.execPath, LANG: 'en_US.UTF-8' };
  const begun: ChildProcess[] = [];
  t.after(async () => {
    for (const one of begun) if (one.exitCode === null && one.signalCode === null) { one.kill('SIGKILL'); await once(one, 'exit'); }
    const { pid } = (await reachCore(home).catch(() => null))?.standing ?? {};
    if (pid) process.kill(pid, 'SIGKILL');
    endRunners(home);
  });
  return {
    home, go,
    async open(program = here) {
      const app = await _electron.launch({ executablePath: electron, args: ['-r', nobody, program, `--user-data-dir=${path.join(folder, 'window')}`], env });
      // Asked later, Playwright does not know it any more.
      const its = app.process();
      begun.push(its);
      return Object.assign(app, { its });
    },
    /** A core that somebody started by hand. */
    async startCore() {
      const core = spawn(process.execPath, [command, 'start'], { env: env, stdio: 'ignore' });
      begun.push(core);
      return { core, reached: await reachable(home) };
    },
  };
}
async function reachable(home: string): Promise<Reached> {
  for (;;) {
    const core = await reachCore(home);
    if (core) return core;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}
const kept = (app: ElectronApplication) => app.evaluate(() => (globalThis as any).kept.asked as { message: string; detail: string; buttons: string[] }[]);
const press = (app: ElectronApplication, button: number) => app.evaluate((_, button) => void ((globalThis as any).kept.press = button), button);
const state = (core: Reached) => core.call<Standing>('GET', '/api/state');
async function working(core: Reached, count: number): Promise<void> {
  while ((await state(core)).working.length !== count);
}
const wish = (core: Reached, folder: string) => core.call<{ goalId: string }>('POST', '/api/wishes', { wish: 'A long night', folder });

test('it starts the core by itself, is signed in, and closing the window leaves core and runners alone', async (t) => {
  const { home, go, open } = place(t);
  const app = await open();
  const window = await app.firstWindow();
  await window.getByText('Earlier chat').first().waitFor();
  const core = await reachable(home);
  assert.equal(new URL(window.url()).origin, core.standing.address);
  assert.equal(await window.evaluate(() => typeof (globalThis as any).require + typeof (globalThis as any).process), 'undefinedundefined', 'the page has no Node');
  assert.deepEqual(await window.evaluate(() => Object.keys((globalThis as any).cindertrack).sort()), ['chooseFolder', 'count', 'notify', 'openFolder', 'openInBrowser', 'rings', 'signIn', 'update']);

  const { goalId } = await wish(core, home.replace(/data$/, 'work'));
  await working(core, 1);
  await window.close();
  assert.equal(app.windows().length, 0);
  assert.equal((await state(core)).working.length, 1);
  writeFileSync(go, '');
  await working(core, 0);
  assert.equal(app.its.exitCode, null, 'the app stays in the menu bar');

  // In the morning: the window again, on the page a link leads to.
  const again = app.waitForEvent('window');
  await app.evaluate(({ app }, link) => void app.emit('open-url', { preventDefault() {} }, link), `cindertrack://goal/${goalId}`);
  await (await again).waitForURL(`**/goal/${goalId}`);
  assert.equal((await kept(app)).length, 0);
  // Closed there and opened from the Dock: one is where one was.
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.close());
  await until('the window is closed', () => app.windows().length === 0);
  const third = app.waitForEvent('window');
  await app.evaluate(({ app }) => void app.emit('activate'));
  await (await third).waitForURL(`**/goal/${goalId}`);
  assert.ok(await app.evaluate(({ Menu }) => Menu.getApplicationMenu()!.items.some(({ submenu }) => submenu?.items.some(({ role }) => role?.toLowerCase() === 'close'))), 'a window can be closed by its key');
});

test('quitting asks when agents work and says what goes on; then the core ends, and the runner does not', async (t) => {
  const { home, go, open } = place(t);
  const app = await open();
  await app.firstWindow();
  const core = await reachable(home);
  const { goalId } = await wish(core, home.replace(/data$/, 'work'));
  await working(core, 1);

  await app.evaluate(({ app }) => app.quit());
  while ((await kept(app)).length === 0);
  const [question] = await kept(app);
  assert.match(question!.message, /An agent is at work/);
  assert.match(question!.detail, /finish the turn[^]*close only the window/);
  assert.deepEqual(question!.buttons, ['Keep going', 'Quit']);
  assert.equal((await state(core)).working.length, 1);
  assert.equal(app.its.exitCode, null);

  await press(app, 1);
  const over = once(app.its, 'exit');
  await app.evaluate(({ app }) => app.quit()).catch(() => {});
  await over;
  assert.equal(isHeld(home), false, 'its core has ended with it');
  writeFileSync(go, '');
  const next = await open();
  await next.firstWindow();
  await working(await reachable(home), 0);
  const store = openStore(path.join(home, 'cindertrack.db'));
  t.after(() => store.close());
  const { leadChatId } = store.goals.get(goalId)!;
  await until('the end of the turn is in the rows', () => store.olderRows(leadChatId, Number.MAX_SAFE_INTEGER, 50).items.some((row) => row.kind === 'turn' && row.body.how === 'done'));
});

test('a core that a killed start of the app has left is its own again, and ends with it', async (t) => {
  const { home, open } = place(t);
  const app = await open();
  await app.firstWindow();
  const { pid } = (await reachable(home)).standing;
  const gone = once(app.its, 'exit');
  app.its.kill('SIGKILL');
  await gone;
  const next = await open();
  await next.firstWindow();
  assert.equal((await reachable(home)).standing.pid, pid);
  const over = once(next.its, 'exit');
  await next.evaluate(({ app }) => app.quit()).catch(() => {});
  await over;
  assert.equal(isHeld(home), false);
});

test('a core that is there already is used, and still runs when the app has gone', async (t) => {
  const { home, open, startCore } = place(t);
  const { core, reached } = await startCore();
  const app = await open();
  const window = await app.firstWindow();
  await window.getByText('Earlier chat').first().waitFor();
  assert.equal(new URL(window.url()).origin, reached.standing.address);
  const over = once(app.its, 'exit');
  await app.evaluate(({ app }) => app.quit()).catch(() => {});
  await over;
  assert.equal((await reachable(home)).standing.pid, core.pid);
  assert.equal((await state(reached)).pid, core.pid);
});

/** This app as it will be one day. */
function laterApp(home: string): string {
  const later = path.join(path.dirname(home), 'later');
  mkdirSync(later);
  for (const part of ['dist', 'icons']) symlinkSync(path.join(here, part), path.join(later, part), 'junction');
  writeFileSync(path.join(later, 'package.json'), JSON.stringify({ name: 'later', version: '9.9.9', type: 'module', main: 'dist/main.js' }));
  return later;
}

test('a newer app takes the place of the core that it left when it was older and was killed', async (t) => {
  const { home, open } = place(t);
  const app = await open();
  await app.firstWindow();
  const { pid } = (await reachable(home)).standing;
  const gone = once(app.its, 'exit');
  app.its.kill('SIGKILL');
  await gone;
  const next = await open(laterApp(home));
  await (await next.firstWindow()).getByText('Earlier chat').first().waitFor();
  assert.notEqual((await reachable(home)).standing.pid, pid);
  assert.equal((await kept(next)).length, 0, 'nobody is asked about it');
});

test('a core of another version is told of and left alone', async (t) => {
  const { home, open, startCore } = place(t);
  const { core } = await startCore();
  const app = await open(laterApp(home));
  while ((await kept(app)).length === 0);
  const [told] = await kept(app);
  assert.match(told!.message, /Another version is already running/);
  assert.match(told!.detail, new RegExp(`${(await reachable(home)).standing.version}[^]*9\\.9\\.9`));
  assert.equal((await reachable(home)).standing.pid, core.pid);
});

test('the window holds nothing but the core, and opens neither another page nor another window', async (t) => {
  const { open } = place(t);
  const app = await open();
  const window = await app.firstWindow();
  await window.getByText('Earlier chat').first().waitFor();
  await app.evaluate(({ shell }) => {
    const out: string[] = [];
    Object.assign(globalThis, { out });
    Object.assign(shell, { openExternal: async (address: string) => void out.push(address) });
  });
  const own = window.url();
  await window.evaluate(() => {
    open('https://a.example/one');
    open('file:///etc/passwd');
    location.href = 'https://a.example/two';
  });
  while ((await app.evaluate(() => (globalThis as any).out.length)) < 2);
  assert.deepEqual(await app.evaluate(() => (globalThis as any).out), ['https://a.example/one', 'https://a.example/two']);
  assert.equal(window.url(), own);
  assert.equal(app.windows().length, 1);
  assert.equal(await window.evaluate(() => Notification.permission), 'denied');

  // A screen of an agent goes to the browser with a code of its own, and nothing else does.
  await window.evaluate(() => (globalThis as any).cindertrack.openInBrowser('/surface/abc123/full'));
  const [, , screen] = await app.evaluate(() => (globalThis as any).out as string[]);
  assert.match(screen!, /^http:\/\/127\.0\.0\.1:\d+\/surface\/abc123\/full#in=[A-Z0-9-]{8,9}$/);
  assert.ok(screen!.startsWith(new URL(own).origin));
  await assert.rejects(window.evaluate(() => (globalThis as any).cindertrack.openInBrowser('/settings')));
  assert.equal(await app.evaluate(() => (globalThis as any).out.length), 3);
});

test('the last chats have a key, and a CinderTrack elsewhere opens by its address, with nothing of this app in it', async (t) => {
  const { open } = place(t);
  const app = await open();
  await (await app.firstWindow()).getByText('Earlier chat').first().waitFor();
  const press = (label: string) => app.evaluate(({ Menu }, label) => {
    const item = Menu.getApplicationMenu()!.items.flatMap(({ submenu }) => submenu?.items ?? []).find((one) => one.label.startsWith(label));
    item?.click();
    return item && (item.accelerator ?? '');
  }, label);
  let key: string | undefined;
  while ((key = await press('Earlier chat')) === undefined);
  assert.equal(key, 'CmdOrCtrl+1');
  const page = await app.firstWindow();
  await page.waitForURL('**/chat/before');
  // Also from under a dialog: it closes, and the chat is there.
  await page.evaluate(() => { history.pushState({ depth: history.state.depth + 1 }, '', '/settings'); dispatchEvent(new PopStateEvent('popstate')); });
  await page.keyboard.press('ControlOrMeta+k');
  await page.locator('dialog:modal').waitFor();
  await press('Earlier chat');
  await page.waitForURL('**/chat/before');
  await page.locator('dialog:modal').waitFor({ state: 'detached' });
  assert.ok(page.url().endsWith('/chat/before'));

  const other = createServer((_, answer) => answer.setHeader('content-type', 'text/html').end('<h1>Elsewhere</h1>')).listen(0, '127.0.0.1');
  await once(other, 'listening');
  t.after(() => other.close());
  const address = `http://127.0.0.1:${(other.address() as AddressInfo).port}`;
  const asks = app.waitForEvent('window');
  await press('Open a CinderTrack elsewhere');
  const form = await asks;
  await form.getByRole('textbox').fill('file:///etc/passwd');
  await form.getByRole('button').click();
  await form.locator('[aria-invalid=true]').fill(address);
  const opens = app.waitForEvent('window');
  await form.getByRole('button').click();
  const there = await opens;
  await there.getByText('Elsewhere').waitFor();
  assert.equal(await there.evaluate(() => typeof (globalThis as any).cindertrack), 'undefined');
  assert.equal(await there.evaluate(() => Notification.permission), 'denied');
  await until('the address is kept in the menu', () => existsSync(path.join(path.dirname(app.its.spawnargs.find((word) => word.startsWith('--user-data-dir='))!.split('=')[1]!), 'window/elsewhere.json')));
  assert.equal(await press(address), '', 'it is there, without a key');

  // It has no bridge, so a screen of an agent leaves by its address alone, without a code of this computer.
  await app.evaluate(({ shell }) => {
    const out: string[] = [];
    Object.assign(globalThis, { out });
    Object.assign(shell, { openExternal: async (to: string) => void out.push(to) });
  });
  await there.evaluate(() => void open('/surface/abc123/full'));
  await until('the browser is asked', () => app.evaluate(() => (globalThis as any).out.length === 1));
  assert.deepEqual(await app.evaluate(() => (globalThis as any).out), [`${address}/surface/abc123/full`]);
  assert.equal(there.url(), `${address}/`);
});
