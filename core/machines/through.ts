import type { WebSocket } from 'ws';
import type { Cursor } from '../../protocol/items.ts';
import { farId, idThere, machineOf } from '../../protocol/machines.ts';
import type { Action, ActionType, ClientFrame, ServerFrame } from '../../protocol/wire.ts';
import type { Listener } from '../live/line.ts';
import { readFrame } from './far-lists.ts';
import { mostFrame, type FarMachine } from './machine.ts';

/** What may be carried out later, as on a page that lost its line (`web/live/act.ts` has the reasons). */
const mayWait = new Set<ActionType>(['chat-begin', 'send', 'steer', 'name', 'pin', 'sleep', 'archive']);
/** Once it was sent it is asked for again until it is answered. The words of a message that was taken back come to the box only with the answer. */
const isSentAgain = ({ type }: Action) => mayWait.has(type) || type === 'queue-take-back';
const names = ['chatId', 'newChatId', 'projectId', 'goalId', 'surfaceId'] as const;
type Named = Partial<Record<(typeof names)[number], string>> & { goals?: { goalId: string }[]; again?: { goalId: string } | undefined };

/** The machines whose things this speaks of; null stands for this computer. */
const machinesIn = (what: Named) => new Set([...names.map((name) => what[name]), ...(what.goals ?? []).map(({ goalId }) => goalId), what.again?.goalId].flatMap((id) => (id === undefined ? [] : [machineOf(id)])));
/** The same, with the ids it has over there. */
function asThere<T extends Named>(what: T): T {
  const same = { ...what };
  for (const name of names) if (same[name] !== undefined) same[name] = idThere(same[name]);
  if (same.goals) same.goals = same.goals.map((goal) => ({ ...goal, goalId: idThere(goal.goalId) }));
  if (same.again) same.again = { ...same.again, goalId: idThere(same.again.goalId) };
  return same;
}

const write = (frame: ClientFrame | ServerFrame) => JSON.stringify(frame);
const longestWait = 30_000;

/**
 * What one page has open on one machine, over a line of its own. The machine counts what this page has seen, from its own store, so a break in the
 * middle leaves no gap and doubles nothing: the page's last cursor is said again, and what was asked for is asked again until it is answered.
 */
function createReach(machine: FarMachine, page: Listener) {
  const watched = new Map<string, { cursor: Cursor | null; wants: Set<string> }>();
  const surfaces = new Set<string>();
  /** By the id the page gave. All of them can be done twice without harm (`chats/act.ts`). */
  const asked = new Map<string, { action: Action; wasSent: boolean }>();
  let look: Extract<ClientFrame, { type: 'look' }> | null = null;
  let screen: { visible: boolean; chatId: string | null } = { visible: false, chatId: null };
  let socket: WebSocket | null = null;
  let isOpen = false;
  let wait = 1_000;
  let timer: NodeJS.Timeout | undefined;

  const say = (frame: ClientFrame) => void (isOpen && socket!.send(write(frame)));
  function sayAsked(id: string): void {
    if (!isOpen) return;
    const one = asked.get(id)!;
    one.wasSent = true;
    say({ type: 'do', id, action: one.action });
  }
  const isNeeded = () => watched.size + asked.size + surfaces.size > 0 || (look?.paths.length ?? 0) > 0;
  const watchFrames = (chatId: string, { cursor, wants }: { cursor: Cursor | null; wants: Set<string> }): ClientFrame[] => [
    { type: 'watch', chatId, after: cursor }, ...[...wants].map((itemId): ClientFrame => ({ type: 'row', chatId, itemId })),
  ];

  function open(): void {
    clearTimeout(timer);
    if (socket || !isNeeded() || !machine.isOn()) return;
    const mine = (socket = machine.lineTo('/live', mostFrame));
    mine.on('open', () => {
      isOpen = true;
      mine.send(write({ type: 'hello', token: machine.kept.token!, visible: screen.visible }));
      say({ type: 'visible', ...screen });
      for (const [chatId, one] of watched) for (const frame of watchFrames(chatId, one)) say(frame);
      for (const surfaceId of surfaces) say({ type: 'watch-surface', surfaceId, on: true });
      for (const id of asked.keys()) sayAsked(id);
      if (!look) return;
      say(look);
      // Nobody knows what happened while there was no line.
      if (look.paths.length > 0) page.send(write({ type: 'files-changed', projectId: farId(machine.id, look.projectId), paths: look.paths }));
    });
    mine.on('message', (data) => {
      wait = 1_000;
      const frame = readFrame(data.toString());
      if (frame === null) mine.terminate();
      else if (frame !== 'unknown') hear(frame);
    });
    // An error is always followed by a close.
    mine.on('error', () => {});
    mine.on('close', () => {
      if (mine !== socket) return;
      [socket, isOpen] = [null, false];
      refuseLate();
      // With the machine away, its coming back opens a new one.
      timer = setTimeout(open, wait);
      wait = Math.min(wait * 2, longestWait);
    });
  }

  function hear(frame: ServerFrame): void {
    switch (frame.type) {
      case 'rows': {
        const chat = watched.get(frame.chatId);
        if (!chat) return;
        chat.cursor = frame.cursor;
        for (const { itemId } of frame.items) chat.wants.delete(itemId);
        return page.send(write({ ...frame, chatId: farId(machine.id, frame.chatId) }));
      }
      case 'grow': {
        const chat = watched.get(frame.chatId);
        if (!chat) return;
        chat.cursor = frame.cursor;
        return page.send(write({ ...frame, chatId: farId(machine.id, frame.chatId) }));
      }
      case 'surface':
        if (surfaces.has(frame.surfaceId) && frame.body?.kind !== 'page') page.send(write({ ...frame, surfaceId: farId(machine.id, frame.surfaceId) }));
        return;
      case 'files-changed':
        if (frame.projectId === look?.projectId) page.send(write({ ...frame, projectId: farId(machine.id, frame.projectId) }));
        return;
      case 'did':
        // Only of what went there: a machine has no word in what another one or this computer was asked.
        if (asked.delete(frame.id)) page.send(write(frame));
        return;
      // The lists come over the machine's own line, once for all pages.
    }
  }

  const deaf = machine.onState(() => {
    if (machine.isOn()) {
      wait = 1_000;
      return open();
    }
    refuseLate();
  });

  /** As on a page whose line is away: what must not happen late is refused. */
  function refuseLate(): void {
    if (isOpen) return;
    for (const [id, { action, wasSent }] of asked) if (!isSentAgain(action) && (wasSent || !machine.isOn())) refuse(id);
  }

  /** What went out and was not answered may have been done all the same. */
  function refuse(id: string): void {
    const { name } = machine.kept;
    const error = asked.get(id)!.wasSent
      ? { code: 'cut-off', text: `The connection to ${name} broke before it answered. Look whether it was done, and do it again if not.` }
      : { code: 'machine-away', text: `${name} is out of reach. Nothing was done.` };
    asked.delete(id);
    page.send(write({ type: 'did', id, error }));
  }

  return {
    see(visible: boolean, chatId: string | null): void {
      screen = { visible, chatId };
      say({ type: 'visible', ...screen });
    },
    take(frame: ClientFrame): void {
      switch (frame.type) {
        case 'watch': {
          const chat = { cursor: frame.after, wants: new Set<string>() };
          watched.set(frame.chatId, chat);
          say(frame);
          break;
        }
        case 'unwatch':
          watched.delete(frame.chatId);
          say(frame);
          break;
        case 'row':
          watched.get(frame.chatId)?.wants.add(frame.itemId);
          say(frame);
          break;
        case 'look':
          look = frame;
          say(frame);
          break;
        case 'watch-surface':
          if (frame.on) surfaces.add(frame.surfaceId);
          else surfaces.delete(frame.surfaceId);
          say(frame);
          break;
        case 'do':
          asked.set(frame.id, { action: frame.action, wasSent: false });
          if (!machine.isOn() && !mayWait.has(frame.action.type)) return refuse(frame.id);
          sayAsked(frame.id);
          break;
      }
      open();
    },
    /** `isGone`: the machine was taken off, and nobody will ever answer. */
    close(isGone = false): void {
      deaf();
      clearTimeout(timer);
      const mine = socket;
      socket = null;
      mine?.close();
      if (isGone) for (const id of [...asked.keys()]) refuse(id);
    },
  };
}

