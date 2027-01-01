import type { Outgoing } from '../../protocol/commands.ts';
import type { AgentEvent } from '../../protocol/events.ts';
import { newId } from '../../protocol/ids.ts';
import { order } from '../../protocol/orders.ts';
import { replyIn } from '../../protocol/reply.ts';
import type { Chat } from '../store/chats.ts';
import { foldsOnly } from './early-fold.ts';
import type { Store } from '../store/open.ts';
import { mostAttached } from '../../protocol/events.ts';
import { refuse } from './refuse.ts';
import type { Said } from '../../protocol/said.ts';
import { saidFor, tagOf, wordsIn, type Say } from '../words/words.ts';

const minute = 60_000;
const day = 24 * 60 * minute;
/** So often in a row a chat that a limit stopped goes on by itself. */
const mostGoesOn = 3;
/**
 * Silent for so long, the page where a waiting message is being changed is gone, and the message goes as it stands. A browser lets a hidden page run
 * once a minute, so a living one may be silent for that; half a minute more is for a line that breaks and comes back. All that waits behind the
 * message stands still meanwhile, therefore no longer.
 */
export const changeHeldFor = 1.5 * minute;
/** The setting, for all projects, that switches that off when it is false. */
export const goOnSetting = 'go-on-after-limit';

export interface Voice {
  store: Store;
  now(): number;
  language(): string;
}
export interface Trouble {
  code: string;
  text: string;
}

/** The core says something in a chat. */
export function sayOn({ store, now, language }: Voice) {
  return (chatId: string, level: 'info' | 'warning', what: (say: Say, said: Said) => string, { itemId = newId(), more }: { itemId?: string; more?: (say: Say) => string } = {}): void =>
    void store.say(chatId, { itemId, level, text: what(wordsIn(language()), saidFor(language())), ...(more && { more: more(wordsIn(language())) }) }, now());
}

const isCommand = ({ text }: Outgoing) => text.startsWith('/');

export interface Hearers {
  /** A message is about to go. True: the process that runs cannot do what it asks for, and the next one can. Not there: each can. */
  calls?(chatId: string, message: Outgoing): boolean;
  /** What has to go along with a message that is given now, within that transaction (`answered.ts`). Not there: nothing has. */
  fill?(chatId: string, message: Outgoing): Outgoing;
  /**
   * What the person wrote goes to the agent now, within the transaction that gives it. It may have waited for its own time, or behind a Stop. Not there:
   * nobody waits for that.
   */
  onGiven?(chatId: string, writtenAt: number): void;
  /** The person has it back, and no agent got it. Within the transaction, and once more when it is asked for twice. */
  onTakenBack?(messageId: string): void;
}
export type Queue = ReturnType<typeof queueOn>;

/**
 * What a person writes to an agent, on its way there. Everything here is written down before anybody acts on it, and what is done with it
 * follows from what is written down alone, so that a core may end at any moment.
 */
