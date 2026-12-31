import { mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Browser as Chrome, BrowserContext, CDPSession, Dialog, Download, Page } from 'playwright-core';

import type { AgentHand, DownloadLine, RefusedHost, SaidCode, Size, Thing, ToScreen, WindowLine } from '../../protocol/browser.ts';
import type { Attachment } from '../../protocol/events.ts';
import { newId } from '../../protocol/ids.ts';
import { writePrivate } from '../private-file.ts';
import { Refusal } from '../refusal.ts';
import type { Store } from '../store/open.ts';
import { startChrome } from './chrome.ts';
import { castOf, type Cast } from './frames.ts';
import { inWords, seenPart, thingAt } from './pick.ts';
import { portsUnder } from './ports.ts';
import { openProxy, refusedHeader, type Proxy } from './proxy.ts';
import { createRules, hostOf, type Asker, type Grounds, type Who } from './rules.ts';
import { worktreesOf } from './worktrees.ts';

export const mostWindows = 5;
const mostDownloads = 10;

export interface Ports extends Pick<Grounds, 'corePorts' | 'resolve' | 'mayOpen'> {
  store: Store;
  /** The data folder of the core. */
  home: string;
  /** Keeps a picture with the chat, so that every device can show it. */
  keep(chatId: string, file: { name: string; mime: string; data: Buffer }): Promise<Attachment>;
  projectPorts?(folders: string[], home: string, trees: string[]): Promise<number[]>;
  launch?(): Promise<Chrome>;
  /** Milliseconds without a use after which Chrome ends. */
  idle?: number;
}

/** Everything of one project that was opened by the agents, or by the person: cookies, and one way out with its own rules. */
interface Room {
  asker: Asker;
  context: BrowserContext;
  proxy: Proxy;
  /** What was refused since somebody last opened something, each once. */
  refused: Map<string, string>;
  /** What was said of its pages since then. */
  said: Set<string>;
  savedAt: number;
}

export interface Window {
  id: number;
  chatId: string;
  by: Who;
  room: Room;
  page: Page;
  cdp: CDPSession;
  cast: Cast;
  size: Size;
  touchedAt: number;
  loading: boolean;
  /** What went wrong on the page since an agent last looked. */
  faults: string[];
  /** The same for the person: since the page was opened. */
  shownFaults: WindowLine['faults'];
  taken: boolean;
  hand: AgentHand | null;
  /** An agent hands the page a file just now. */
  choosing: boolean;
}

interface Waiting extends DownloadLine {
  chatId: string;
  by: Who;
  download: Download;
}
export type Told = { type: 'windows' } | Extract<ToScreen, { type: 'said' }>;

/** What the person set for a project. */
interface Own {
  allowed: string[];
  keeps: boolean;
}

/** A thing somebody pointed at, ready for a message: its picture as the file, everything else as words. */
export interface Picked {
  thing: Thing;
  address: string;
  words: string;
  picture: Attachment | null;
}

export type Browser = ReturnType<typeof createBrowser>;

export const usualSize: Size = { width: 1280, height: 800, density: 2, phone: false };
export const phoneSize: Size = { width: 375, height: 812, density: 2, phone: true };
/** Words of a page, in quotes and on one line. */
export const quoted = (text: string, most = 200) => JSON.stringify(text.length > most ? `${text.slice(0, most)}…` : text);

