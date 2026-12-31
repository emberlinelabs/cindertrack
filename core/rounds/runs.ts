import { existsSync } from 'node:fs';

import type { AgentOptions, Permission } from '../../protocol/commands.ts';
import type { AgentEvent } from '../../protocol/events.ts';
import { newId } from '../../protocol/ids.ts';
import type { How } from '../../protocol/rounds.ts';
import type { ProjectLine } from '../../protocol/wire.ts';
import type { Chats } from '../chats/chats.ts';
import { folderIsNew } from '../chats/new-folder.ts';
import type { Clock } from '../chats/clock.ts';
import { removeWorktree } from '../git/worktree.ts';
import { runCheck } from '../goals/check-run.ts';
import type { Goals } from '../goals/goals.ts';
import { topOf } from '../goals/tree.ts';
import { plain } from '../plain.ts';
import type { Settings } from '../settings.ts';
import { noSession, type Chat } from '../store/chats.ts';
import type { Store } from '../store/open.ts';
import type { RunRow, ScheduleRow } from '../store/rounds.ts';
import { saidFor, shareIn, wordsIn, type Say } from '../words/words.ts';
import { hour } from './clock.ts';
import { framed } from './events.ts';
import { messageFor, roundText } from './words.ts';

export interface RunsPorts {
  store: Store;
  settings: Settings;
  goals: Goals;
  chats: Pick<Chats, 'queue' | 'questions' | 'say' | 'without'>;
  clock: Clock;
  environment(of: { project: string }): NodeJS.ProcessEnv;
  language(): string;
  /** What a new chat with this agent begins with now, and in which modes it can work. */
  startFor(adapter: string, projectId: string): Promise<{ options: AgentOptions; permissions: readonly Permission[] }>;
  /** A worktree of the newest code. `note`: why that could not be fetched. */
  makeFolder(project: ProjectLine, title: string): Promise<NonNullable<RunRow['place']>>;
  /** Left out: any folder. */
  mayOpen?(folder: string): boolean;
  /** An end is believed only after this: what ran in the background may wake the agent once more. */
  moment?: number;
}

const checkLimit = 60_000;
const mostFiles = 20;
const strictest: readonly Permission[] = ['read', 'plan', 'ask', 'edits', 'fenced', 'auto', 'free'];

