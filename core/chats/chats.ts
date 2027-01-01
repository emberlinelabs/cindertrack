import fs from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';

import type { Abilities } from '../../adapters/contract.ts';
import type { AgentOptions, Run, RunnerCommand, StartInput, ToolAnswer } from '../../protocol/commands.ts';
import type { AgentEvent, NumberedEvent } from '../../protocol/events.ts';
import { forAgent } from '../../protocol/efforts.ts';
import { newId } from '../../protocol/ids.ts';
import type { StartFile } from '../../runner/socket.ts';
import type { Judge } from '../permissions/judge.ts';
import { noSession } from '../store/chats.ts';
import type { Decided } from '../store/fold.ts';
import type { Change } from '../store/open.ts';
import type { Telling } from '../store/outbox.ts';
import { beginAfresh } from './afresh.ts';
import type { Clock } from './clock.ts';
import { dropLateFold, endFold } from './early-fold.ts';
import type { AtWork } from './goes-on.ts';
import type { Pictures } from './pictures.ts';
import { queueOn, sayOn, type Hearers, type Trouble, type Voice } from './queue.ts';
import { questionsOn } from './questions.ts';
import { recover, type Found } from './recover.ts';
import { isDiskFull, isDiskToBlame, retryOn } from '../retry.ts';
import { refuse } from './refuse.ts';
import { saidFor, wordsIn } from '../words/words.ts';
import { forgetRunner, openRunner, RunnerError, startRunner, type Ended, type Hearing, type RunnerHandle } from './runner-door.ts';
import { startFor, type StartPorts } from './start.ts';
import type { TurnFiles } from './turn-files.ts';

export interface ChatsPorts extends Voice, Hearers, StartPorts {
  clock: Clock;
  /** The folder with a folder for each runner. */
  runs: string;
  abilitiesOf(adapter: string): Promise<Abilities>;
  /** Hears every event of an agent within the transaction that brings it into the rows. */
  heard(chatId: string, event: AgentEvent): Promise<void>;
  /** What the agent of this chat does with one of our tools. */
  callTool(chatId: string, ...call: Parameters<NonNullable<Hearing['call']>>): Promise<ToolAnswer | null>;
  pictures: Pick<Pictures, 'addTo'>;
  /** What an agent tells of a call to a tool of ours that works on another computer, as what was done there. */
  asItWas?(chatId: string, event: AgentEvent): AgentEvent;
  /** Answers what the person has answered once for all. */
  judge: Pick<Judge, 'judge' | 'offer' | 'asOnce'>;
  turnFiles: Pick<TurnFiles, 'keep' | 'over'>;
  /** Whether a chat that was begun in the agent's own program is open there again. Two that write into one chat tear it in two. */
  isOpenElsewhere(adapter: string, agentSession: string): Promise<boolean>;
  /** Gives a chat that came with its session alone its rows (`outside.ts`), before a runner writes more. Not there: no chat came so. */
  bring?(chatId: string): Promise<void>;
  /** Brings in what was done with this chat in the agent's own program, and tells what is still being done there (`goes-on.ts`). */
  lookThere?(chatId: string): Promise<AtWork | null>;
  /** Makes a folder that is new ready for its agent; it may take minutes. */
  ready?(chatId: string): Promise<void>;
  /** Whether a runner keeps the computer awake for its turn while no core is there. Not there: it does not. */
  staysAwake?(): boolean;
  /** The agent's own program beside a chat (`terminals/shared.ts`). Not there: there is none. */
  terminal?: {
    wants(chatId: string): Promise<boolean>;
    /** The runner has ended, and what it had in the terminal with it. */
    over(chatId: string, why: Ended['why']): Promise<void>;
  };
  /** Pays by key where the plan does not. Not there: there is only the plan. */
  credits?: Payer;
  /** For tests. */
  timing?: Pick<StartFile, 'restMs' | 'graceMs'>;
}