export function createBrowser(ports: Ports) {
  const { store, home, keep, projectPorts = portsUnder, launch = startChrome, idle = 10 * 60_000 } = ports;
  const folder = path.join(home, 'browser');

  let chrome: Promise<Chrome> | null = null;
  let resting: NodeJS.Timeout | undefined;
  let lastWindow = 0;
  const rooms = new Map<string, Promise<Room>>();
  const windows = new Map<number, Window>();
  const downloads = new Map<string, Waiting>();
  const listeners = new Map<string, Set<(told: Told) => void>>();
  /** What an agent has not heard yet, by its chat. */
  const news = new Map<string, string[]>();
  /** What the agent of a chat, or a page of it, was kept from and the person could allow, by chat and host. */
  const keptFrom = new Map<string, Map<string, RefusedHost>>();
  const looking = new Map<string, Promise<number[]>>();
  const proxyPorts = new Set<number>();

  function own(projectId: string): Own {
    return { allowed: [], keeps: true, ...(store.settings.get(projectId, 'browser') as Partial<Own> | null) };
  }
  const setOwn = (projectId: string, part: Partial<Own>) => store.settings.set(projectId, 'browser', { ...own(projectId), ...part });

  const rules = createRules({
    home,
    mayOpen: ports.mayOpen,
    resolve: ports.resolve,
    corePorts: () => [...ports.corePorts(), ...proxyPorts],
    allowed: (projectId) => own(projectId).allowed,
    /** One look at a time: a page may knock at a thousand ports. */
    projectPorts(projectId) {
      const running = looking.get(projectId);
      if (running) return running;
      const [projects, chats] = [store.projects.list(), store.chats.lines()];
      const its = projects.find(({ id }) => id === projectId);
      const folders = chats.filter((chat) => chat.projectId === projectId && chat.archivedAt === null).map((chat) => chat.folder);
      // Also what was archived or taken off the list: its programs may still run, and no agent of this project was ever let to them.
      const others = [...projects.filter(({ id }) => id !== projectId).map((one) => one.path), ...chats.filter((chat) => chat.projectId !== projectId).map((chat) => chat.folder)];
      const look = (its ? worktreesOf(its.path, { home, others, mayOpen: ports.mayOpen }) : Promise.resolve([]))
        .then((trees) => projectPorts([...new Set([...(its ? [its.path] : []), ...folders])], home, trees))
        .finally(() => looking.delete(projectId));
      looking.set(projectId, look);
      return look;
    },
  });

  function chatOf(chatId: string) {
    const chat = store.chats.get(chatId);
    if (!chat) throw new Refusal(404, 'not-found', 'There is no such chat.');
    return chat;
  }

  const tell = (chatId: string, told: Told) => {
    for (const listener of listeners.get(chatId) ?? []) listener(told);
  };
  /** For the person at once, for the agent with its next answer, if it is about a window of its own. */
  function say(chatId: string, by: Who, code: SaidCode, what: string, text: string): void {
    if (by === 'agent') news.set(chatId, [...(news.get(chatId) ?? []), text].slice(-20));
    tell(chatId, { type: 'said', code, what, text });
  }

  /** A page can do the same thing a thousand times. It is said once until somebody opens something again. */
  function sayOnce({ room, chatId, by }: Window, code: SaidCode, what: string, text: string): void {
    if (room.said.has(text) || room.said.size > 100) return;
    room.said.add(text);
    say(chatId, by, code, what, text);
  }

  function noteRefused(chatId: string, refused: RefusedHost | undefined): void {
    const its = keptFrom.get(chatId) ?? new Map<string, RefusedHost>();
    if (!refused || its.has(refused.host) || its.size >= 20) return;
    keptFrom.set(chatId, its.set(refused.host, refused));
    tell(chatId, { type: 'windows' });
  }

  const inRoom = (room: Room) => [...windows.values()].filter((window) => window.room === room);
  const ofChat = (chatId: string) => [...windows.values()].filter((window) => window.chatId === chatId);

  function windowOf(chatId: string, id: number): Window {
    const window = windows.get(id);
    if (window?.chatId !== chatId) throw new Refusal(404, 'not-found', 'There is no such window. It may have been closed.');
    return window;
  }

  /** Puts off the end of Chrome. */
  function used(window?: Window): void {
    if (window) window.touchedAt = performance.now();
    clearTimeout(resting);
    resting = setTimeout(() => {
      if ([...windows.values()].some(({ cast }) => cast.lookers > 0)) return used();
      void rest('rest', 'The browser was closed, because nobody used it for a while. Opening an address starts it again.');
    }, idle);
    resting.unref();
  }

  function started(): Promise<Chrome> {
    if (chrome) return chrome;
    const mine = launch();
    chrome = mine;
    mine.then(
      (its) => its.on('disconnected', () => chrome === mine && void rest('ended', 'The browser ended by itself. Opening an address starts it again.')),
      () => chrome === mine && (chrome = null),
    );
    return mine;
  }

  async function rest(code: SaidCode, why: string): Promise<void> {
    clearTimeout(resting);
    const [ending, last] = [chrome, [...rooms.values()]];
    chrome = null;
    rooms.clear();
    const chats = new Set([...windows.values()].map(({ chatId }) => chatId));
    windows.clear();
    downloads.clear();
    for (const chatId of chats) {
      say(chatId, 'agent', code, '', why);
      tell(chatId, { type: 'windows' });
    }
    const still = await Promise.all(last.map((room) => room.catch(() => null)));
    await Promise.all(still.map((room) => room && save(room)));
    await (await ending?.catch(() => null))?.close().catch(() => {});
    for (const room of still) {
      room?.proxy.close();
      if (room) proxyPorts.delete(room.proxy.port);
    }
  }

  const stateFile = ({ projectId, who }: Asker) => path.join(folder, `${projectId}.${who}.json`);

  /** What makes a page know the person again. */
  async function save(room: Room): Promise<void> {
    if (!own(room.asker.projectId).keeps) return;
    room.savedAt = performance.now();
    const state = await room.context.storageState().catch(() => null);
    if (!state || !own(room.asker.projectId).keeps) return;
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    writePrivate(stateFile(room.asker), state);
  }

  async function roomFor(asker: Asker): Promise<Room> {
    const key = `${asker.who} ${asker.projectId}`;
    let room = rooms.get(key);
    if (!room) {
      room = furnish(asker);
      rooms.set(key, room);
      room.catch(() => rooms.get(key) === room && rooms.delete(key));
    }
    return room;
  }

  async function furnish(asker: Asker): Promise<Room> {
    const its = await started();
    const refused = new Map<string, string>();
    const proxy = await openProxy(
      (host, port) => rules.connect(host, port, asker),
      ({ host, text, refused: its }) => {
        if (refused.has(host) || refused.size > 100) return;
        refused.set(host, text);
        for (const chatId of new Set(inRoom(room).map((window) => window.chatId))) {
          say(chatId, asker.who, 'kept-from', host, `A page was kept from an address. ${text}`);
          noteRefused(chatId, its);
        }
      },
    );
    proxyPorts.add(proxy.port);
    const options = { proxy: { server: `http://127.0.0.1:${proxy.port}` }, viewport: null, acceptDownloads: true };
    let storageState;
    try {
      if (own(asker.projectId).keeps) storageState = JSON.parse(readFileSync(stateFile(asker), 'utf8'));
    } catch {
      // The first time.
    }
    let context: BrowserContext | undefined;
    try {
      context = await its.newContext({ ...options, storageState }).catch(() => its.newContext(options));
      // An empty list refuses everything a page may ask for.
      await context.grantPermissions([]);
      await context.exposeBinding(askedName, ({ page }, what: unknown) => {
        const window = [...windows.values()].find((one) => one.page === page);
        const name = typeof what === 'string' && Object.hasOwn(wishes, what) ? wishes[what] : null;
        if (window && name) sayOnce(window, 'wish', what as string, `A page asked for ${name}, and was refused.`);
      });
      await context.addInitScript(tellWishes, askedName);
    } catch (error) {
      // Nobody has the room, so nobody else would end what belongs to it.
      proxy.close();
      proxyPorts.delete(proxy.port);
      void context?.close().catch(() => {});
      throw error;
    }
    const room: Room = { asker, context, proxy, refused, said: new Set(), savedAt: performance.now() };
    context.on('page', (page) => void popUp(room, page).catch(() => page.close().catch(() => {})));
    return room;
  }

  /** Windows that are being made by us, so that they are not taken for those a page opens. */
  let making: Promise<unknown> = Promise.resolve();

  async function newWindow(chatId: string, by: Who): Promise<Window> {
    const room = await roomFor({ who: by, projectId: chatOf(chatId).projectId });
    const made = making.then(async () => furnishWindow(room, await room.context.newPage(), chatId));
    making = made.catch(() => {});
    const window = await made;
    // The one that was left alone the longest makes room.
    for (let all = ofChat(chatId); all.length > mostWindows; all = ofChat(chatId)) {
      const oldest = all.filter((one) => one !== window).reduce((a, b) => (a.touchedAt <= b.touchedAt ? a : b));
      const { title, address } = await lineOf(oldest);
      say(chatId, oldest.by, 'most-windows', title || address, `Window ${oldest.id} (${quoted(title || address, 80)}) was closed, because a chat has at most ${mostWindows}.`);
      await close(oldest);
    }
    return window;
  }

  /** A window that a page opened. It never costs the person one of theirs. */
  async function popUp(room: Room, page: Page): Promise<void> {
    await making;
    if ([...windows.values()].some((window) => window.page === page) || page.isClosed()) return;
    const opener = await page.opener();
    const from = inRoom(room).find((window) => window.page === opener) ?? inRoom(room).sort((a, b) => b.touchedAt - a.touchedAt)[0];
    if (!from) return page.close();
    if (ofChat(from.chatId).length >= mostWindows) {
      sayOnce(from, 'pages-windows', '', `A page wanted more windows than the ${mostWindows} a chat may have. They were refused.`);
      return page.close();
    }
    const window = await furnishWindow(room, page, from.chatId, from.size);
    say(from.chatId, from.by, 'opened', '', `A page opened window ${window.id}.`);
  }

  async function furnishWindow(room: Room, page: Page, chatId: string, size = usualSize): Promise<Window> {
    const id = ++lastWindow;
    const { who, projectId } = room.asker;
    const window = { id, chatId, by: who, room, page, size, touchedAt: performance.now(), loading: false, faults: [], shownFaults: [], taken: false, hand: null, choosing: false } as unknown as Window;
    // At once, so that the next one that is opened is counted right.
    windows.set(id, window);
    const change = () => tell(chatId, { type: 'windows' });
    let telling: NodeJS.Timeout | undefined;
    let count = 0;
    const fault = (kind: WindowLine['faults'][number]['kind'], text: string) => {
      const name = { console: 'console: ', error: 'error: ', answer: '', failed: 'failed ' }[kind];
      window.faults = [...window.faults, name + text].slice(-30);
      window.shownFaults = [...window.shownFaults, { id: ++count, kind, text }].slice(-30);
      // A page may fail a hundred times a second.
      telling ??= setTimeout(() => {
        telling = undefined;
        change();
      }, 300).unref();
    };
    const load = (loading: boolean) => {
      window.loading = loading;
      change();
    };

    page.on('close', () => {
      if (!windows.delete(id)) return;
      if (chrome) void save(room);
      change();
    });
    page.on('crash', () => {
      say(chatId, who, 'crash', page.url(), `The page in window ${id} crashed.`);
      void page.close().catch(() => {});
    });
    page.on('request', (request) => {
      if (!request.isNavigationRequest() || request.frame() !== page.mainFrame()) return;
      window.shownFaults = [];
      load(true);
    });
    page.on('framenavigated', (frame) => frame === page.mainFrame() && change());
    page.on('domcontentloaded', change);
    page.on('load', () => {
      load(false);
      if (performance.now() - room.savedAt > 30_000) void save(room);
    });
    // What was not loaded is told below, with its address.
    page.on('console', (message) => message.type() === 'error' && !message.text().startsWith('Failed to load resource') && fault('console', quoted(message.text())));
    page.on('pageerror', (error) => fault('error', quoted(error.message)));
    page.on('response', (response) => {
      // Chrome asks for that one by itself.
      if (response.status() >= 400 && !/\/favicon\.ico$/.test(response.url())) fault('answer', `${response.status()}: ${response.request().method()} ${quoted(response.url())}`);
    });
    page.on('requestfailed', (request) => {
      if (request.isNavigationRequest() && request.frame() === page.mainFrame()) load(false);
      const why = request.failure()?.errorText ?? '';
      // A page that is left breaks off what it was loading.
      if (why !== 'net::ERR_ABORTED') fault('failed', `(${why}): ${request.method()} ${quoted(request.url())}`);
    });
    page.on('dialog', (dialog) => void answerDialog(window, dialog));
    page.on('filechooser', () => void (window.choosing || sayOnce(window, 'file', '', 'A page asked for a file. An agent hands it one of the project with page_file.')));
    page.on('download', (download) => void hold(window, download));

    try {
      window.cdp = await room.context.newCDPSession(page);
      window.cast = castOf(window.cdp, () => ({ width: Math.round(window.size.width * window.size.density), height: Math.round(window.size.height * window.size.density) }));
      if (who === 'person') await guardFiles(window.cdp);
      await fit(window);
    } catch (error) {
      windows.delete(id);
      await page.close().catch(() => {});
      throw error;
    }
    used();
    change();
    return window;
  }

  /** Files go around the proxy, and only the person opens any. */
  async function guardFiles(cdp: CDPSession): Promise<void> {
    cdp.on('Fetch.requestPaused', ({ requestId, request }) => {
      const answer = rules.isOwnFile(new URL(request.url)) ? cdp.send('Fetch.failRequest', { requestId, errorReason: 'AccessDenied' }) : cdp.send('Fetch.continueRequest', { requestId });
      answer.catch(() => {});
    });
    await cdp.send('Fetch.enable', { patterns: [{ urlPattern: 'file://*' }] });
  }

  async function fit({ cdp, size: { width, height, phone } }: Window): Promise<void> {
    await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 0, mobile: phone });
    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: phone });
  }

  async function answerDialog(window: Window, dialog: Dialog): Promise<void> {
    const kind = dialog.type();
    // Said before it is answered: the act that brought it up ends with the answer.
    const words = dialog.message().slice(0, 200);
    if (kind === 'alert') sayOnce(window, 'alert', words, `A page said: ${quoted(dialog.message())}`);
    else if (kind !== 'beforeunload') sayOnce(window, 'question', words, `A page asked ${quoted(dialog.message())} and got a no: questions of pages are not answered in here.`);
    await (kind === 'alert' || kind === 'beforeunload' ? dialog.accept() : dialog.dismiss()).catch(() => {});
  }

  async function hold(window: Window, download: Download): Promise<void> {
    const { chatId, id, by } = window;
    const name = path.basename(download.suggestedFilename()).replace(/^\.+/, '') || 'download';
    if ([...downloads.values()].filter((one) => one.chatId === chatId).length >= mostDownloads) {
      say(chatId, by, 'downloads', name, `A page wanted to download ${quoted(name)}. It was refused, because ${mostDownloads} others wait for an answer already.`);
      return void (await download.cancel().catch(() => {}));
    }
    const waiting: Waiting = { id: newId(), chatId, window: id, by, name, address: download.url().slice(0, 2000), download };
    downloads.set(waiting.id, waiting);
    say(chatId, by, 'download', name, `A page wants to download ${quoted(name)}. It is kept only if the person says yes.`);
    tell(chatId, { type: 'windows' });
  }

  async function lineOf({ id, by, page, cdp, loading, size, taken, hand, shownFaults: faults }: Window): Promise<WindowLine> {
    const history = await cdp?.send('Page.getNavigationHistory').catch(() => null);
    const { currentIndex = 0, entries = [] } = history ?? {};
    return {
      id, by, loading, size, taken, hand, faults, address: page.url(), title: (entries[currentIndex]?.title ?? '').slice(0, 200),
      // The empty page each window begins with is nothing to go back to.
      back: currentIndex > (entries[0]?.url === 'about:blank' ? 1 : 0),
      forward: currentIndex < entries.length - 1,
    };
  }

  /** Goes there and waits until the page begins to come. */
  async function go(window: Window, url: string): Promise<void> {
    const { page, room } = window;
    room.refused.clear();
    room.said.clear();
    const refuse = (text: string) => new Refusal(403, 'closed', text);
    try {
      const response = await page.goto(url, { waitUntil: 'commit', timeout: 30_000 });
      const reason = await response?.headerValue(refusedHeader);
      if (reason) throw refuse(decodeURIComponent(reason));
    } catch (error) {
      if (error instanceof Refusal) throw error;
      const { message } = error as Error;
      // It became a download, or somebody went elsewhere meanwhile.
      if (/ERR_ABORTED|Download is starting|interrupted by another navigation/.test(message)) return;
      const [kept] = room.refused.values();
      if (kept) throw refuse(kept);
      if (page.isClosed()) throw new Refusal(410, 'gone', 'The window was closed.');
      throw new Refusal(502, 'no-answer', `${quoted(url)} does not answer (${message.match(/net::(\w+)/)?.[1] ?? 'it took too long'}).`);
    }
  }

  async function close({ page }: Window): Promise<void> {
    await page.close().catch(() => {});
  }

  const isBusy = (chatId: string) => {
    const state = store.chats.get(chatId)?.state;
    return state === 'working' || state === 'asking';
  };
  /** Whether the person's hands count in this window: always in their own, in one of the agent only when it rests or they took it. */
  const mayTouch = ({ by, taken, chatId }: Window) => by === 'person' || taken || !isBusy(chatId);
  function refuseHeld(window: Window): void {
    if (!mayTouch(window)) throw new Refusal(409, 'agents', 'The agent works in this window. Take it over first.');
  }

  async function resize(window: Window, size: Size): Promise<void> {
    const isLower = size.height < window.size.height;
    window.size = size;
    await fit(window);
    // The keyboard of a phone came up: what is written in stays in sight. Not waited for, as a page may be on its way.
    if (isLower) void window.page.evaluate(() => (document.activeElement as { scrollIntoViewIfNeeded?(): void } | null)?.scrollIntoViewIfNeeded?.()).catch(() => {});
    window.cast.again();
    tell(window.chatId, { type: 'windows' });
  }

  return {
    windowOf,
    mayTouch,
    has: (chatId: string, id: number): boolean => windows.get(id)?.chatId === chatId,
    used,
    keep,
    home,
    /** The rules alone, for who opens an address elsewhere. */
    mayOpen: rules.open,
    /** What has happened that the agent of this chat does not know yet. */
    takeNews(chatId: string): string[] {
      const unheard = news.get(chatId) ?? [];
      news.delete(chatId);
      return unheard;
    },
    /** Hears what changes for a chat until it is called again. */
    on(chatId: string, listener: (told: Told) => void): () => void {
      const all = listeners.get(chatId) ?? new Set();
      listeners.set(chatId, all.add(listener));
      return () => {
        all.delete(listener);
        if (all.size === 0) listeners.delete(chatId);
      };
    },
    lines: (chatId: string): Promise<WindowLine[]> => Promise.all(ofChat(chatId).map(lineOf)),
    line: lineOf,
    downloads: (chatId: string): DownloadLine[] =>
      [...downloads.values()].filter((one) => one.chatId === chatId).map(({ id, window, name, address }) => ({ id, window, name, address })),

    /** Opens an address in this window, or in a new one. */
    async open(chatId: string, address: string, by: Who, id?: number, size?: Size): Promise<Window> {
      const { projectId } = chatOf(chatId);
      const there = id === undefined ? null : windowOf(chatId, id);
      if (there && by === 'person') refuseHeld(there);
      // Also when the person types into a window of the agent, which sees whatever stands there.
      const verdict = await rules.open(address, { who: there?.by ?? by, projectId });
      if (!verdict.ok) {
        if (by === 'agent') noteRefused(chatId, verdict.refused);
        throw new Refusal(403, verdict.code, verdict.text, { refused: verdict.refused });
      }
      const window = there ?? (await newWindow(chatId, by));
      used(window);
      // Before the page is there: it may choose how it looks once, as it loads.
      if (size && size.phone !== window.size.phone) await resize(window, size);
      await go(window, verdict.url);
      return window;
    },
    async step(chatId: string, id: number, where: 'back' | 'forward' | 'reload' | 'stop'): Promise<void> {
      const window = windowOf(chatId, id);
      const { page, cdp } = window;
      refuseHeld(window);
      used(window);
      if (where === 'stop') return void (await cdp.send('Page.stopLoading'));
      const go = { back: () => page.goBack({ waitUntil: 'commit' }), forward: () => page.goForward({ waitUntil: 'commit' }), reload: () => page.reload({ waitUntil: 'commit' }) }[where];
      await go().catch(() => {});
    },
    close: (chatId: string, id: number) => close(windowOf(chatId, id)),
    /** Takes a window of the agent out of its hands, or gives it back. */
    take(chatId: string, id: number, taken: boolean): void {
      const window = windowOf(chatId, id);
      if (window.by !== 'agent' || window.taken === taken) return;
      window.taken = taken;
      if (taken) say(chatId, 'agent', 'taken', '', `The person has taken over window ${id}. Go on without it, or open another one with "beside".`);
      else say(chatId, 'agent', 'given', '', `The person gave window ${id} back. Look at it again before you go on.`);
      tell(chatId, { type: 'windows' });
    },
    /** What the agent does in a window, for whoever looks on. */
    agentDoes(window: Window, hand: AgentHand): void {
      window.hand = hand;
      tell(window.chatId, { type: 'windows' });
    },
    refused: (chatId: string): RefusedHost[] => [...(keptFrom.get(chatId)?.values() ?? [])],
    resize,
    under: ({ cdp }: Window, x: number, y: number): Promise<Thing | null> => thingAt(cdp, x, y),
    async pick(chatId: string, id: number, x: number, y: number): Promise<Picked | null> {
      const window = windowOf(chatId, id);
      used(window);
      const thing = await thingAt(window.cdp, x, y);
      if (!thing) return null;
      const part = seenPart(thing.place, window.size);
      const data = part && (await window.page.screenshot({ clip: part, type: 'png' }));
      const picture = data && (await keep(chatId, { name: 'picked.png', mime: 'image/png', data }));
      const address = window.page.url();
      return { thing, address, words: inWords(thing, address), picture };
    },
    /** With a yes the file goes into `downloads` of the project; answers where it is. */
    async answerDownload(chatId: string, id: string, yes: boolean): Promise<string | null> {
      const waiting = downloads.get(id);
      if (waiting?.chatId !== chatId) throw new Refusal(404, 'not-found', 'There is no such download. The browser may have been closed since.');
      downloads.delete(id);
      tell(chatId, { type: 'windows' });
      const { download, name, by } = waiting;
      if (!yes) {
        await download.cancel().catch(() => {});
        await download.delete().catch(() => {});
        return null;
      }
      const base = realpathSync(chatOf(chatId).folder);
      const place = path.join(base, 'downloads');
      mkdirSync(place, { recursive: true });
      if (realpathSync(place) !== place) throw new Refusal(409, 'elsewhere', 'The folder "downloads" of this project leads somewhere else. Nothing was saved.');
      const file = freeName(place, name);
      await download.saveAs(file).catch((error: Error) => {
        rmSync(file, { force: true });
        throw new Refusal(502, 'no-download', `The download did not come to its end: ${error.message.split('\n')[0]}`);
      });
      await download.delete().catch(() => {});
      say(chatId, by, 'saved', path.relative(base, file), `The download ${quoted(name)} is saved as ${file}.`);
      return file;
    },
    own,
    /** Opens a host for the agents of a project, or closes it again, also for what is connected now. */
    allow(projectId: string, host: string, yes: boolean): string[] {
      const name = hostOf(host);
      if (!name) throw new Refusal(400, 'not-understood', `${quoted(host)} is no host. Write one like nas.local or localhost:8080.`);
      const others = own(projectId).allowed.filter((one) => one !== name);
      const allowed = yes ? [...others, name] : others;
      setOwn(projectId, { allowed });
      if (!yes) void rooms.get(`agent ${projectId}`)?.then(({ proxy }) => proxy.cut(), () => {});
      for (const [chatId, its] of yes ? keptFrom : []) {
        // Without a port it opens every one of that computer.
        const opened = [...its.keys()].filter((one) => store.chats.get(chatId)?.projectId === projectId && (one === name || one.replace(/:\d+$/, '') === name));
        if (opened.length === 0) continue;
        for (const one of opened) its.delete(one);
        say(chatId, 'agent', 'allowed', name, `The person allowed ${quoted(name)} for this project. Try again.`);
        tell(chatId, { type: 'windows' });
      }
      return allowed;
    },
    /** Whether cookies and the like outlive the browser. A no also forgets those that were kept. */
    async keepCookies(projectId: string, keeps: boolean): Promise<void> {
      setOwn(projectId, { keeps });
      if (keeps) return;
      for (const who of ['agent', 'person'] as const) {
        rmSync(stateFile({ who, projectId }), { force: true });
        await (await rooms.get(`${who} ${projectId}`)?.catch(() => null))?.context.clearCookies();
      }
    },
    /** To be called when a chat is put away. */
    async leaveChat(chatId: string): Promise<void> {
      await Promise.all(ofChat(chatId).map(close));
      news.delete(chatId);
      keptFrom.delete(chatId);
    },
    /** Whether Chrome runs. */
    get isRunning() {
      return chrome !== null;
    },
    /** To be called before the core ends. */
    end: () => rest('stopping', 'CinderTrack is stopping or starting anew.'),
  };
}