/** Carries one run from its time to its end. Everything it has reached is written down first, so that the next core goes on from there. */
export function runsOn(ports: RunsPorts, onOver: (run: RunRow) => void) {
  const { store, settings, goals, chats, clock, environment, language, startFor, makeFolder, mayOpen = () => true, moment = 1500 } = ports;
  const { schedules, scheduleRuns } = store;
  const { now } = clock;
  const closing = new AbortController();
  const say: Say = (...given) => wordsIn(language())(...given);
  /** What an agent's adapter said in English. */
  const inWords = (text: string | null | undefined) => (text ? saidFor(language())(text) : null);
  /** What calls the look at the end of a run off again. */
  const resting = new Map<string, () => void>();
  const finishing = new Set<string>();
  const working = new Set<Promise<void>>();

  function inBackground(work: Promise<void>): void {
    const one = work.catch((error) => console.error('Work that begins by itself could not be carried on:', error)).finally(() => working.delete(one));
    working.add(one);
  }

  /** What never got as far as a chat. */
  function pass(run: RunRow, how: How, note: string | null): void {
    // One that could not begin was not heard: the sender may call again with the same number.
    scheduleRuns.change(run.id, { state: 'over', how, note: note?.slice(-2000) ?? null, endedAt: now(), callNumber: how === 'failed' ? null : run.callNumber });
    onOver(scheduleRuns.get(run.id)!);
  }

  // ---- Its beginning

  async function carry(run: RunRow, it: ScheduleRow): Promise<void> {
    try {
      const project = store.shown.projects(store.projects.list()).find(({ id }) => id === it.projectId);
      if (!project) return pass(run, 'failed', say('round.noProject'));
      if (!existsSync(project.path) || !mayOpen(project.path)) return pass(run, 'failed', say('round.noFolder'));
      if (it.checkFirst) {
        scheduleRuns.change(run.id, { state: 'checking' });
        const { exitCode, stopped, tail } = await runCheck(it.checkFirst, { folder: project.path, environment: environment({ project: project.id }), limit: checkLimit, signal: closing.signal });
        // Its time is still there for the next core.
        if (stopped === 'dropped') return;
        if (exitCode !== 0) return pass(run, 'no-need', tail.trim() || null);
      }
      scheduleRuns.change(run.id, { state: 'starting' });
      await open(run, it, project);
    } catch (error) {
      if (!closing.signal.aborted) pass(run, 'failed', (error as Error).message);
    }
  }

  async function open(run: RunRow, it: ScheduleRow, project: ProjectLine): Promise<void> {
    const { opens } = it;
    const goal = opens.kind === 'goal' ? store.goals.get(opens.goalId) : null;
    const start = await startFor(it.adapter, it.projectId);
    // With which of several accounts is what the person has set when it begins, not what it was when they made the schedule.
    const wished = it.options ? { ...it.options, account: start.options.account } : start.options;
    const isThere = start.permissions.includes(wished.permission);
    const options = isThere ? wished : { ...wished, permission: strictest.find((one) => start.permissions.includes(one))! };

    const old = goesOnIn(it);
    const place = old ? { folder: old.folder, branch: old.branch, cutFrom: old.cutFrom, base: null, note: null } : await placeFor(run, it, project);
    const round = goal && (await goals.again(goal.id, place, it.cap));
    const text = messageFor({
      prompt: it.prompt,
      isQuiet: it.quiet,
      notFetched: place.note,
      event: run.event && framed(run.event),
      goal: goal && roundText({
        ...goal,
        round: goal.round + 1,
        last: old ? null : (scheduleRuns.lastTurn(goal.leadChatId)?.words || null),
        wants: settings.of(goal.projectId).wants,
      }),
    });
    if (closing.signal.aborted) return;

    // One step: whoever finds this run either has all of it to do, or nothing.
    const isHeld = store.inOne(() => {
      if (scheduleRuns.get(run.id)?.state !== 'starting') return false;
      // The person has stopped messages there. With nobody at hand they must not go first, and this must not go in their place.
      if (old && chats.queue.isHeldByPerson(old.id)) return true;
      const chatId = old?.id ?? newId();
      const messageId = newId();
      const at = now();
      if (!old) {
        store.chats.add({ id: chatId, projectId: it.projectId, title: it.name, adapter: it.adapter, options, folder: place.folder, branch: place.branch, cutFrom: place.cutFrom, createdAt: at });
        settings.fix(chatId, it.projectId);
        if (place.branch !== null) folderIsNew(store, chatId);
      }
      if (!isThere && !old) chats.say(chatId, 'warning', () => say('round.stricter'));
      const its = round?.(chatId);
      scheduleRuns.change(run.id, { state: 'running', beganAt: at, chatId, messageId, wasUnread: old?.unread ?? false, ...(its && { goalId: goal!.id, goalRound: its.round }) });
      // With words of a stranger in it, no judge of the agent may take it for the person's will.
      chats.queue.send(chatId, { id: messageId, text, files: [], ...(run.event && { from: 'app' as const }) });
      return false;
    });
    if (isHeld) pass(run, 'asks', say('round.held'));
  }

  /** The chat it goes on in, if there still is one to go on in. */
  /** Null: it opens a chat of its own. */
  function goesOnIn(it: ScheduleRow): Chat | null {
    const { opens } = it;
    if (opens.kind === 'new' || (opens.kind === 'goal' && !opens.sameChat)) return null;
    const id = (opens.kind === 'goal' && store.goals.get(opens.goalId)?.leadChatId) || scheduleRuns.ofSchedule(it.id).find((run) => run.chatId)?.chatId;
    const chat = id ? store.chats.get(id) : null;
    return chat && chat.archivedAt === null && chat.adapter === it.adapter && chat.projectId === it.projectId && existsSync(chat.folder) ? chat : null;
  }

  async function placeFor(run: RunRow, it: ScheduleRow, project: ProjectLine): Promise<NonNullable<RunRow['place']>> {
    if (!it.ownFolder) return { folder: project.path, branch: null, cutFrom: null, base: null, note: null };
    // The core before this one may have made it.
    if (run.place && existsSync(run.place.folder)) return run.place;
    const place = await makeFolder(project, it.name);
    scheduleRuns.change(run.id, { place });
    return place;
  }

  // ---- While it runs

  /** What belongs to it is at work, or will be by itself. */
  function isAtWork(run: RunRow): boolean {
    const chat = store.chats.get(run.chatId!)!;
    if (chat.turnId || chat.background.length > 0 || chat.goesOnAt !== null) return true;
    const isWaiting = !chat.queueHeld && store.chats.lines([chat.id])[0]!.queue.some(({ id }) => id === run.messageId);
    if (isWaiting) return true;
    const helpers = [...scheduleRuns.family(chat.id)].filter((id) => id !== chat.id);
    return store.chats.lines(helpers).some((one) => one.state === 'working' || one.state === 'asking' || one.background.length > 0 || (one.queue.length > 0 && !one.queueHeld));
  }

  function watch(run: RunRow): void {
    if (isAtWork(run)) {
      resting.get(run.id)?.();
      resting.delete(run.id);
    } else if (!resting.has(run.id)) {
      resting.set(run.id, clock.at(now() + moment, () => {
        resting.delete(run.id);
        const is = scheduleRuns.get(run.id);
        if (is?.state !== 'running' || isAtWork(is) || finishing.has(is.id)) return;
        finishing.add(is.id);
        inBackground(finish(is).finally(() => finishing.delete(is.id)));
      }));
    }
  }
  const running = () => scheduleRuns.open().filter(({ state }) => state === 'running');
  const deaf = store.onChange(({ chats: changed }) => {
    if (changed.length > 0 && !closing.signal.aborted) for (const run of running()) watch(run);
  });

  /** A permission nobody answers must not hold the night, and the times after it. */
  function refuseOld(): void {
    const old = store.asks.listOpen().filter(({ ask, askedAt }) => ask.kind === 'permission' && askedAt + hour <= now());
    if (old.length === 0) return;
    for (const run of running()) {
      const family = scheduleRuns.family(run.chatId!);
      for (const { chatId, askId, ask } of old) {
        if (!family.has(chatId) || ask.kind !== 'permission') continue;
        const no = ask.choices.filter(({ allows }) => !allows).sort((a, b) => Number(b.lasts === 'once') - Number(a.lasts === 'once'))[0];
        scheduleRuns.change(run.id, { refused: scheduleRuns.get(run.id)!.refused + 1 });
        chats.say(chatId, 'warning', () => say('round.refused'));
        if (!no) chats.queue.stop(chatId);
        else inBackground(chats.questions.answer(chatId, askId, { kind: 'choice', choiceId: no.id, note: 'Nobody was there to answer for an hour. Go on without it.' }, 'CinderTrack'));
      }
    }
  }

  /** The cap of a run without a goal; a goal minds its own. To be called with every event of a chat, after it is in the rows. */
  function heard(chatId: string, event: AgentEvent): void {
    if (event.type !== 'used' && event.type !== 'limits') return;
    for (const run of running()) {
      const cap = run.goalId === null ? schedules.get(run.scheduleId)!.cap : null;
      const family = cap === null ? null : scheduleRuns.family(run.chatId!);
      if (cap === null || !family?.has(chatId)) continue;
      const { share } = goals.spentBy(family, run.beganAt!);
      if (share === null || share < cap) continue;
      if (run.how !== 'capped') {
        scheduleRuns.change(run.id, { how: 'capped' });
        chats.say(run.chatId!, 'warning', () => say('round.capReached', { cap: shareIn(language(), cap) }));
      }
      for (const id of family) if (store.chats.get(id)!.turnId) chats.queue.pause(id);
    }
  }

  // ---- Its end

  function endOf(run: RunRow, it: ScheduleRow): { how: How; note: string | null } {
    if (run.how === 'capped') return { how: 'capped', note: null };
    const wasRead = store.rowsOf(run.chatId!, [run.messageId!]).length > 0;
    const turn = wasRead ? scheduleRuns.lastTurn(run.chatId!) : null;
    if (!turn) return store.chats.get(run.chatId!)!.queueHeld ? { how: 'failed', note: inWords(scheduleRuns.lastWarning(run.chatId!)) ?? say('round.neverRead') } : { how: 'stopped', note: null };
    if (turn.how === 'failed') return { how: 'failed', note: inWords(turn.error?.text) };
    if (turn.how === 'lost') return { how: 'failed', note: say('round.lost') };
    if (turn.how !== 'done') return { how: 'stopped', note: null };
    return { how: it.quiet && isNothing(turn.words) ? 'quiet' : 'done', note: null };
  }

  /** What the round of a goal came to. A goal that is still open then gets a question, so that it is seen. Null: its agent goes on by itself, so it is not over. */
  async function roundEnd(run: RunRow, end: ReturnType<typeof endOf>): Promise<{ how: How; note: string | null; changed: boolean | null; files?: RunRow['files'] } | null> {
    const goalId = run.goalId!;
    const isOurs = () => {
      const goal = goals.get(goalId);
      return goal.leadChatId === run.chatId && goal.round === run.goalRound ? goal : null;
    };
    let all = store.goals.get(goalId)?.endedAt === null ? await goals.filesChanged(goalId) : null;
    const goal = isOurs();
    if (!goal) return { ...end, changed: null };
    if (goal.state === 'done') all = (store.settings.get(goalId, 'files') ?? []) as NonNullable<typeof all>;
    const changed = all && all.length > 0;
    const files = all && { count: all.length, list: all.slice(0, mostFiles) };
    const hasEnded = end.how === 'done' || end.how === 'quiet';
    if (changed === false && hasEnded && (goal.state === 'working' || goal.state === 'ready')) {
      goals.nothing(goalId);
      return { ...end, changed, files };
    }
    if (goal.state === 'working' && hasEnded) {
      if (await goals.stoppedShort(goalId, 'done')) return null;
      return { how: 'waits', note: null, changed, files };
    }
    if (goal.state === 'needs-you') return { how: goal.question?.about.kind === 'cap' ? 'capped' : 'waits', note: end.note, changed, files };
    if (goal.state === 'ready' || goal.state === 'landing') return { how: 'waits', note: null, changed, files };
    return { ...end, changed, files };
  }

  async function finish(run: RunRow): Promise<void> {
    const it = schedules.get(run.scheduleId);
    if (!it || closing.signal.aborted) return;
    const plain = endOf(run, it);
    const words = plain.how === 'failed' || plain.how === 'stopped' ? '' : (scheduleRuns.lastTurn(run.chatId!)?.words ?? '');
    const its = run.goalId === null ? { ...plain, changed: null } : await roundEnd(run, plain);
    if (its === null) return;
    const { how, note, changed, files = null } = its;
    if (closing.signal.aborted) return;
    const { share, tokens } = goals.spentBy(scheduleRuns.family(run.chatId!), run.beganAt!);
    const isOver = store.inOne(() => {
      if (scheduleRuns.get(run.id)?.state !== 'running') return false;
      scheduleRuns.change(run.id, { state: 'over', how, note: note?.slice(0, 2000) ?? null, changed, files, found: how === 'quiet' ? null : foundIn(words), endedAt: now(), usedShare: share, usedTokens: tokens });
      const { total } = schedules.get(it.id)!;
      schedules.change(it.id, { total: { runs: total.runs + 1, share: share === null ? total.share : (total.share ?? 0) + share, tokens: total.tokens + tokens } });
      if (how === 'quiet') putAway(run, it);
      return true;
    });
    if (!isOver) return;
    onOver(scheduleRuns.get(run.id)!);
    if (run.place) await tidy(run);
  }

  /** Nothing was said, so nothing is unread; and a chat nobody has anything to do with goes from the list. */
  function putAway({ chatId, messageId, wasUnread }: RunRow, { opens }: ScheduleRow): void {
    const chat = store.chats.get(chatId!)!;
    const stays = opens.kind !== 'new' || chat.pinned || sees(chat.id) || scheduleRuns.wasWritten(chat.id, messageId!);
    store.chats.change(chat.id, { unread: wasUnread, ...(!stays && { archivedAt: now() }) });
  }

  /** The worktree of a run that changed nothing goes; Git itself says whether that is so. */
  async function tidy({ chatId, place }: RunRow): Promise<void> {
    const { branch, base } = place!;
    // A project may be a part of its repository, and so the chat works in a part of the worktree.
    const folder = await topOf(place!.folder);
    if (!branch || !base || !folder) return;
    // Not waited for by a core that closes: a chat the person wrote in meanwhile may go on for hours.
    void chats.without([chatId!], [], async () => {
      const chat = store.chats.get(chatId!)!;
      const project = store.projects.list().find(({ id }) => id === chat.projectId)!;
      if (closing.signal.aborted || !(await removeWorktree(folder, { branch, into: [base] })).gone) return;
      // A session belongs to the folder it was begun in: if somebody goes on here, the agent begins anew with what was said.
      store.chats.change(chat.id, { folder: project.path, branch: null, cutFrom: null, ...noSession });
    }).catch((error) => console.error(`The worktree ${folder} could not be cleared away:`, error));
  }

  let sees: (chatId: string) => boolean = () => false;

  return {
    /** For a run that is `due`. */
    launch(run: RunRow, it: ScheduleRow): void {
      scheduleRuns.change(run.id, { state: it.checkFirst ? 'checking' : 'starting' });
      inBackground(carry(run, it));
    },
    pass,
    goesOnIn,
    /** To be called every so often. An end that could not be written down is tried again. */
    tend(): void {
      running().forEach(watch);
      refuseOld();
    },
    heard,
    /** Whether somebody has this chat before them. */
    onSight(look: typeof sees): void {
      sees = look;
    },
    /** What the last core had under way: what has a chat goes on by itself, all else begins anew. */
    begin(): void {
      for (const run of scheduleRuns.open()) {
        if (run.state === 'running') watch(run);
        else if (run.state !== 'due') scheduleRuns.change(run.id, { state: 'due' });
      }
    },
    async close(): Promise<void> {
      closing.abort();
      deaf();
      for (const callOff of resting.values()) callOff();
      await Promise.all(working);
    },
  };
}

/** Agents that cannot end a turn in silence say so in words. */
const isNothing = (said: string) => said === '' || /^nothing to report[.!]?$/i.test(said);

/** The first line that says something, without the marks of Markdown. */
function foundIn(words: string): string | null {
  const line = words.split('\n').map((one) => one.replace(/^[\s#>*+-]+/, '').replaceAll(/\*\*|__|`/g, '')).find((one) => /[\p{L}\p{N}]/u.test(one));
  return line ? plain(line, 200) : null;
}
