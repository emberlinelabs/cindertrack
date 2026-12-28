import { newId } from '../../protocol/ids.ts';
import { said } from '../words/words.ts';
import type { Action, ClientFrame, ServerFrame, Stand } from '../../protocol/wire.ts';
import type { MessageAction } from './waiting.ts';

/**
 * `new`: not connected since the page opened. `away` counts from the moment the line was lost. `trying`: a try somebody waits for is under way,
 * 'first' as long as none has failed since the line was lost. Null: it has failed or takes too long, and more go by themselves without a word.
 */
export type LineState = { is: 'new' | 'on' | 'signed-out' } | { is: 'away'; since: number; trying: 'first' | 'again' | null };

export interface Reason {
  code: string;
  text: string;
}
export class Refused extends Error {
  code: string;
  /** What else the core said, such as the line of a file. */
  more: Record<string, unknown>;
  constructor({ code, text, ...more }: Reason) {
    super(said(text));
    this.code = code;
    this.more = more;
  }
}

/** For whoever asks while nobody answers: the browser itself only says "Failed to fetch", each in its own words. */
export const noLine = { code: 'away', text: 'There is no connection to CinderTrack. Try again when it is back.' };

/** With `error`: a message the core refused, kept until the person sends it anew or drops it. */
export interface Unanswered {
  id: string;
  action: Action;
  error?: Reason;
}
/** `at`: their order, over all windows. `wasSent`: a line has carried it, and perhaps to its end. */
type Kept = Unanswered & { at: number; wasSent: boolean };

const waits = [500, 1000, 2000, 4000, 8000];
const opensWithin = 10_000;
/** The network of a phone that has just woken often swallows the first try, and the next one goes through. */
const firstOpensWithin = 4000;
/** A press that is refused at once would otherwise seem to do nothing. */
const triesAtLeast = 500;
/** The lists begin with one frame that a very slow line may take a while for. */
const greetsWithin = 30_000;
/** The core gives a silent line up after 30 to 60 seconds, and a phone that slept is not told. */
const deadAfter = 30_000;
const handEvery = 60_000;
const storedAs = 'cindertrack.unanswered.';
const handSigns = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart'];

const takenBack = () => new Refused({ code: 'taken-back', text: '' });
const messageOf = (action: Action) => ('message' in action ? action.message : null);
const isVisible = () => document.visibilityState === 'visible';

export type Connection = ReturnType<typeof createConnection>;

