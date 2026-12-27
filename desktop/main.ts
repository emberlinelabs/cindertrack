import { app, dialog, ipcMain, Menu, Notification, powerMonitor, powerSaveBlocker, shell, type OpenDialogOptions } from 'electron';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { reachCore } from '../core/command/reach.ts';
import type { Standing } from '../core/command/standing.ts';
import { shellEnvironment } from '../core/shell-environment.ts';
import { readStartOptions } from '../core/start-options.ts';
import { answerBridge, type Acts } from './bridge.ts';
import { elsewhereOn } from './elsewhere.ts';
import { bringCore, endCore, type Brought, type Programs } from './core.ts';
import { placeOfLink } from './links.ts';
import { menuOf } from './menu.ts';
import { short, trayOn } from './tray.ts';
import { windowOn } from './window.ts';
import { wordsIn } from './words.ts';

const lookEvery = 3_000;
const isWindows = process.platform === 'win32';

/** Packed, the core and a Node for it lie beside the app; else it is the core of this checkout with the Node of whoever works on it. */
const programs: Programs = app.isPackaged
  ? { node: path.join(process.resourcesPath, 'node', isWindows ? 'node.exe' : 'bin/node'), command: path.join(process.resourcesPath, 'core/node_modules/cindertrack/cindertrack.mjs') }
  : { node: process.env.npm_node_execpath ?? 'node', command: path.join(import.meta.dirname, '../../cindertrack.mjs') };

// A second one would only stand beside the first; what it was opened with goes there.
if (!app.requestSingleInstanceLock()) app.exit(0);
app.setAboutPanelOptions({ applicationName: 'CinderTrack', applicationVersion: app.getVersion() });

let brought: Brought | null = null;
let standing: Standing | null = null;
let isLeaving = false;
let isAsking = false;
let isBeginning = false;
/** Of the person, as the core last said it. */
let language: string | null = null;
let awake: number | null = null;
/** What to show once there is a core; null: nothing, for nobody asked. */
let wanted: { place?: string } | null = { place: process.argv.map(placeOfLink).find((place) => place !== null) ?? undefined };
let known: Set<string> | null = null;
let restartedAt = 0;

const words = () => wordsIn(language ?? app.getLocale());
const log = path.join(app.getPath('userData'), 'core.log');

app.on('open-url', (event, link) => {
  event.preventDefault();
  openLink(link);
});
app.on('second-instance', (_, argv) => openLink(argv.find((one) => one.startsWith('cindertrack:')) ?? ''));
app.on('activate', () => app.isReady() && open());
// The window is only a way to look: agents work on without it, and the mark in the menu bar stays.
app.on('window-all-closed', () => {});
app.on('before-quit', (event) => {
  if (isLeaving || !app.isReady()) return;
  event.preventDefault();
  void leave();
});

let page: ReturnType<typeof windowOn>;
let tray: ReturnType<typeof trayOn>;
let elsewhere: ReturnType<typeof elsewhereOn>;
const acts: Acts = {
  signIn: async () => (await brought!.core.call<{ code: string }>('POST', '/api/codes')).code,
  notify({ title, body, place }) {
    const note = new Notification({ title, body });
    note.on('click', () => open(place));
    note.show();
  },
  rings(on) {
    const file = path.join(app.getPath('userData'), 'rings.json');
    if (on !== undefined) writeFileSync(file, JSON.stringify({ on }));
    try {
      return (JSON.parse(readFileSync(file, 'utf8')) as { on?: unknown }).on !== false;
    } catch {
      // Nobody has said anything yet.
      return true;
    }
  },
  /** shortcut: Windows has no number on an icon, only a small picture; the menu says it there. */
  count: (count) => void app.setBadgeCount(count),
  // Shown, not opened: on a Mac an app is a folder too, and opening it would start it.
  openFolder: (folder) => shell.showItemInFolder(folder),
  async chooseFolder() {
    const how: OpenDialogOptions = { title: words()('chooseFolder'), properties: ['openDirectory', 'createDirectory'] };
    const { filePaths: [folder] } = await (page.here ? dialog.showOpenDialog(page.here, how) : dialog.showOpenDialog(how));
    return folder ?? null;
  },
};

// Not awaited: Electron is ready only once this file is through.
void app.whenReady().then(async () => {
  // A computer that is shut down waits for no answer.
  powerMonitor.on('shutdown', () => (isLeaving = true));
  page = windowOn({ boundsFile: path.join(app.getPath('userData'), 'window.json') });
  tray = trayOn({ words, open, start: open, quit: () => app.quit(), update: ({ page }) => void shell.openExternal(page) });
  elsewhere = elsewhereOn({ file: path.join(app.getPath('userData'), 'elsewhere.json'), words, changed: setMenu });
  answerBridge(ipcMain, { core: () => brought?.core.standing.address ?? null, isOurs: ({ sender }) => page.isOurs(sender), acts });
  tray.show(null, null);
  await begin();
  setInterval(() => void look(), lookEvery);
});

function openLink(link: string): void {
  open(placeOfLink(link) ?? undefined);
}

function open(place?: string): void {
  if (!standing || !brought || isBeginning) {
    wanted = { place };
    return void (app.isReady() && begin());
  }
  page.show(brought.core.standing.address, place).catch((error) => {
    // A page that is left for another one in the same moment says so.
    if (error.code !== 'ERR_ABORTED') console.error('The window could not be opened:', error);
  });
}

