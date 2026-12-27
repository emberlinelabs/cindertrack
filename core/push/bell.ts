import { z } from 'zod';
import type { Item } from '../../protocol/items.ts';
import { allRings, RingsForSchema } from '../../protocol/rings.ts';
import type { Lists, Ports, Which } from '../live/ports.ts';
import type { Screen } from '../ws.ts';
import type { Sender } from './send.ts';
import { listenForNews } from './news.ts';
import { gather, look, MatterSchema, type Matter } from './when.ts';
import { languageIn } from '../words/words.ts';
import { badgeOf, isMuted, ringFor, ringForMany, ringWith, type Manner, type Ring } from './words.ts';

const KeptSchema = z.object({ waiting: z.array(MatterSchema), known: z.array(z.string()) });
/** Enough for every question that is open; older ones never come again. */
const mostKnown = 500;

/** What another part of the core has to tell a person. A newer one with the same tag takes its place. */
export interface Word {
  tag: string;
  title: string;
  body: string;
  /** What a tap opens; null: the list. */
  chatId: string | null;
}

export type Bell = ReturnType<typeof createBell>;

/** Listens to what changes, asks `when.ts`, and rings. What waits to ring is kept in the settings, so that a restart loses none. */
export function createBell(parts: { ports: Ports; screens(): Screen[]; sender: Pick<Sender, 'send'> }) {
  const { ports, screens, sender } = parts;
  const { settings } = ports;

  const kept = KeptSchema.safeParse(settings.get('push-matters')).data ?? { waiting: [], known: [] };
  /** By tag: newer news of a matter takes the place of older. */
  const waiting = new Map(kept.waiting.map((matter) => [matter.tag, matter]));
  const known = new Set(kept.known);
  const idsIn = (name: string) => new Set(z.array(z.string()).safeParse(settings.get(name)).data);
  /** Chats that ring when they are done: the next time only, and each time. */
  const once = idsIn('push-when-done');
  const always = idsIn('push-always-done');
  let rang: number[] = [];
  let timer: NodeJS.Timeout | undefined;

  const stop = listenForNews({
    ports,
    wantsDone: (chatId) => ringsFor().done || once.has(chatId) || always.has(chatId),
    hear(all) {
      const its = ringsFor();
      // What was wished for one chat rings also where nothing of its kind does.
      const found = all.filter((matter) => !known.has(matter.key) && (matter.kind === 'done' || its[matter.kind === 'limit' ? 'failed' : matter.kind]));
      if (found.length === 0) return;
      for (const matter of found) {
        known.add(matter.key);
        waiting.set(matter.tag, matter);
      }
      for (const key of [...known].slice(0, -mostKnown)) known.delete(key);
      keep();
    },
    ended: forget,
  });
  arm();

  function keep(): void {
    settings.set('push-matters', { waiting: [...waiting.values()], known: [...known] });
    arm();
  }

  function arm(): void {
    clearTimeout(timer);
    if (waiting.size === 0) return;
    const next = Math.min(...[...waiting.values()].map(({ due }) => due));
    timer = setTimeout(ringWhatIsDue, Math.max(0, next - Date.now()));
  }

  function ringWhenDone(chatId: string, how: 'once' | 'always' | null): void {
    for (const [some, name, wanted] of [[once, 'push-when-done', how === 'once'], [always, 'push-always-done', how === 'always']] as const) {
      if (some.has(chatId) === wanted) continue;
      if (wanted) some.add(chatId);
      else some.delete(chatId);
      settings.set(name, [...some]);
    }
  }
  /** It has rung, or a person has ended the turn: what was wished for once is over. */
  function forget(chatId: string): void {
    if (once.has(chatId)) ringWhenDone(chatId, null);
  }

  function ringWhatIsDue(): void {
    const now = Date.now();
    const due = [...waiting.values()].filter((matter) => matter.due <= now);
    try {
      const all = ports.lists();
      const ringing: Matter[] = [];
      for (const matter of due) {
        const next = look(matter, { ...linesOf(matter, all), screens: screens() }, now);
        if (matter.kind === 'done' && next.do !== 'drop') forget(matter.chatId);
        if (next.do === 'wait') waiting.set(matter.tag, next.matter);
        else waiting.delete(matter.tag);
        if (next.do === 'ring') ringing.push(matter);
      }
      // One ring is enough for a chat whose goal has news in the same moment.
      const alone = ringing.filter(({ kind, chatId }) => kind !== 'done' || !ringing.some((other) => other.kind !== 'done' && other.chatId === chatId));
      const { rings, later } = gather(alone, rang, now);
      if (later) for (const matter of alone) waiting.set(matter.tag, { ...matter, due: later });
      for (const matters of rings) ring(matters, all);
    } catch (error) {
      // Better one ring too many than a question nobody hears of.
      console.error('What waits to ring could not be looked at:', error);
      for (const { tag } of due) waiting.delete(tag);
      if (due.length > 0) send(ringForMany(due.length, 0, { ...manner(), hidden: true }), due);
    }
    try {
      keep();
    } catch (error) {
      console.error('What waits to ring could not be written down:', error);
      arm();
    }
  }

  const linesOf = ({ chatId, goalId }: Matter, { chats, goals }: Pick<Lists, 'chats' | 'goals'>) => {
    const chat = chats.find(({ id }) => id === chatId) ?? null;
    return { chat, goal: goals.find((goal) => goal.id === goalId) ?? null, isMuted: isMuted(chat, chats) };
  };

  function ring(matters: Matter[], all: Lists): void {
    const badge = badgeOf(all.chats, Date.now());
    const [first] = matters as [Matter];
    if (matters.length > 1) return send(ringForMany(new Set(matters.map(({ chatId }) => chatId)).size, badge, manner()), matters);
    const limitEnds = first.kind === 'limit' ? ports.limitEnds(first.chatId) : null;
    const about = first.kind === 'asks' && !first.goalId && !manner().hidden ? questionOf(first.chatId) : null;
    send({ ...ringFor(first, { ...linesOf(first, all), limitEnds, badge }, manner()), ...(about && { about }) }, matters);
  }

  /** The oldest open question of a chat, without pictures. */
  function questionOf(chatId: string): Item | null {
    const row = ports.olderRows(chatId, null, 1)?.items.find((item) => item.kind === 'ask' && item.body.state === 'open');
    if (row?.kind !== 'ask') return null;
    const { pictures: _, ...ask } = row.body.ask as typeof row.body.ask & { pictures?: unknown };
    return { ...row, body: { ...row.body, ask: ask as typeof row.body.ask } };
  }

  function send(ring: Ring, matters: Matter[]): void {
    rang = [...rang.filter((time) => Date.now() - time < 60_000), Date.now()];
    const urgent = matters.some(({ kind }) => kind === 'asks');
    sender.send(ring, { urgent, stands: () => matters.some(stillStands) }).catch((error) => console.error('A ring could not be sent:', error));
  }

  /** For a second try: whether anybody still has to hear of it. */
  function stillStands(matter: Matter): boolean {
    const which: Which = { projects: [], chats: [matter.chatId], goals: matter.goalId ? [matter.goalId] : [], surfaces: [] };
    return look({ ...matter, waits: true, due: Date.now() }, { ...linesOf(matter, ports.lists(which)), screens: [] }, Date.now()).do === 'ring';
  }

  const ringsFor = () => RingsForSchema.catch(allRings).parse(settings.get('rings-for') ?? allRings);
  const keptManner = () => (settings.get('push-manner') ?? {}) as Partial<Manner>;
  const manner = (): Manner => ({ language: languageIn(settings.get), hidden: keptManner().hidden === true });

  return {
    manner,
    whenDone: (): string[] => [...once, ...always],
    alwaysDone: (): string[] => [...always],
    ringWhenDone,
    badge: (): number => badgeOf(ports.lists().chats, Date.now()),
    /** Rings at once, for what is no news of a chat or a goal. */
    tell({ tag, title, body, chatId }: Word): void {
      const ring = ringWith(title, body, { tag, chatId, badge: badgeOf(ports.lists().chats, Date.now()) }, manner());
      sender.send(ring, { urgent: false, stands: () => true }).catch((error) => console.error('A ring could not be sent:', error));
    },
    close(): void {
      stop();
      clearTimeout(timer);
    },
  };
}