/** What a run is begun with: null is the plan. */
type Pay = StartInput['credits'] | null;
export interface Payer {
  /** The run that goes on in this chat is one by key. */
  isRunning(chatId: string): boolean;
  /** The next one would be. */
  isOn(chatId: string): boolean;
  /** Just before a turn: who pays for it. Money for it is set aside from now on, until `over`. `wait`: nothing is to begin now. */
  pay(chatId: string): Pay | 'wait';
  /** The run has ended. Within the transaction that writes that down. `isRead`: all that it told has been heard. */
  over(chatId: string, isRead: boolean): void;
  /** Without the key, should somebody have printed it. */
  hide<T>(value: T): T;
}

/** A runner as this core holds it. */
interface Living {
  handle: RunnerHandle;
  /** What it was told over this handle. The same again would do no harm, only cost time. */
  told: Set<string>;
  ended: Ended | null;
  /** So often in a row what it told could not be kept, for another reason than the disk. */
  failures: number;
  /** Its agent runs in the terminal beside the chat. */
  inTerminal: boolean;
  /** The turn in which the chat has said that something is missing. */
  missingIn?: string | null;
}

/** So often something is tried, a little later each time, before it is left out: about two seconds. */
const mostFailures = 8;

/** After a chat could not be woken. */
const wakesAgain = 10_000;

/** So many runners in a row may go before a turn has begun; then a person has to look at it. */
const mostBarren = 2;

/** So long after the end of a turn its folder is taken to be as the turn left it. */
const soon = 5_000;

/** The agent cannot take its session up, whatever is tried: it begins anew with the words. */
const forgotten = new Set(['session-gone', 'no-session', 'cannot-cut']);

export type Chats = ReturnType<typeof createChats>;