/** The name, with a number behind it if there is such a file already. */
function freeName(folder: string, name: string): string {
  const { name: stem, ext } = path.parse(name);
  for (let n = 1; ; n++) {
    const file = path.join(folder, n === 1 ? name : `${stem} (${n})${ext}`);
    try {
      writeFileSync(file, '', { flag: 'wx' });
      return file;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
  }
}

const askedName = 'cindertrackAsked';
const wishes: Record<string, string> = { media: 'the camera or the microphone', screen: 'a picture of the screen', place: 'the place of this computer', notices: 'the right to send notices', window: 'a new window that nobody pressed for' };

/** Runs in every page before its own scripts. Chrome refuses by itself, but tells nobody that it was asked. */
function tellWishes(name: string): void {
  const tell = (window as unknown as Record<string, ((what: string) => void) | undefined>)[name];
  const open = window.open;
  window.open = function (...words) {
    const opened = open.apply(this, words);
    // One that is to know nothing of its opener comes back empty as well.
    if (!opened && !/no(opener|referrer)/.test(String(words[2]))) tell?.('window');
    return opened;
  };
  const listen = (owner: object | undefined, method: string, what: string) => {
    const known = owner && (owner as Record<string, unknown>)[method];
    if (typeof known !== 'function') return;
    (owner as Record<string, unknown>)[method] = function (this: unknown, ...words: unknown[]) {
      tell?.(what);
      return known.apply(this, words);
    };
  };
  listen(window.MediaDevices?.prototype, 'getUserMedia', 'media');
  listen(window.MediaDevices?.prototype, 'getDisplayMedia', 'screen');
  listen(window.Geolocation?.prototype, 'getCurrentPosition', 'place');
  listen(window.Geolocation?.prototype, 'watchPosition', 'place');
  listen(window.Notification, 'requestPermission', 'notices');
}