export function queueOn(voice: Voice & Pick<Hearers, 'calls' | 'fill' | 'onGiven' | 'onTakenBack'>) {
  const { store, now, language } = voice;
  const { outbox, chats } = store;
  const say = sayOn(voice);
  /** Who waits to hear if a message could be taken back, by the id of the order. Null: this core will not hear it any more. */
  const asked = new Map<string, (isBack: boolean | null) => void>();
  /** Messages that somebody is changing. Until when is not written down: after a restart each page has the whole time to find its way back. */
  const changing = new Map(outbox.listChanging().map((one) => [`${one.chatId}/${one.id}`, { ...one, until: now() + changeHeldFor }]));

  function notWhileChanged(chatId: string, messageId: string, by?: string): void {
    const page = outbox.changingOf(chatId, messageId);
    if (page !== null && page !== by) refuse('being-changed', 'This message is being changed on another page. It waits until that is done.');
  }

  function give(chatId: string, id: string, how?: 'steer'): boolean {
    // Only now is it known what the agent still has: the context may have been compacted while the message waited.
    if (voice.fill) outbox.fill(chatId, id, (message) => voice.fill!(chatId, message));
    const isGiven = outbox.give(chatId, id, how);
    const at = isGiven ? outbox.writtenAt(chatId, id) : null;
    if (at !== null) voice.onGiven?.(chatId, at);
    return isGiven;
  }

  /** The person goes on with this chat: nothing holds it back any more. */
  function goOn(chatId: string): void {
    store.inOne(() => {
      outbox.hold(chatId, false);
      chats.change(chatId, { goesOnAt: null, goesOnTries: 0, sleepsUntil: null, archivedAt: null });
    });
  }

  /** False: it had come before. */
  function send(chatId: string, message: Outgoing): boolean {
    return store.inOne(() => {
      const isLater = message.later !== undefined && message.later.at > now();
      const { later: _, ...atOnce } = message;
      // One that comes a second time was obeyed the first time; a Stop since then still counts. One for later frees nothing now.
      const isNew = outbox.add(chatId, isLater ? message : atOnce, now());
      if (isNew && !isLater) goOn(chatId);
      return isNew;
    });
  }

  /** False: it had come before. */
  function steer(chatId: string, message: Outgoing, canSteer: boolean, isUrgent = false): boolean {
    return store.inOne(() => {
      notWhileChanged(chatId, message.id);
      const isNew = outbox.add(chatId, message, now());
      const { turnId } = chats.get(chatId)!;
      const isMoved = canSteer && turnId && !voice.calls?.(chatId, message) ? give(chatId, message.id, 'steer') : !isNew && outbox.move(chatId, message.id, 0);
      if (isNew || isMoved) goOn(chatId);
      if (isUrgent && turnId && outbox.isAway(chatId, message.id)) outbox.command(chatId, { type: 'now', messageId: message.id }, now());
      return isNew;
    });
  }

  /** When all limits that hold this chat are over, as its agent told. Not finite: nobody knows, or none holds it. */
  const opensAt = ({ limits }: Chat): number => Math.max(...(limits ?? []).filter(({ blocked }) => blocked).map(({ resetsAt }) => resetsAt ?? NaN));

  /** A limit ended the turn: it goes on by itself once that is over, if it is known when and no Stop came before. */
  function waitForReset(chat: Chat, error: Trouble | undefined, at: number): void {
    // That share is ours, and whoever pays goes on at once.
    if (outbox.isStopped(chat.id) || error?.code === 'budget_exhausted') return;
    const resetsAt = opensAt(chat);
    if (error?.code !== 'limit' && !(resetsAt > at)) return;
    const isOff = store.settings.get('all', goOnSetting) !== true;
    if (isOff || chat.goesOnTries >= mostGoesOn || !Number.isFinite(resetsAt) || resetsAt - at > day) return;
    const goesOnAt = resetsAt + minute;
    chats.change(chat.id, { goesOnAt });
    const time = new Date(goesOnAt).toLocaleTimeString(tagOf(language()), { hour: '2-digit', minute: '2-digit' });
    say(chat.id, 'info', (say) => say('chat.goesOnAt', { time }));
  }

  /** The agent goes on in the middle of its work: with what waits, or with these words of ours. Not after a Stop: that ends only by the person. */
  function carryOn(chatId: string, text: string): void {
    store.inOne(() => {
      if (outbox.isStopped(chatId)) return;
      chats.change(chatId, { goesOnAt: null });
      outbox.hold(chatId, false);
      if (!outbox.first(chatId)) outbox.add(chatId, { id: newId(), text, files: [], from: 'app' }, now());
    });
  }

  const orRefuse = (isDone: boolean) => {
    if (!isDone) refuse('not-waiting', 'This message does not wait any more: it is on its way, or was taken back.');
  };

  return {
    send,
    goOn,
    carryOn,
    /** What stands in the queue waits, and it goes on by itself once the limit is over. */
    waitForPlan: (chatId: string, at: number): void => store.inOne(() => {
      outbox.hold(chatId, true);
      waitForReset(chats.get(chatId)!, { code: 'limit', text: '' }, at);
    }),
    /**
     * The person wants this chat to go on once the limit that holds it is over, this once and however far that is, or no longer. It is a later word than a Stop.
     * Asked for a moment after the limit ended, it goes on at once. Where none holds it, or nobody knows until when, nothing changes, and nothing of a helper
     * goes on by itself.
     */
    goOnAfterLimit(chatId: string, on: boolean): void {
      store.inOne(() => {
        const chat = chats.get(chatId)!;
        const resetsAt = opensAt(chat);
        if (!on && chat.goesOnAt !== null) return chats.change(chatId, { goesOnAt: null });
        if (!on || !chat.queueHeld || chat.turnId || !Number.isFinite(resetsAt) || store.helpers.get(chatId)) return;
        outbox.hold(chatId, false);
        outbox.hold(chatId, true);
        chats.change(chatId, { goesOnAt: resetsAt + minute, goesOnTries: 0 });
      });
    },
    /** Into the turn that runs, also for one that waits. Without a turn, or an agent that can take it, it is a message like others, or the next one. */
    steer,
    /** What did not come from the person's hand in this chat: a goal, a schedule, a parent, a surface. It sets the chat going like `steer`, but where Stop holds messages it stands behind them. */
    follow(chatId: string, message: Outgoing, canSteer = false): void {
      store.inOne(() => {
        if (outbox.isHeldByPerson(chatId)) outbox.add(chatId, message, now());
        else steer(chatId, message, canSteer);
      });
    },
    /** Whoever has pressed Stop is asked before anything else goes on in this chat. */
    isHeldByPerson: outbox.isHeldByPerson,
    /** Somebody is changing this message on the page `by`, or is done and left it as it was: until then neither it nor what stands behind it goes. */
    hold(chatId: string, messageId: string, by: string, held: boolean): void {
      const key = `${chatId}/${messageId}`;
      store.inOne(() => {
        const page = outbox.changingOf(chatId, messageId);
        if (!held) return void (page === by && outbox.setChanging(chatId, messageId, null));
        notWhileChanged(chatId, messageId, by);
        if (page !== by) orRefuse(outbox.setChanging(chatId, messageId, by));
      });
      if (held) changing.set(key, { chatId, id: messageId, until: now() + changeHeldFor });
    },
    /** When the next message is let go whose page says nothing any more. */
    nextLetGo: (): number | null => (changing.size > 0 ? Math.min(...[...changing.values()].map(({ until }) => until)) : null),
    /** One whose time has come is for the person's eyes too: its chat wakes up. And what a page held that is gone is let go. */
    ripen(): void {
      const left = [...changing].filter(([, { until }]) => until <= now());
      store.inOne(() => {
        for (const chatId of outbox.ripen(now())) chats.change(chatId, { sleepsUntil: null, archivedAt: null });
        for (const [, { chatId, id }] of left) outbox.setChanging(chatId, id, null);
      });
      for (const [key] of left) changing.delete(key);
    },
    later: (chatId: string, messageId: string, later: Outgoing['later'] | null): void => orRefuse(outbox.setLater(chatId, messageId, later && later.at > now() ? later : null)),
    join(chatId: string, messageId: string): void {
      orRefuse(outbox.join(chatId, messageId, (first, second) => {
        // Whoever saves it would write over the words of the other.
        for (const { id } of [first, second]) notWhileChanged(chatId, id);
        // The agent would read the second one as words.
        if (isCommand(first) || isCommand(second)) refuse('cannot', 'A command goes as a message of its own.');
        // Else it would ask for what was not meant to be part of it, or be left without its words.
        if ([first, second].some(({ id }) => store.goals.get(id))) refuse('cannot', 'A goal goes as a message of its own.');
        // Else nobody could tell any more what it answers.
        if (replyIn(first.text) || replyIn(second.text)) refuse('cannot', 'A reply goes as a message of its own.');
        // Else words of the app would count as the person's, or theirs as the app's.
        if ((first.from === 'app') !== (second.from === 'app')) refuse('cannot', 'A message of the app is not joined with one of yours.');
        const files = [...first.files, ...second.files];
        if (files.length > mostAttached.files) refuse('too-many-files', `At most ${mostAttached.files} files go with a message.`);
        const isTyped = [first, second].some(({ from }) => from === 'person');
        return { ...first, ...(isTyped && { from: 'person' as const }), text: [first.text, second.text].filter(Boolean).join('\n\n'), files };
      }));
    },
    split(chatId: string, messageId: string, texts: [string, string], id: string): void {
      const [first, second] = [texts[0].trimEnd(), texts[1].trimStart()];
      if (!first || !second) refuse('empty', 'There is nothing in one of the two messages.');
      orRefuse(outbox.split(chatId, messageId, [first, second], id));
    },
    /** From the app, like `steer` or `send`, but it sets nothing going: in a queue that Stop holds it waits with the rest. */
    leave(chatId: string, message: Outgoing, canSteer: boolean): void {
      store.inOne(() => {
        const { turnId, queueHeld } = chats.get(chatId)!;
        if (outbox.add(chatId, message, now()) && canSteer && turnId && !queueHeld) give(chatId, message.id, 'steer');
      });
    },
    move: (chatId: string, messageId: string, to: number): void => orRefuse(outbox.move(chatId, messageId, to)),
    change: (chatId: string, messageId: string, text: string): void => orRefuse(outbox.change(chatId, messageId, text, now())),
    /** Also one the agent was given and has not read: then the runner has to say whether it still could. */
    async takeBack(chatId: string, messageId: string): Promise<void> {
      const order = store.inOne(() => {
        if (chats.get(chatId)!.runOver && outbox.isAway(chatId, messageId)) outbox.giveBack(chatId, [messageId]);
        if (outbox.takeBack(chatId, messageId)) return voice.onTakenBack?.(messageId), null;
        orRefuse(outbox.isAway(chatId, messageId));
        return outbox.command(chatId, { type: 'take-back', messageId }, now());
      });
      if (!order) return;
      const isBack = await new Promise<boolean | null>((resolve) => asked.set(order, resolve));
      if (isBack === null) refuse('closing', 'CinderTrack is closing. Ask again when it is back.');
      orRefuse(isBack);
    },

    /** `held` true: not the person stops it, and whoever writes there next sets it going again. */
    stop(chatId: string, held: true | 'person' = 'person'): void {
      store.inOne(() => {
        const chat = chats.get(chatId)!;
        outbox.hold(chatId, held);
        if (chat.goesOnAt !== null) chats.change(chatId, { goesOnAt: null });
        if (chat.runOver) outbox.giveBack(chatId);
        else if (chat.turnId || outbox.awaitsTurn(chatId)) outbox.command(chatId, { type: 'stop' }, now());
      });
    },
    /** Lets the act that runs end, then stops the turn. */
    pause(chatId: string): void {
      store.inOne(() => {
        outbox.hold(chatId, true);
        outbox.forgetStop(chatId);
        if (chats.get(chatId)!.turnId) outbox.command(chatId, { type: 'stop' }, now(), 'waiting');
      });
    },

    /** Lets go what may go now. */
    advance(chatId: string): void {
      store.inOne(() => {
        const { turnId, runOver } = chats.get(chatId)!;
        if (turnId) {
          if (!chats.isActing(chatId)) outbox.stopNow(chatId);
          return;
        }
        if (runOver) outbox.dropOrders(chatId);
        if (outbox.awaitsTurn(chatId)) return;
        const next = outbox.next(chatId);
        if (next) give(chatId, next.id);
      });
    },

    /** An event of the agent that has just come into the rows. */
    heard(chatId: string, event: AgentEvent, at: number): void {
      if (event.type !== 'turn-over' && event.type !== 'ask') return;
      const chat = chats.get(chatId)!;
      const isTrouble = event.type === 'ask' || event.how === 'failed' || event.how === 'lost';
      if (isTrouble && chat.sleepsUntil !== null) chats.change(chatId, { sleepsUntil: null });
      if (event.type === 'ask') return;
      outbox.sortOut(chatId);
      outbox.forgetStop(chatId);
      // Nobody waits for what we began by ourselves, so nothing is held or tried again for it.
      if (foldsOnly(store, chatId, event)) return;
      // Who pressed Stop has held the queue already, and may have written since.
      if (isTrouble) outbox.hold(chatId, true);
      if (event.how === 'failed') waitForReset(chat, event.error, at);
      if (event.how !== 'done') return;
      // Somebody typed in the agent's own terminal: it goes on already, and so does what waited for the limit.
      if (chat.goesOnAt !== null) outbox.hold(chatId, false);
      if (chat.goesOnAt !== null || chat.goesOnTries > 0) chats.change(chatId, { goesOnTries: 0, goesOnAt: null });
    },

    /** What became of something the runner was told. */
    carried(chatId: string, key: string, error: Trouble | null): void {
      store.inOne(() => {
        const told = outbox.ofKey(chatId, key);
        if (!told) return;
        const { id, tries, command } = told;
        if (command.type !== 'send' && command.type !== 'steer') {
          const isAway = error?.code === 'gone' || error?.code === 'unknown';
          if (isAway && command.type === 'fold' && tries === 0) return outbox.tellAnew(chatId, id);
          outbox.remove(chatId, id);
          if (error && command.type === 'fold' && chats.get(chatId)!.foldsEarly) return void chats.change(chatId, { foldsEarly: false });
          if (command.type === 'stop') outbox.sortOut(chatId);
          if (command.type === 'take-back') {
            // Without a runner nobody can read it any more. If it was read before, giving back passes it by.
            if (!error || isAway) outbox.giveBack(chatId, [command.messageId]);
            const isBack = outbox.takeBack(chatId, command.messageId);
            if (isBack) voice.onTakenBack?.(command.messageId);
            asked.get(id)?.(isBack);
            asked.delete(id);
            return;
          }
          // The next runner is begun with the options as they are then.
          if (error && !isAway && command.type === 'change') {
            chats.change(chatId, { runStale: true });
            say(chatId, 'info', (say, said) => say('chat.changeLater', { why: said(error.text) }));
          } else if (error && command.type === 'fold') say(chatId, 'warning', () => error.text);
          return;
        }
        if (!error) {
          outbox.mark(chatId, id, 'given');
          // The turn it was for may be over already.
          outbox.sortOut(chatId);
          return;
        }
        outbox.giveBack(chatId, [id]);
        // Never reached the agent, or came too late for its turn: it goes as the next one.
        if (error.code === 'stopped' || error.code === 'gone' || (command.type === 'steer' && error.code !== 'unknown')) return;
        // The agent may be gone while its runner lives. A new one gets it once more. One that did not take it, for a reason the person has to see to, is still there.
        if (tries === 0 && error.code !== 'unknown' && error.code !== 'not-taken') return void chats.change(chatId, { runStale: true });
        outbox.hold(chatId, true);
        say(chatId, 'warning', (say, said) => (error.code === 'unknown' ? say('chat.maybeSent') : say('chat.notSent', { why: said(error.text) })));
      });
    },

    /** Nothing more will be heard of a runner. */
    close(): void {
      for (const answer of asked.values()) answer(null);
      asked.clear();
    },

    /** The time has come for which it slept, or waited for a limit. */
    wake(chat: Chat): void {
      store.inOne(() => {
        if (chat.sleepsUntil !== null && chat.sleepsUntil <= now()) chats.change(chat.id, { sleepsUntil: null, unread: true });
        if (chat.goesOnAt === null || chat.goesOnAt > now()) return;
        if (chat.turnId) {
          // It is at work already. What waits goes behind that turn.
          outbox.hold(chat.id, false);
          return void chats.change(chat.id, { goesOnAt: null });
        }
        chats.change(chat.id, { goesOnTries: chat.goesOnTries + 1 });
        carryOn(chat.id, order('limitOver'));
      });
    },
  };
}