export type Through = ReturnType<typeof createThrough>;

/** What pages say of things on other machines. A page that opens none costs nothing there. */
export function createThrough(find: (id: string) => FarMachine | null) {
  const pages = new Map<Listener, { screen: { visible: boolean; chatId: string | null }; reaches: Map<string, ReturnType<typeof createReach>> }>();

  const refuse = (page: Listener, frame: ClientFrame, code: string, text: string) => {
    if (frame.type === 'do') page.send(write({ type: 'did', id: frame.id, error: { code, text } }));
  };

  return {
    /** Whether this was of another machine, and is dealt with. */
    hear(page: Listener, frame: ClientFrame): boolean {
      if (frame.type === 'hello') return false;
      if (frame.type === 'visible') {
        const { visible, chatId } = frame;
        const known = pages.get(page);
        if (known) {
          known.screen = { visible, chatId };
          for (const [id, reach] of known.reaches) reach.see(...screenFor(id, known.screen));
        } else pages.set(page, { screen: { visible, chatId }, reaches: new Map() });
        return false;
      }
      const machines = machinesIn(frame.type === 'do' ? (frame.action as Named) : (frame as Named));
      const [id] = machines;
      if (machines.size === 0 || (machines.size === 1 && id === null)) return false;
      // Of a project whose agents run here.
      if (machines.size === 1 && find(id!)?.kept.way === 'ssh') return false;
      if (machines.size > 1) {
        refuse(page, frame, 'cannot', 'That would lead from one computer to another.');
        return true;
      }
      const machine = find(id!);
      if (!machine) {
        refuse(page, frame, 'not-found', 'There is no such machine any more.');
        return true;
      }
      const known = pages.get(page) ?? { screen: { visible: false, chatId: null }, reaches: new Map() };
      pages.set(page, known);
      let reach = known.reaches.get(machine.id);
      if (!reach) {
        reach = createReach(machine, page);
        reach.see(...screenFor(machine.id, known.screen));
        known.reaches.set(machine.id, reach);
      }
      reach.take(frame.type === 'do' ? { ...frame, action: asThere(frame.action as Named) as Action } : asThere(frame as Named) as ClientFrame);
      return true;
    },
    leave(page: Listener): void {
      for (const reach of pages.get(page)?.reaches.values() ?? []) reach.close();
      pages.delete(page);
    },
    /** A machine that is taken off. */
    drop(id: string): void {
      for (const { reaches } of pages.values()) {
        reaches.get(id)?.close(true);
        reaches.delete(id);
      }
    },
  };
}

/** A machine hears of its own chats only; what else is on the screen is not its business. */
function screenFor(machine: string, { visible, chatId }: { visible: boolean; chatId: string | null }): [boolean, string | null] {
  const isItsOwn = chatId !== null && machineOf(chatId) === machine;
  return [visible && isItsOwn, isItsOwn ? idThere(chatId) : null];
}