/** Finds or starts the core, and shows what is wanted. After a crash nobody has asked: a page that is open finds the new one by itself. */
async function begin(): Promise<void> {
  if (isBeginning) return;
  isBeginning = true;
  try {
    await takeCore();
  } finally {
    isBeginning = false;
  }
  if (isLeaving) return;
  if (wanted) open(wanted.place);
  wanted = null;
  await look();
}

async function takeCore(): Promise<void> {
  try {
    const { home } = readStartOptions(process.env);
    brought = await bringCore({ programs, environment: () => shellEnvironment(process.env, programs.node), home, log });
  } catch (error) {
    const say = words();
    const { response } = await dialog.showMessageBox({ type: 'error', message: say('failed'), detail: (error as Error).message, buttons: [say('leave'), say('log')] });
    if (response === 1) shell.showItemInFolder(log);
    isLeaving = true;
    return app.quit();
  }
  const { core, child } = brought;
  standing = core.standing;
  language = standing.language;
  setMenu();
  // Told to end it ends with 0, and stays so until somebody starts it again. One that crashed comes back, but not over and over.
  child?.once('exit', (code) => {
    if (isLeaving || code === 0 || Date.now() - restartedAt < 30_000) return;
    restartedAt = Date.now();
    void begin();
  });
  if (!child && standing.version !== app.getVersion()) {
    const say = words();
    const { response } = await dialog.showMessageBox({ type: 'warning', message: say('otherName'), detail: say('otherMore', { theirs: standing.version, ours: app.getVersion() }), buttons: [say('useIt'), say('leave')], defaultId: 0, cancelId: 1 });
    if (response === 1) {
      isLeaving = true;
      return app.quit();
    }
  }
}

async function look(): Promise<void> {
  if (!brought || isBeginning) return;
  standing = await brought.core.call<Standing>('GET', '/api/state').catch(() => null);
  if (!standing) {
    // It may have been started anew by hand, with another secret and at another address.
    const core = await reachCore(brought.core.standing.home, 0).catch(() => null);
    if (core) {
      const hasMoved = core.standing.address !== brought.core.standing.address;
      brought = { core, child: core.standing.pid === brought.child?.pid ? brought.child : null };
      standing = core.standing;
      if (hasMoved && page.isOpen) open();
    }
  }
  if (standing) ({ language } = standing);
  tray.show(standing, standing?.newer ?? null);
  setMenu();
  keepAwake((standing?.working.length ?? 0) > 0);
  acts.count(standing?.waiting.length ?? 0);
  if (standing) tellNews(standing);
}

/** One note for each thing that waits, when it begins to and the person is not looking. */
function tellNews({ waiting }: Standing): void {
  const keyOf = ({ what, goalId, chatId, since }: Standing['waiting'][number]) => `${what} ${goalId ?? chatId} ${since}`;
  if (known && !page.isInFront && acts.rings()) {
    for (const one of waiting) {
      if (known.has(keyOf(one))) continue;
      acts.notify({ title: one.title, body: one.what === 'ready' ? words()('ready') : (one.text ?? words()('asks')), place: one.goalId ? `/goal/${one.goalId}` : `/chat/${one.chatId}` });
    }
  }
  known = new Set(waiting.map(keyOf));
}

/** A computer that falls asleep by itself takes the agents with it. The screen may go dark. */
function keepAwake(isAtWork: boolean): void {
  if (isAtWork === (awake !== null)) return;
  if (isAtWork) awake = powerSaveBlocker.start('prevent-app-suspension');
  else {
    powerSaveBlocker.stop(awake!);
    awake = null;
  }
}

async function leave(): Promise<void> {
  if (isAsking) return;
  isAsking = true;
  await look();
  const own = brought?.child && brought.child.exitCode === null ? brought.core : null;
  const count = standing?.working.length ?? 0;
  if (count > 0) {
    const say = words();
    const how = { type: 'question' as const, message: say('quitName', { count }), detail: say(own ? 'quitOwn' : 'quitOther'), buttons: [say('stay'), say('leave')], defaultId: 0, cancelId: 0 };
    const { response } = await (page.here ? dialog.showMessageBox(page.here, how) : dialog.showMessageBox(how));
    if (response === 0) return void (isAsking = false);
  }
  isLeaving = true;
  if (own) await endCore(own).catch((error) => console.error('The core could not be ended:', error));
  app.quit();
}

let menuShown = '';
function setMenu(): void {
  const say = words();
  // A core that was there before this app may be an older one, which does not say.
  const last = standing?.last ?? [];
  const addresses = elsewhere.known();
  const now = JSON.stringify([say('elsewhere'), last, addresses]);
  if (now === menuShown) return;
  menuShown = now;
  const goTo = { label: say('goTo'), submenu: [
    ...last.map(({ chatId, title, project }, at) => ({ label: short(`${title} · ${project}`), accelerator: `CmdOrCtrl+${at + 1}`, click: () => open(`/chat/${chatId}`) })),
    ...(last.length > 0 ? [{ type: 'separator' as const }] : []),
    ...addresses.map((address) => ({ label: address, click: () => void elsewhere.show(address) })),
    { label: say('elsewhere'), accelerator: 'CmdOrCtrl+Shift+O', click: () => elsewhere.ask() },
  ] };
  Menu.setApplicationMenu(Menu.buildFromTemplate(menuOf(say, goTo, { isMac: process.platform === 'darwin', isPackaged: app.isPackaged })));
}
