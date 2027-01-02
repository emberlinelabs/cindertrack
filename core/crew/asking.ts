import type { AgentOptions } from '../../protocol/commands.ts';
import type { Answer as Given, Ask } from '../../protocol/events.ts';
import type { Way } from '../../protocol/goals.ts';
import { newId } from '../../protocol/ids.ts';
import { idBeside } from '../../protocol/machines.ts';
import { order } from '../../protocol/orders.ts';
import type { Answer } from '../agent-tools/tools.ts';
import { takeAnswer } from '../chats/own-ask.ts';
import type { Queue } from '../chats/queue.ts';
import { refuse } from '../chats/refuse.ts';
import { lookedAtAnew } from '../chats/start.ts';
import type { Settings } from '../settings.ts';
import type { Chat } from '../store/chats.ts';
import type { HelperRow } from '../store/helpers.ts';
import type { Store } from '../store/open.ts';
import { wordsIn } from '../words/words.ts';
import { narrower } from './choose.ts';

type Delegation = Way['delegation'];

/** These helpers and those of one more agent; null: it is among them. Whoever has any has those of the chat's own agent too. */
export function widened(now: Delegation, own: string, wanted: string): Delegation | null {
  if (now.how === 'any') return null;
  const has = now.how === 'chosen' ? now.providers : now.how === 'same' ? [{ adapter: own, upTo: null }] : [];
  if (has.some(({ adapter }) => adapter === wanted)) return null;
  if (wanted === own && has.length === 0) return { ...now, how: 'same' };
  return { ...now, how: 'chosen', providers: [...(has.length > 0 ? has : [{ adapter: own, upTo: null }]), { adapter: wanted, upTo: null }] };
}

const askPrefix = 'app:helpers:';
export const isAboutHelpers = (askId: string): boolean => askId.startsWith(askPrefix);

/** A helper that may not begin yet. */
export interface Wanted {
  /** Of its chat to be. */
  id: string;
  chosen: { adapter: string; options: AgentOptions };
  /** Its agent, model and effort, for the person. */
  who: string;
  name: string;
  its: Pick<HelperRow, 'role' | 'goalId' | 'ownFolder' | 'task' | 'asked' | 'askedIn'>;
}
/** In a row of the settings of the chat. */
interface Kept {
  askId: string | null;
  wanted: Wanted[];
  refusedAt: number | null;
}
const keptAs = 'helpers-wanted';

export interface AskingPorts {
  store: Store;
  settings: Settings;
  now(): number;
  language(): string;
  follow: Queue['follow'];
  /** Within a transaction. */
  begin(parent: Chat, wanted: Wanted): void;
}

/**
 * An agent wants helpers its chat may not have. The person is asked once for all it wants, and with their yes the chat gets another level and the
 * helpers begin by themselves, whether the turn that asked for them still runs or not.
 */
