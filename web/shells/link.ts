// The line of one window to one shell, and that to the list of all. Both come back by themselves.

import { machineOf } from '../../protocol/machines.ts';
import type { ShellAsk, ShellLine, ShellPlace, ShellTell } from '../../protocol/shells.ts';
import { isStale, lineToCore, proof } from '../live/key.ts';

/** `refused`: the shell is gone or this device is not signed in; the last `bye` says which. */
export type LinkState = 'connecting' | 'live' | 'away' | 'refused';

const firstWait = 250;
const longestWait = 10_000;
const opensWithin = 10_000;
/** Closed for a reason that another try does not change: signed out, no such shell, not understood. */
const isFinal = (code: number) => [4400, 4401, 4404].includes(code);
const pieceOf = 64 * 1024;

/** A line beside `/live` that comes back by itself; also for the pictures of the browser and the simulator. */
export function lineTo<Tell = ShellTell>(where: string, parts: { opened(socket: WebSocket): void; heard(tell: Tell): void; printed?(bytes: Uint8Array<ArrayBuffer>): void; away(isOver: boolean): void }) {
  let socket: WebSocket;
  let wait = firstWait;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let opening: ReturnType<typeof setTimeout> | undefined;
  let isDone = false;
  let isResting = false;

  function connect(): void {
    clearTimeout(timer);
    timer = undefined;
    const used = proof();
    const mine = lineToCore(where, used);
    socket = mine;
    mine.binaryType = 'arraybuffer';
    // On a network that swallows everything it would neither open nor close.
    clearTimeout(opening);
    opening = setTimeout(() => mine.close(), opensWithin);
    mine.addEventListener('open', () => {
      clearTimeout(opening);
      parts.opened(mine);
    });
    mine.addEventListener('message', ({ data }) => {
      wait = firstWait;
      if (typeof data !== 'string') return parts.printed?.(new Uint8Array(data));
      parts.heard(JSON.parse(data));
    });
    mine.addEventListener('close', async ({ code, reason }) => {
      if (isDone || isResting) return;
      // Turned away, but only because the core has begun anew, or nobody could say: then another line may be let in.
      const isOver = (isFinal(code) || reason === 'gone') && !(code === 4401 && (await isStale(used).catch(() => true)));
      if (isDone || isResting || mine !== socket) return;
      isDone = isOver;
      parts.away(isDone);
      if (isDone) return stopWatching();
      timer = setTimeout(connect, wait);
      wait = Math.min(wait * 2, longestWait);
    });
  }
  /** The network or the person is back: no reason to wait any longer. */
  const now = () => void (timer !== undefined && document.visibilityState === 'visible' && connect());
  function stopWatching(): void {
    window.removeEventListener('online', now);
    document.removeEventListener('visibilitychange', now);
  }
  window.addEventListener('online', now);
  document.addEventListener('visibilitychange', now);
  connect();

  return {
    say: (data: string | Uint8Array<ArrayBuffer>): void => void (socket.readyState === WebSocket.OPEN && socket.send(data)),
    /** Nobody looks for a while: the line is let go, and then taken up again. */
    rest(is: boolean): void {
      if (isDone || is === isResting) return;
      isResting = is;
      if (!is) return connect();
      clearTimeout(timer);
      clearTimeout(opening);
      timer = undefined;
      socket.close();
    },
    close(): void {
      isDone = true;
      clearTimeout(timer);
      clearTimeout(opening);
      stopWatching();
      socket.close();
    },
  };
}

const join = (after: ShellPlace | null, led = false) => JSON.stringify({ type: 'join', after, led } satisfies ShellAsk);

/** How long keys wait for a terminal just opened, and for a line that broke. Later they would hit what nobody looks at any more. */
const firstJoinWithin = 10_000;
const breakWithin = 2_000;

/** `state` is `away` from the moment on when keys are no longer kept. `clock`: one that goes on while the computer sleeps. */
export function linkTo(id: string, parts: { hear(tell: ShellTell): void; /** `at`: the place behind these bytes. */ print(bytes: Uint8Array, at: number): void; state(state: LinkState): void }, clock: () => number = Date.now) {
  let place: ShellPlace | null = null;
  let isLive = false;
  let led = false;
  /** Typed while nobody could take it, and until when that is kept. */
  let early: Uint8Array<ArrayBuffer>[] = [];
  let until = Infinity;
  let late: ReturnType<typeof setTimeout> | undefined;
  let isOver = false;

  function keepFor(time: number): void {
    if (clock() + time >= until) return;
    until = clock() + time;
    clearTimeout(late);
    late = setTimeout(() => {
      until = -Infinity;
      early = [];
      parts.state('away');
    }, time);
  }

  parts.state('connecting');
  keepFor(firstJoinWithin);
  const line = lineTo(machineOf(id) === null ? `/shells/${id}` : `/live/shells?shell=${id}`, {
    opened: (socket) => socket.send(join(place, led)),
    heard(tell) {
      if (tell.type === 'joined') {
        const isWanted = clock() <= until && (place === null || place.run === tell.run);
        place = { run: tell.run, at: tell.at };
        isLive = true;
        until = Infinity;
        clearTimeout(late);
        parts.state('live');
        parts.hear(tell);
        if (isWanted) for (const bytes of early) line.say(bytes);
        early = [];
        return;
      }
      if (tell.type === 'size') led = tell.leads;
      parts.hear(tell);
    },
    printed(bytes) {
      place!.at += bytes.length;
      parts.print(bytes, place!.at);
    },
    away(isForGood) {
      isLive = false;
      if (!isForGood) return keepFor(breakWithin);
      isOver = true;
      clearTimeout(late);
      parts.state('refused');
    },
  });

  return {
    /** Keys. What was sent on a line that broke is not sent again: it may have arrived. */
    type(keys: string | Uint8Array<ArrayBuffer>): void {
      const bytes = typeof keys === 'string' ? new TextEncoder().encode(keys) : keys;
      for (let from = 0; from < bytes.length; from += pieceOf) {
        const piece = bytes.slice(from, from + pieceOf);
        if (isLive) line.say(piece);
        else if (clock() <= until) early.push(piece);
      }
    },
    /** Words are not kept while the line is away. */
    say: (ask: ShellAsk): void => void (isLive && line.say(JSON.stringify(ask))),
    /** Nobody sees this window: it leads no size and has read nothing. What was printed meanwhile comes when it is seen again. */
    rest(is: boolean): void {
      if (isOver) return;
      isLive = false;
      clearTimeout(late);
      early = [];
      until = is ? -Infinity : Infinity;
      if (!is) keepFor(firstJoinWithin);
      line.rest(is);
    },
    close(): void {
      isOver = true;
      clearTimeout(late);
      line.close();
    },
  };
}

/** Tells the list of all shells of a machine, null for this one, now and at every change. Gives back what ends it. */
export function watchShells(machine: string | null, tell: (shells: ShellLine[]) => void): () => void {
  return lineTo(machine === null ? '/shells' : `/live/shells?machine=${machine}`, {
    opened: (socket) => socket.send(join(null)),
    heard: (said) => void (said.type === 'shells' && tell(said.shells)),
    away: () => {},
  }).close;
}