/** Holds on to the runners: one for a chat at any time, begun when there is something to say, and never twice told the same. */
export function createChats(ports: ChatsPorts) {
  const { store, runs, now, clock, abilitiesOf, pictures, judge, turnFiles, isOpenElsewhere, timing, credits } = ports;
  const queue = queueOn(ports);
  const questions = questionsOn({ ...ports, deliver, asOnce: judge.asOnce });
  const say = sayOn(ports);

  const living = new Map<string, Living>();
  const barren = new Map<string, number>();
  /** Chats whose last runner went without a word. */
  const lost = new Set<string>();
  /** The end of what is being done with each chat: starting, telling and closing come one after the other. */
  const lines = new Map<string, Promise<void>>();
  const cared = new Set<string>();
  /** What others still do with what they heard. */
  const working = new Set<Promise<void>>();
  const found = Promise.withResolvers<void>();
  let isClosed = false;
  const closed = Promise.withResolvers<void>();

  function inLine<T>(chatId: string, work: () => Promise<T>): Promise<T> {
    const mine = (lines.get(chatId) ?? found.promise).then(work);
    const end = mine.then(() => {}, () => {});
    lines.set(chatId, end);
    void end.then(() => { if (lines.get(chatId) === end) lines.delete(chatId); });
    return mine;
  }

  // ---- What could not be written down

  /** For each chat what is tried again and why it failed. Most likely the disk is full: then nothing of it can stand in a row, only here. */
  const stuck = new Map<string, Map<string, unknown>>();
  const stuckListeners = new Set<(chatIds: string[]) => void>();

  function mark(chatId: string, what: string, error: unknown): void {
    const its = stuck.get(chatId) ?? new Map<string, unknown>();
    if (error === null ? !its.delete(what) : its.get(what) === error) return;
    if (error !== null) its.set(what, error);
    if (its.size > 0) stuck.set(chatId, its);
    else stuck.delete(chatId);
    for (const listener of stuckListeners) listener([chatId]);
  }
  const retry = retryOn({ clock, isOver: () => isClosed });

  /** Does this in the chat's line, and again until it can be done. */
  function insist(chatId: string, what: string, inWords: string, work: () => Promise<void> | void): void {
    void retry(inWords, () => inLine(chatId, async () => work()), (error, tries) => {
      // Another one tries already, and does the same.
      if (tries === 0 && stuck.get(chatId)?.has(what)) return false;
      mark(chatId, what, error);
      return true;
    }).then((isDone) => { if (isDone) mark(chatId, what, null); });
  }

  // ---- What the runner tells

  const toTell = (chatId: string): Telling[] => [...questions.toTell(chatId), ...store.outbox.toTell(chatId)];
  function carried(chatId: string, key: string, error: Trouble | null): void {
    queue.carried(chatId, key, error);
    questions.carried(chatId, key, error);
  }

  function heard(chatId: string, event: AgentEvent, at: number): void {
    queue.heard(chatId, event, at);
    beginAfresh(store, chatId, event, at);
    if (event.type === 'turn-began') barren.delete(chatId);
    if (event.type === 'turn-over' && now() - at < soon) justEnded.add(chatId);
    const work = ports.heard(chatId, event).catch((error) => console.error(`What the agent of chat ${chatId} told could not be worked on:`, error));
    working.add(work);
    void work.then(() => working.delete(work));
  }

  /** The share of the credits is ours: that it was used up in the moment of a Stop is no failure of the turn the person stopped. */
  const asStopped = (chatId: string, event: AgentEvent): AgentEvent =>
    event.type === 'turn-over' && event.error?.code === 'budget_exhausted' && store.outbox.isStopped(chatId) ? { type: 'turn-over', turnId: event.turnId, how: 'stopped' } : event;

  /** Brings what was told into the rows: all of it or nothing. */
  function keep(chatId: string, numbered: NumberedEvent[]): void {
    store.inOne(() => {
      const { epoch, runnerSeq } = store.chats.get(chatId)!;
      const fresh = numbered.filter(({ seq }) => seq > runnerSeq).map((one) => ({ ...one, event: asStopped(chatId, ports.asItWas?.(chatId, one.event) ?? one.event) }));
      let folded = 0;
      const decided = new Map<string, Decided>();
      for (const [place, one] of fresh.entries()) {
        questions.beforeFolding(chatId, one.event);
        if (one.event.type !== 'ask') continue;
        // What the agent wrote before it asked is read from the rows.
        store.foldEvents(chatId, epoch, fresh.slice(folded, place), decided);
        folded = place;
        const event = pictures.addTo(chatId, one.event);
        const { ask } = event;
        const room = store.chats.get(chatId)!;
        const its = ask.kind === 'permission' ? judge.judge(room, ask) : null;
        if (its) decided.set(event.askId, its);
        fresh[place] = { ...one, event: ask.kind === 'permission' && !its ? { ...event, ask: judge.offer(room, ask) } : event };
      }
      store.foldEvents(chatId, epoch, fresh.slice(folded), decided);
      for (const { at, event } of fresh) heard(chatId, event, at);
    });
  }

  /** In its place the chat says so, once in a turn. */
  function leaveOut(chatId: string, one: Living, { seq, at, event }: NumberedEvent, error: Error): void {
    console.error(`What the agent of chat ${chatId} told could not be kept and is left out (${event.type}):`, error);
    const { epoch, turnId } = store.chats.get(chatId)!;
    // An agent waits for its answer, which nobody can give.
    const isAsk = event.type === 'ask';
    const text = wordsIn(ports.language())(isAsk ? 'chat.askMissing' : 'chat.missing', { why: saidFor(ports.language())(error.message) });
    // Of this one no row is made, it only counts as read.
    const nothing: AgentEvent = { type: 'writing', itemId: '', tool: '', at: 0, add: null };
    store.foldEvents(chatId, epoch, [{ seq, at, event: one.missingIn === turnId && !isAsk ? nothing : { type: 'said', itemId: newId(), level: 'warning', text } }]);
    one.missingIn = turnId;
  }

  function hearingOf(chatId: string, one: Living): Hearing {
    return {
      events(told: NumberedEvent[]) {
        const numbered = credits ? credits.hide(told) : told;
        // What throws in here is told again.
        if (living.get(chatId) !== one) throw new Error(`The runner ${one.handle?.folder} is not the one of chat ${chatId}`);
        try {
          keep(chatId, numbered);
          if (one.failures < mostFailures) one.failures = 0;
        } catch (error) {
          mark(chatId, 'heard', error);
          if (isClosed || isDiskToBlame(error) || ++one.failures < mostFailures) throw error;
          // Everything after it waits behind it, for ever: each by itself, and without the one that cannot be kept.
          for (const each of numbered) {
            try {
              keep(chatId, [each]);
            } catch (its) {
              if (isDiskToBlame(its)) throw its;
              leaveOut(chatId, one, each, its as Error);
            }
          }
        }
        mark(chatId, 'heard', null);
        one.handle.confirm(numbered.at(-1)!.seq);
      },
      gone(ended) {
        one.ended = credits ? credits.hide(ended) : ended;
        finishFor(chatId, one);
      },
      call: (...call) => ports.callTool(chatId, ...call),
      takenOver() {
        // It stays in `living`, so that no second runner is begun beside the one the other has.
        console.error(`Another CinderTrack has taken over the runner of chat ${chatId}. Two of them must not work with the same data.`);
      },
    };
  }

  const finishFor = (chatId: string, one: Living) => insist(chatId, 'end', `The end of the runner of chat ${chatId} could not be written down.`, () => finish(chatId, one));

  /** The runner is gone and everything it wrote is in the rows: what became of what it was told, and its folder. */
  async function finish(chatId: string, one: Living): Promise<void> {
    const { handle, ended } = one;
    if (living.get(chatId) !== one || !ended) return;
    const answers = await Promise.all(toTell(chatId).map(async ({ key, command }) => {
      const error = await handle.do(key, command).then(() => null, (thrown: Trouble & Error) => ({ code: thrown.code, text: thrown.message }));
      return { key, error };
    }));
    store.inOne(() => {
      for (const { key, error } of answers) carried(chatId, key, error);
      const { turnId } = store.chats.get(chatId)!;
      const at = ended.why === 'lost' ? lastSign(handle.folder) : ended.at;
      // The adapter had them, and no row shows what became of them: whether they were read is not known, so they are not sent again by themselves.
      const isUnsure = store.outbox.hasGiven(chatId);
      store.runGone(chatId, at);
      if (turnId) heard(chatId, { type: 'turn-over', turnId, how: 'lost', ...(ended.error && { error: ended.error }) }, at);
      if (isUnsure) hold(chatId, (say) => say('chat.maybeSent'));
      else if (!turnId) lookAtEnd(chatId, ended);
      store.outbox.giveBack(chatId);
      store.outbox.dropOrders(chatId);
      endFold(store, chatId);
      store.endRun(chatId);
      credits?.over(chatId, fs.existsSync(handle.folder));
    });
    living.delete(chatId);
    if (ended.why === 'lost') lost.add(chatId);
    forgetRunner(handle.folder);
    await ports.terminal?.over(chatId, ended.why).catch((error) => console.error(`The terminal beside chat ${chatId} could not be closed:`, error));
    // An order that goes to the next runner has changed nothing one would hear of.
    care(chatId);
  }

  function hold(chatId: string, what: Parameters<typeof say>[2]): void {
    store.outbox.hold(chatId, true);
    say(chatId, 'warning', what);
  }

  /** It went between two turns. If nothing holds the queue, the next runner is begun at once. */
  function lookAtEnd(chatId: string, { why, error }: Ended): void {
    const { agentSession, resumeFrom } = store.chats.get(chatId)!;
    if (why === 'rested' || why === 'closed') return;
    if (error && forgotten.has(error.code) && (agentSession || resumeFrom)) {
      store.chats.change(chatId, noSession);
      return say(chatId, 'warning', (say) => say('chat.forgotten'));
    }
    // The computer went down in the middle of the work: whether the rest still makes sense is for the person to say.
    if (why === 'terminated') return void store.outbox.hold(chatId, true);
    // It was never of use, and the next one may not be either.
    const times = (barren.get(chatId) ?? 0) + 1;
    barren.set(chatId, times);
    if (why !== 'could-not-open' && times < mostBarren) return;
    barren.delete(chatId);
    store.outbox.dropOrders(chatId, true);
    hold(chatId, (say, said) => say('chat.noStart', { why: said(error?.text ?? why) }));
  }

  // ---- What the runner is told

  /** Does what the store says is to be done in this chat. */
  async function serve(chatId: string): Promise<void> {
    const hasEnded = justEnded.has(chatId);
    await closeFiles(chatId);
    if ((hasEnded || store.outbox.next(chatId) !== null) && (await isAtWorkThere(chatId))) return;
    const inTerminal = (await ports.terminal?.wants(chatId)) ?? false;
    const calls = () => {
      const next = store.outbox.next(chatId);
      if (next) store.inOne(() => void ports.calls?.(chatId, next));
    };
    calls();
    // Only now: while the files were looked at, it may have been changed.
    const chat = store.chats.get(chatId);
    if (!chat) return;
    if (chat.foldsEarly && !living.has(chatId) && dropLateFold(store, chat, now())) return;
    // The turn that runs still gets answers, a Stop and what is steered into it; no other one is begun.
    if (frozen.has(chatId) && !isBusy(chatId)) return;
    let one = living.get(chatId);
    const isQuiet = !chat.turnId && !store.outbox.awaitsTurn(chatId) && !store.outbox.hasGiven(chatId);
    const isIdle = isQuiet && chat.background.length === 0;
    const wantsTurn = store.outbox.next(chatId) !== null || toTell(chatId).some(({ command }) => command.type === 'fold');
    // One paid by key goes as soon as it rests: what is kept for it is wanted by others. And work behind the turn does not keep a chat with who paid before.
    const isOther = Boolean(credits && one && credits.isRunning(chatId) !== credits.isOn(chatId));
    // The agent is the same one in the terminal and without it, but only its next process can go there or come back.
    const isMisplaced = one !== undefined && one.inTerminal !== inTerminal;
    if (one && !one.ended && ((isIdle && (isMisplaced || (credits?.isRunning(chatId) && !toTell(chatId).length))) || (wantsTurn && ((isIdle && chat.runStale) || (isQuiet && isOther))))) {
      await end(chatId, one);
      one = living.get(chatId);
      // Another message may be the first by now.
      calls();
    }
    let pay: Pay = null;
    if (credits && !one && isQuiet && wantsTurn) {
      const answer = credits.pay(chatId);
      if (answer === 'wait') return;
      pay = answer;
    }
    queue.advance(chatId);
    const isWanted = () => toTell(chatId).length > 0 || (inTerminal && !living.has(chatId));
    if (!isWanted()) return;
    // Its end is next in line, and then all this comes again.
    if (one?.ended) return;
    if (!one && ports.ready) {
      await ports.ready(chatId);
      // It may have taken minutes: the person has stopped it, or this core closes and the next one goes on.
      if (isClosed || !isWanted()) return;
    }
    one ??= await begin(chatId, pay, inTerminal);
    if (!one) return;
    for (const { id, key, command } of toTell(chatId)) if (command.type === 'send' && !one.told.has(key)) await turnFiles.keep(chat.folder, chatId, id);
    // Asked anew: it may have been taken back meanwhile.
    for (const { key, command } of toTell(chatId)) tell(chatId, one, key, command);
  }

  /** Turns in the agents' own programs for which a message was held back, by the chat. */
  const waitedFor = new Map<string, string>();
  /**
   * Somebody may have gone on with this chat in the agent's own program. What they did comes into the rows, and a runner that does not know it is stale
   * then. True: the agent is at work there, and what waits here is held; whoever sends it all the same has read that.
   */
  async function isAtWorkThere(chatId: string): Promise<boolean> {
    const there = await ports.lookThere?.(chatId).catch((error) => console.error(`Whether chat ${chatId} went on elsewhere could not be seen:`, error));
    if (!there || store.outbox.next(chatId) === null || waitedFor.get(chatId) === there.turnId) return false;
    waitedFor.set(chatId, there.turnId);
    store.inOne(() => hold(chatId, (say) => say('chat.atWorkThere', { agent: there.agent })));
    return true;
  }

  /** Chats whose turn has ended this moment. One that ended while no core was there is not among them: its folder is no longer as it left it. */
  const justEnded = new Set<string>();
  async function closeFiles(chatId: string): Promise<void> {
    const messageId = justEnded.delete(chatId) && store.openerOf(chatId);
    if (!messageId) return;
    const { folder } = store.chats.get(chatId)!;
    await turnFiles.over(folder, chatId, messageId).catch((error) => console.error(`The files after a turn of chat ${chatId} could not be kept:`, error));
  }

  function tell(chatId: string, one: Living, key: string, command: RunnerCommand): void {
    if (one.told.has(key)) return;
    one.told.add(key);
    const answered = (error: Trouble | null) => {
      if (isClosed) return;
      try {
        carried(chatId, key, error);
      } catch {
        // Once the runner is gone, `finish` asks about everything anew.
        insist(chatId, key, `An answer of the runner of chat ${chatId} could not be written down.`, () => { if (living.get(chatId) === one) carried(chatId, key, error); });
      }
    };
    one.handle.do(key, command).then(
      () => answered(null),
      // When it is gone, `finish` asks again about everything.
      ({ code, message }: Trouble & Error) => { if (!['gone', 'unknown', 'let-go', 'taken-over'].includes(code)) answered({ code, text: message }); },
    );
  }

  /** Past the store, for what may be written down nowhere. */
  async function deliver(chatId: string, key: string, command: RunnerCommand): Promise<void> {
    const one = await inLine(chatId, async () => living.get(chatId));
    if (!one) throw new RunnerError(isClosed ? 'let-go' : 'gone', 'This chat has no runner');
    await one.handle.do(key, command);
  }

  async function begin(chatId: string, pay: Pay, inTerminal: boolean): Promise<Living | undefined> {
    const one = { told: new Set<string>(), ended: null, failures: 0, inTerminal } as unknown as Living;
    try {
      const chat = store.chats.get(chatId)!;
      const abilities = await abilitiesOf(chat.adapter);
      // An agent of ours that outlived its runner looks the same from outside. The next start clears it away.
      const mayBeOurs = lost.delete(chatId);
      if (!mayBeOurs && chat.agentSession && !chat.resumeFrom && (await isOpenElsewhere(chat.adapter, chat.agentSession))) {
        throw new RunnerError('open-elsewhere', wordsIn(ports.language())('chat.openElsewhere'));
      }
      // Where nobody can read them any more, the chat goes on without them.
      await ports.bring?.(chatId).catch((error) => { if (!['cannot', 'gone'].includes(error.code)) throw error; });
      const input = { ...startFor(ports, chat, abilities, pay ?? undefined), ...(inTerminal && { inTerminal }) };
      one.handle = await startRunner(runs, input, hearingOf(chatId, one), { ...timing, awake: ports.staysAwake?.() });
      take(chatId, one, input.options);
      return one;
    } catch (error) {
      console.error(`The runner of chat ${chatId} could not be started:`, error);
      void one.handle?.close();
      await ports.terminal?.over(chatId, 'could-not-open').catch(() => {});
      store.inOne(() => {
        credits?.over(chatId, true);
        store.outbox.giveBack(chatId);
        store.outbox.dropOrders(chatId, true);
        // What nobody asked for failed: there is nothing to hold back, and nobody to tell.
        if (endFold(store, chatId) && !store.outbox.first(chatId)) return;
        store.outbox.hold(chatId, true);
        say(chatId, 'warning', (say, said) => say('chat.noStart', { why: said((error as Error).message) }));
      });
      return undefined;
    }
  }

  /** This is the runner of the chat from now on. Until this is written down it has been told nothing, so a runner nobody knows has done nothing. */
  function take(chatId: string, one: Living, options: AgentOptions): void {
    store.inOne(() => {
      store.beginRun(chatId, path.basename(one.handle.folder));
      const chat = store.chats.get(chatId)!;
      // They may have changed while it was started. Later changes are told to it.
      if (chat.runnerSeq === 0 && !isDeepStrictEqual(forAgent(chat.options), forAgent(options))) store.chats.change(chatId, { runStale: true });
    });
    living.set(chatId, one);
  }

  /** Ends the runner and brings the last it wrote into the rows. Only from within the chat's line; when the core closes it may not get so far. */
  async function end(chatId: string, one: Living): Promise<void> {
    await one.handle.close();
    await finish(chatId, one);
  }

  /** A runner of which not even the folder is left. Its turn is lost like that of one that died. */
  function vanished(chatId: string, folder: string): void {
    const handle: RunnerHandle = {
      folder,
      do: () => Promise.reject(new RunnerError('unknown', 'The folder of the runner is gone')),
      confirm() {}, ping: async () => false, printed: async () => null, close: async () => {}, letGo() {},
    };
    const one: Living = { handle, told: new Set(), ended: { why: 'lost', at: now() }, failures: 0, inTerminal: false };
    living.set(chatId, one);
    finishFor(chatId, one);
  }

  /** Until it has worked, nothing is told to anybody: so it is tried until it does. */
  async function takeUp(): Promise<Found[]> {
    let all: Found[] = [];
    const once = async () => void (all = await recover({
      store, runs, now, vanished,
      open(chatId, folder, { options, inTerminal = false }, isOfOtherBuild) {
        const chat = store.chats.get(chatId)!;
        const one = { told: new Set<string>(), ended: null, failures: 0, inTerminal } as unknown as Living;
        one.handle = openRunner(folder, chat.runId === path.basename(folder) ? chat.runnerSeq : 0, hearingOf(chatId, one));
        // Before it is written down, so that a try that fails lets go of it too.
        living.set(chatId, one);
        take(chatId, one, options);
        if (isOfOtherBuild) store.chats.change(chatId, { runStale: true });
      },
    }));
    const isUp = retry('What the last core left could not be taken up.', once, (error) => {
      for (const { handle } of living.values()) handle.letGo();
      living.clear();
      for (const chatId of store.chats.busy()) mark(chatId, 'recover', error);
      return true;
    });
    await Promise.race([closed.promise, isUp]);
    for (const chatId of stuck.keys()) mark(chatId, 'recover', null);
    return all;
  }

  // ---- Chats whose agent has to be away

  /** How many want no agent in this chat now. */
  const frozen = new Map<string, number>();
  /** A turn runs, or is about to. */
  const isBusy = (chatId: string) => store.chats.get(chatId)!.turnId !== null || store.outbox.awaitsTurn(chatId);

  function untilRest(chatId: string): Promise<void> {
    return new Promise((resolve) => {
      const look = () => {
        if (isBusy(chatId)) return;
        off();
        resolve();
      };
      const off = store.onChange(look);
      look();
    });
  }

  /** Lets the turn that runs come to its end, then ends the runner. An agent may also begin one by itself in between. */
  async function letGo(chatId: string): Promise<void> {
    for (let isGone = false; !isGone; ) {
      await untilRest(chatId);
      isGone = await inLine(chatId, async () => {
        if (isBusy(chatId)) return false;
        await closeFiles(chatId);
        const one = living.get(chatId);
        if (one) await end(chatId, one);
        return true;
      });
    }
  }
  function thaw(chatId: string): void {
    const others = frozen.get(chatId)! - 1;
    if (others > 0) return void frozen.set(chatId, others);
    frozen.delete(chatId);
    care(chatId);
  }

  // ---- What time brings

  let alarmAt: number | null = null;
  let callOff = () => {};
  function setAlarm(): void {
    const times = [store.chats.nextAlarm(), store.outbox.nextLater(), queue.nextLetGo()].filter((at) => at !== null);
    const next = times.length > 0 ? Math.min(...times) : null;
    if (next === alarmAt) return;
    callOff();
    alarmAt = next;
    callOff = next === null ? () => {} : clock.at(next, () => {
      alarmAt = null;
      try {
        const due = store.chats.due(now());
        // First, so that a chat with a message for this moment goes on with that, and not with a word of ours as well.
        queue.ripen();
        for (const chat of due) queue.wake(chat);
      } catch (error) {
        // Nobody catches what a timer throws: the core would end.
        console.error('A chat whose time has come could not be woken. It is tried again:', error);
        callOff = clock.at(now() + wakesAgain, setAlarm);
        return;
      }
      setAlarm();
    });
  }

  function care(chatId: string): void {
    if (isClosed || cared.has(chatId)) return;
    cared.add(chatId);
    insist(chatId, 'serve', `Chat ${chatId} could not be served.`, async () => {
      cared.delete(chatId);
      if (!isClosed) await serve(chatId);
    });
  }
  /** Whatever is written down about a chat may be something to do: nobody has to remember to say so. */
  const deaf = store.onChange(({ chats, rows }: Change) => {
    for (const chatId of new Set([...chats, ...rows.flatMap((row) => (row.itemIds.length > 0 ? row.chatId : []))])) care(chatId);
    if (chats.length > 0) setAlarm();
  });

  return {
    queue,
    questions,
    say,
    isBusy,
    /** What this command in the background has printed. Null: nobody can say. */
    printed: async (chatId: string, backgroundId: string, run: Run) => (await living.get(chatId)?.handle.printed(backgroundId, run)) ?? null,
    /** Looks what there is to do in this chat now. */
    care,
    /** Does something with a chat while nobody else does. `endRunner` ends its runner, if there is one. */
    alone: <T>(chatId: string, work: (endRunner: () => Promise<void>) => Promise<T>): Promise<T> =>
      inLine(chatId, () => work(async () => {
        if (frozen.has(chatId)) refuse('busy', 'The goal of this chat is being landed.');
        const one = living.get(chatId);
        if (one) await end(chatId, one);
        if (isClosed || living.has(chatId)) refuse('closing', 'CinderTrack is closing. Nothing was changed.');
      })),
    /**
     * Does something while no agent of these chats is there: turns that run end first, their agents are let go, and what is written meanwhile
     * waits. `held`: chats at rest that keep their agent, and only begin no turn meanwhile. A core that closes does not wait for the end of it.
     */
    async without(chatIds: string[], held: string[], work: () => Promise<void>): Promise<void> {
      const all = [...chatIds, ...held];
      // Before anything is waited for: what is written from now on is for afterwards.
      for (const chatId of all) frozen.set(chatId, (frozen.get(chatId) ?? 0) + 1);
      try {
        await Promise.all(chatIds.map(letGo));
        if (!isClosed) await work();
      } finally {
        for (const chatId of all) thaw(chatId);
      }
    },
    /** Takes up what an earlier core has left. Until then nothing is told to anybody. */
    async recover(): Promise<Found[]> {
      const all = await takeUp();
      found.resolve();
      if (isClosed) return all;
      for (const chatId of store.chats.busy()) care(chatId);
      setAlarm();
      return all;
    },
    /** What keeps this chat from going on, null when nothing does. */
    stuckOf(chatId: string): { isFull: boolean; text: string } | null {
      const [error] = stuck.get(chatId)?.values() ?? [];
      return error === undefined ? null : { isFull: isDiskFull(error), text: (error as Error).message };
    },
    /** Gives back what takes the listener off again. */
    onStuck(listener: (chatIds: string[]) => void): () => void {
      stuckListeners.add(listener);
      return () => void stuckListeners.delete(listener);
    },
    /** Lets go of the runners, which live on, and waits for what is being done. The store can be closed then. */
    async close(): Promise<void> {
      isClosed = true;
      closed.resolve();
      deaf();
      callOff();
      queue.close();
      found.resolve();
      for (const { handle } of living.values()) handle.letGo();
      while (lines.size > 0) await Promise.all(lines.values());
      for (const { handle } of living.values()) handle.letGo();
      await Promise.all(working);
    },
  };
}

/** When a runner that went without a word last wrote something. */
function lastSign(folder: string): number {
  return fs.statSync(path.join(folder, 'log.jsonl'), { throwIfNoEntry: false })?.mtimeMs ?? Date.now();
}