export function askingOn({ store, settings, now, language, follow, begin }: AskingPorts) {
  const keptOf = (chatId: string): Kept => (store.settings.get(chatId, keptAs) as Kept | null) ?? { askId: null, wanted: [], refusedAt: null };
  const keep = (chatId: string, kept: Kept | null) => store.settings.set(chatId, keptAs, kept);

  function question({ id, projectId }: Chat, wanted: Wanted[]): Ask {
    const say = wordsIn(language());
    const { how } = settings.helpersOf(id, projectId);
    const isFrugal = settings.ofChat(id, projectId).level === 'saver';
    const what = wanted.map(({ name, who }) => `- ${name}: ${who}`).join('\n');
    const why = how !== 'off' ? say('helpers.notThese') : isFrugal ? say('helpers.frugal') : say('helpers.off');
    // The card is written anew with each further helper. A press meant for fewer has the id of the card it was made on, and allows none of them.
    const options = [{ id: `yes-${wanted.length}`, label: how === 'off' && isFrugal ? say('helpers.toBalanced') : say('helpers.allow') }, { id: 'no', label: say('helpers.alone') }];
    return { kind: 'question', from: 'app', questions: [{ id: 'go', text: `${say('helpers.wants', { count: wanted.length })}\n${what}\n\n${why}`, options, many: false, free: false }] };
  }

  const isRefused = (id: string, { refusedAt }: Kept) => refusedAt !== null && !store.personSince(id, refusedAt);
  const stands = (id: string, { askId }: Kept) => askId !== null && store.asks.get(id, askId)?.state === 'open';

  return {
    /** The person has said no and nothing since, or is being asked: then that counts, whatever the chat may do by now. */
    isHeld(id: string): boolean {
      const kept = keptOf(id);
      return isRefused(id, kept) || stands(id, kept);
    },
    /** Within a transaction. */
    ask(parent: Chat, wishes: Omit<Wanted, 'id'>[]): Answer {
      const { id } = parent;
      const kept = keptOf(id);
      const { askId, wanted } = kept;
      if (isRefused(id, kept)) return { ok: false, text: 'The person does not want other agents to work here. Do this work yourself.' };
      const isOpen = stands(id, kept);
      const before = isOpen ? wanted : [];
      const known = before.filter(({ its }) => wishes.some((wish) => its.asked === wish.its.asked && its.askedIn === wish.its.askedIn));
      const all = known.length > 0 ? known : wishes.map((wish) => ({ ...wish, id: idBeside(id, newId()) }));
      if (known.length === 0) {
        const next = { askId: isOpen ? askId! : `${askPrefix}${newId()}`, wanted: [...before, ...all], refusedAt: null };
        store.asks.put(id, next.askId, question(parent, next.wanted), now());
        keep(id, next);
      }
      return { ok: true, text: `${all.map((one) => `"${one.name}" (${one.id})`).join(', ')} ${all.length === 1 ? 'has not begun: the person is asked first. If they agree it begins by itself, and its end comes' : 'have not begun: the person is asked first. If they agree they begin by themselves, and each end comes'} to you as a message. Hand over what else there is, then end your turn. Do not do this work yourself meanwhile, and start no agent from your shell.` };
    },
    /** What the person says to it. */
    answer(chatId: string, askId: string, given: Given, by: string): void {
      const [picked] = given.kind === 'replies' ? (given.replies.go?.options ?? []) : [];
      if (picked === undefined) refuse('wrong-answer', 'This is no answer to that question.');
      const ask = store.asks.get(chatId, askId);
      if (ask?.state === 'open' && !(ask.ask.kind === 'question' && ask.ask.questions[0]?.options.some(({ id }) => id === picked))) refuse('ask-gone', 'This is not asked any more.');
      store.inOne(() => {
        if (!takeAnswer(store, chatId, askId, given, by, now())) return;
        const { wanted } = keptOf(chatId);
        if (picked === 'no') {
          keep(chatId, { askId: null, wanted: [], refusedAt: now() });
          return follow(chatId, { id: newId(), text: order('noHelpers'), files: [], from: 'app' });
        }
        keep(chatId, null);
        const chat = store.chats.get(chatId)!;
        const had = settings.helpersOf(chatId, chat.projectId);
        settings.allowHelpers(chatId, chat.projectId, wanted.reduce((all, { chosen }) => widened(all, chat.adapter, chosen.adapter) ?? all, had));
        // The agent's own helpers and the other tools for them come with its next process.
        if (had.how === 'off') store.chats.change(chatId, { start: lookedAtAnew(chat.start), runStale: !chat.runOver });
        for (const { chosen, its, ...one } of wanted) {
          const isOver = its.goalId !== null && store.goals.get(its.goalId)!.endedAt !== null;
          // Nobody needs a look at what has landed or was dropped.
          if (isOver && its.role) continue;
          const permission = narrower(chat.options.permission, chosen.options.permission);
          begin(chat, { ...one, chosen: { ...chosen, options: { ...chosen.options, permission } }, its: { ...its, goalId: isOver ? null : its.goalId } });
        }
      });
    },
  };
}