/** The one line to the core. It heals itself, and what makes sense later is sent again until it is answered. */
export function createConnection(parts: {
  open(): WebSocket;
  /** Turned away: has the core only begun anew since `open`, so that another line may be let in? Rejects when nobody answers. */
  isStale(): Promise<boolean>;
  hear(frame: ServerFrame): void;
  /** How far this page has been told, if it still has the lists of that. */
  known(): Stand | undefined;
  /** What a new line has to be told after `hello`. */
  again(): ClientFrame[];
  changed(state: LineState): void;
  /** Also for actions of before a reload, which nobody waits for any more. */
  answered(action: Action, error?: Reason): void;
  /** Whether this still makes sense over a later line. */
  isSentAgain(action: Action): boolean;
  /** Another window has got the answer to this message, or taken it away. */
  gone(message: MessageAction): void;
  /** False: this browser is another person's by now, and nothing of this page may go out any more. */
  isStillOurs(): boolean;
  /** The page was put away, or is looked at again. */
  sight(isSeen: boolean): void;
  /** Holds the first line back: until it is known which core is there, no proof fits. */
  ready?: Promise<unknown>;
  /** Outlives the page: a phone ends an app that is not looked at without a word. */
  storage: Storage;
}) {
  const { open, isStale, known, hear, again, changed, answered, isSentAgain, gone, isStillOurs, sight, ready, storage } = parts;
  let state: LineState = { is: 'new' };
  let socket: WebSocket | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let patience: ReturnType<typeof setTimeout> | undefined;
  let tries = 0;
  let shown: string | null = null;
  let saidVisibleAt = 0;
  let hiddenAt = isVisible() ? null : Date.now();
  let unanswered = readStored();
  let lastAt = 0;
  const promises = new Map<string, { resolve(): void; reject(error: Refused): void }>();
  const ends = new AbortController();

  function become(next: LineState): void {
    if (next.is === 'away' && state.is === 'away' ? next.trying === state.trying : next.is === state.is) return;
    state = next;
    if (next.is === 'away' && next.trying) waitFor(firstOpensWithin);
    else clearTimeout(patience);
    changed(next);
  }
  const awaySince = () => (state.is === 'away' ? state.since : Date.now());

  /** So long somebody waits before they hear that there is no connection. The try itself may go on. */
  function waitFor(time: number): void {
    clearTimeout(patience);
    patience = setTimeout(() => become({ is: 'away', since: awaySince(), trying: null }), time);
  }

  function send(frame: ClientFrame): void {
    if (socket?.readyState === 1) socket.send(JSON.stringify(frame));
  }

  function sayVisible(): void {
    if (isVisible()) saidVisibleAt = Date.now();
    send({ type: 'visible', visible: isVisible(), chatId: shown });
  }

  /** With the line went the moment these were meant for, and the answer whether it was in time. */
  function giveUp(): void {
    for (const { id, action } of unanswered.filter(({ action }) => !isSentAgain(action)))
      settle(id, { code: 'cut-off', text: 'The connection broke before CinderTrack answered. Look whether it was done, and do it again if not.' });
  }

  function connect(): void {
    clearTimeout(timer);
    if (!isStillOurs()) return;
    giveUp();
    const before = socket;
    const mine = (socket = open());
    before?.close();
    if (state.is === 'on') become({ is: 'away', since: Date.now(), trying: 'first' });
    timer = setTimeout(() => lost(mine), tries === 0 ? firstOpensWithin : opensWithin);
    mine.onopen = () => {
      if (mine !== socket) return;
      clearTimeout(timer);
      timer = setTimeout(() => lost(mine), greetsWithin);
      if (state.is === 'new' || (state.is === 'away' && state.trying)) waitFor(opensWithin);
      send({ type: 'hello', token: '', visible: isVisible(), known: known(), opens: true });
      sayVisible();
      for (const frame of again()) send(frame);
      for (const one of unanswered) {
        if (one.error) continue;
        if (!one.wasSent) keep(Object.assign(one, { wasSent: true }));
        send({ type: 'do', id: one.id, action: one.action });
      }
    };
    mine.onmessage = ({ data }) => {
      if (mine === socket) take(JSON.parse(data));
    };
    // An error is always followed by a close.
    mine.onclose = () => lost(mine);
  }

  /** Somebody looks or presses, or the network is back: what failed before says nothing about now. */
  function connectNow(): void {
    tries = 0;
    if (state.is === 'away') become({ ...state, trying: state.trying ?? 'again' });
    // Also when it was waited for already: a phone that slept has let that time pass.
    if (state.is !== 'signed-out') waitFor(firstOpensWithin);
    connect();
  }

  function connectLater(): void {
    if (state.is === 'away' && state.trying === 'again') waitFor(triesAtLeast);
    else become({ is: 'away', since: awaySince(), trying: state.is === 'on' ? 'first' : null });
    giveUp();
    timer = setTimeout(connect, waits[Math.min(tries++, waits.length - 1)]);
  }

  function lost(mine: WebSocket): void {
    if (mine !== socket) return;
    socket = null;
    clearTimeout(timer);
    mine.close();
    if (state.is !== 'signed-out') connectLater();
  }

  function take(frame: ServerFrame): void {
    if (frame.type === 'did') return settle(frame.id, frame.error);
    if (frame.type === 'bye') {
      if (frame.error.code === 'signed-out') void refused();
      return;
    }
    hear(frame);
    // The first ones on a line are the answer to `hello`.
    if (frame.type !== 'lists' || state.is === 'on') return;
    clearTimeout(timer);
    tries = 0;
    become({ is: 'on' });
  }

  async function refused(): Promise<void> {
    const mine = socket;
    socket = null;
    clearTimeout(timer);
    mine?.close();
    const another = await isStale().catch(() => null);
    // Something else has begun a line meanwhile, or nobody wants one any more.
    if (socket || ends.signal.aborted) return;
    if (another === false) return turnedAway();
    if (another) return connect();
    connectLater();
  }

  function turnedAway(): void {
    // The next person at this browser must not send them.
    for (const { id } of unanswered) forget(id);
    unanswered = [];
    for (const { reject } of promises.values()) reject(new Refused({ code: 'signed-out', text: 'This device was signed out.' }));
    promises.clear();
    become({ is: 'signed-out' });
  }

  function settle(id: string, error?: Reason): void {
    const entry = unanswered.find((one) => one.id === id);
    if (!entry) return;
    if (error && messageOf(entry.action)) keep(Object.assign(entry, { error }));
    else takeOut((one) => one === entry);
    answered(entry.action, error);
    const promise = promises.get(id);
    promises.delete(id);
    if (error) promise?.reject(new Refused(error));
    else promise?.resolve();
  }

  function takeOut(which: (one: Kept) => boolean): void {
    for (const one of unanswered.filter(which)) forget(one.id);
    unanswered = unanswered.filter((one) => !which(one));
  }
  const drop = (messageId: string): void => takeOut(({ action, error }) => error !== undefined && messageOf(action)?.id === messageId);

  function takeUnsent(messageId: string): boolean {
    const entry = unanswered.find(({ action, error, wasSent }) => !error && !wasSent && messageOf(action)?.id === messageId);
    // Another window may have sent it meanwhile.
    if (!entry || readStored().find(({ id }) => id === entry.id)?.wasSent) return false;
    takeOut((one) => one === entry);
    promises.get(entry.id)?.reject(takenBack());
    promises.delete(entry.id);
    return true;
  }

  /** Only what a person wrote. Each has a name of its own, so that two windows do not write over each other. */
  function keep(entry: Kept): void {
    if (!messageOf(entry.action)) return;
    try {
      storage.setItem(storedAs + entry.id, JSON.stringify(entry));
    } catch {
      // Full or forbidden: then it lives as long as the page.
    }
  }
  function forget(id: string): void {
    try {
      storage.removeItem(storedAs + id);
    } catch {
      // Then it was never kept.
    }
  }
  function readStored(): Kept[] {
    const names: string[] = [];
    try {
      for (let at = 0; at < storage.length; at++) names.push(storage.key(at)!);
    } catch {
      // Forbidden: then there is nothing.
    }
    return names.filter((name) => name.startsWith(storedAs)).flatMap((name): Kept[] => {
      try {
        return [JSON.parse(storage.getItem(name)!)];
      } catch {
        return [];
      }
    }).sort((a, b) => a.at - b.at);
  }

  function on(target: EventTarget, names: string[], work: (event: Event) => void): void {
    for (const name of names) target.addEventListener(name, work, { signal: ends.signal, passive: true });
  }
  on(document, ['visibilitychange'], () => {
    if (!isVisible()) {
      hiddenAt = Date.now();
      sight(false);
      return sayVisible();
    }
    const wasHidden = hiddenAt === null ? 0 : Date.now() - hiddenAt;
    hiddenAt = null;
    if (!socket || state.is === 'away' || wasHidden >= deadAfter) connectNow();
    else sayVisible();
    sight(true);
  });
  on(window, ['online'], connectNow);
  on(window, ['focus'], () => {
    if (!socket || (state.is === 'away' && !state.trying)) connectNow();
  });
  // Taken out of the browser's store of pages: its line was cut when it went in.
  on(window, ['pageshow'], (event) => {
    if ((event as PageTransitionEvent).persisted) connectNow();
  });
  // Another window had the same message from before, and has brought it to its end.
  on(window, ['storage'], (event) => {
    const { key, newValue, oldValue } = event as StorageEvent;
    const entry = newValue === null && unanswered.find(({ id }) => storedAs + id === key);
    if (!entry) return;
    takeOut((one) => one === entry);
    gone(entry.action as MessageAction);
    // No line had carried it, or it was refused: then the other one has taken it away.
    const last = oldValue ? (JSON.parse(oldValue) as Kept) : null;
    if (last && (!last.wasSent || last.error)) promises.get(entry.id)?.reject(takenBack());
    else promises.get(entry.id)?.resolve();
    promises.delete(entry.id);
  });
  on(window, handSigns, () => {
    if (isVisible() && Date.now() - saidVisibleAt >= handEvery) sayVisible();
  });

  waitFor(firstOpensWithin);
  // Without a try there was nothing yet that will try again by itself.
  if (ready) void ready.finally(() => {
    if (socket || ends.signal.aborted || state.is === 'signed-out' || tries > 0) return;
    if (state.is === 'new') waitFor(firstOpensWithin);
    connect();
  }).catch(() => {});
  else connect();

  return {
    send,
    /** Anew and at once, for a page that has just been let in. */
    connect: connectNow,
    unanswered: (): readonly Unanswered[] => unanswered,
    /** Settles when the core has answered, however many lines that takes, or when the line goes for what is not sent again. */
    do(action: Action): Promise<void> {
      const id = newId();
      const message = messageOf(action);
      if (message) drop(message.id);
      const entry = { id, action, at: (lastAt = Math.max(Date.now(), lastAt + 1)), wasSent: socket?.readyState === 1 };
      unanswered = [...unanswered, entry];
      // On the disk before it is shown or sent.
      keep(entry);
      send({ type: 'do', id, action });
      return new Promise((resolve, reject) => promises.set(id, { resolve, reject }));
    },
    /** Takes a refused message away. */
    drop,
    /** Takes a message away that no line has carried. False: one has. */
    takeUnsent,
    /** The chat on the screen, null for none. */
    show(chatId: string | null): void {
      shown = chatId;
      sayVisible();
    },
    close(): void {
      ends.abort();
      clearTimeout(timer);
      clearTimeout(patience);
      const mine = socket;
      socket = null;
      mine?.close();
    },
  };
}
