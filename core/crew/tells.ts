import type { Outgoing } from '../../protocol/commands.ts';
import type { Ask, Answer as Reply } from '../../protocol/events.ts';
import type { ProofKind } from '../../protocol/goals.ts';
import { newId } from '../../protocol/ids.ts';
import type { ChatLine } from '../../protocol/wire.ts';
import type { Answer } from '../agent-tools/tools.ts';
import { Refused } from '../goals/states.ts';
import type { AskRow } from '../store/asks.ts';
import type { Chat } from '../store/chats.ts';
import type { End, HelperRow, News } from '../store/helpers.ts';
import type { CrewPorts } from './crew.ts';
import { leftIn } from './folders.ts';
import { askedText, endText, mostAsked, permissionText, questionText, silentText, tooLong } from './report.ts';

export interface TellPorts extends Pick<CrewPorts, 'store' | 'settings' | 'goals' | 'chats' | 'files' | 'clock' | 'abilitiesOf' | 'isForPerson'> {
  isAtWork(chat: Chat): boolean;
  /** The goal waits at its budget: nothing sets its maker going. */
  isCapped(goalId: string | null): boolean;
  lineOf(chatId: string): ChatLine;
  meanwhile(what: string, work: Promise<unknown>): void;
  isReady(): boolean;
  isClosed(): boolean;
}

type Permission = Extract<Ask, { kind: 'permission' }>;

/** Ends that come within this time are told together. */
const settles = 1000;

const yes = (text: string): Answer => ({ ok: true, text });
const no = (text: string): Answer => ({ ok: false, text });
const startsAnew = yes('CinderTrack is starting anew. Your helpers go on, and their ends come as messages.');
const kinds: Record<NonNullable<HelperRow['role']>, ProofKind> = { reader: 'read', breaker: 'tried' };

/** What a parent hears of its helpers, each thing once: as the answer of a call that waits, or as a message. A question it leaves goes on to the person. */
export function tellsOf(ports: TellPorts) {
  const { store, settings, goals, chats, files, clock, abilitiesOf, isForPerson, isAtWork, isCapped, lineOf, meanwhile, isReady, isClosed } = ports;
  const { helpers: rows, outbox } = store;
  const { now } = clock;
  const waiters = new Map<string, Set<() => void>>();
  const settling = new Map<string, () => void>();

  // ---- What a helper asks

  const questionId = (row: HelperRow, askedAt: number) => `${row.id}.q${askedAt}`;
  /**
   * What is about the task is for an agent to answer, never a plan that would open a wider mode, or a secret. A permission only where the person
   * lets it, and only for a parent that is not asked itself: any other could have a helper do what it may not.
   */
  function isForParent(row: HelperRow, { ask, askId }: AskRow): boolean {
    const parent = store.chats.get(row.parentChatId)!;
    if (ask.kind === 'permission') {
      const { how, parentAllows } = settings.helpersOf(parent.id, parent.projectId);
      const helper = store.chats.get(row.id)!;
      return how !== 'off' && parentAllows === true && ['auto', 'free'].includes(parent.options.permission) && !['read', 'plan'].includes(helper.options.permission) &&
        // One that CinderTrack itself puts, such as for a terminal, is answered elsewhere.
        !askId.startsWith('app:') && yesOf(ask) !== undefined && noOf(ask) !== undefined && !isForPerson(helper, ask) && askedText(ask).length <= mostAsked &&
        // Nobody there would hear of it.
        parent.archivedAt === null && !isCapped(row.goalId);
    }
    return ask.kind === 'question' && !ask.questions.some((one) => one.secret) && settings.ofChat(parent.id, parent.projectId).delegation.how !== 'off';
  }
  const yesOf = ({ choices }: Permission) => choices.find(({ allows, lasts }) => allows && lasts === 'once');
  const noOf = ({ choices }: Permission) => choices.find(({ allows, lasts }) => !allows && lasts === 'once');
  const openAsks = (helperId: string) => store.asks.listOpen().filter((one) => one.chatId === helperId);

  function tendQuestions(row: HelperRow): void {
    const open = openAsks(row.id);
    let asks: HelperRow['asks'] = null;
    for (const one of open) {
      const { ask, askId, askedAt } = one;
      let isPassed = !isForParent(row, one);
      const known = rows.news(questionId(row, askedAt));
      // A permission that has come to the person stays with them, whatever they set meanwhile.
      if (isPassed && ask.kind === 'permission' && known?.body === askId && known.told !== 'passed') rows.changeNews(known.id, { told: 'passed' });
      if (!isPassed) {
        if (!known) {
          rows.addNews({ id: questionId(row, askedAt), helperId: row.id, kind: 'question', body: askId, at: now() });
          tellSoon(row.parentChatId);
        }
        // Two of the same moment share a name, and nobody may answer the one by that of the other.
        isPassed = known !== null && (known.told === 'passed' || known.body !== askId);
      }
      asks = isPassed || asks === 'person' ? 'person' : 'parent';
    }
    if (asks !== row.asks) rows.change(row.id, { asks });
  }

  /** What the words of its parent answer; null: nothing waits for them. A permission is answered by its name, so that no late word allows another one. */
  function answerIn(row: HelperRow, text: string): { askId: string; answer: Reply } | null {
    const open = openAsks(row.id).filter((one) => isForParent(row, one));
    const [, how, id, why] = /^\s*(allow|refuse)\s+(\w+\.q\d+)(?!\w)[\s:,.]*([^]*)$/i.exec(text) ?? [];
    const permissions = open.flatMap(({ ask, askId, askedAt }) => {
      const its = rows.news(questionId(row, askedAt));
      return ask.kind === 'permission' && its?.body === askId && its.told !== 'passed' ? [{ ask, askId, name: its.id }] : [];
    });
    if (id) {
      const its = permissions.find(({ name }) => name === id);
      if (!its) throw new Refused('ask-gone', `Nothing was done: "${id}" does not wait for your answer any more.`);
      if (how!.toLowerCase() === 'refuse') return { askId: its.askId, answer: { kind: 'choice', choiceId: noOf(its.ask)!.id, note: why || 'The agent that gave you this task refuses it.' } };
      if (why) throw new Refused('wrong-answer', `It was not answered. A yes holds for exactly what was asked: "allow ${id}" and no other word. Or refuse it and say what to do instead.`);
      return { askId: its.askId, answer: { kind: 'choice', choiceId: yesOf(its.ask)!.id } };
    }
    for (const { ask, askId } of open) if (ask.kind === 'question') return { askId, answer: replyOf(ask, text) };
    const [first] = permissions;
    if (first) throw new Refused('wrong-answer', `It was not answered. "${row.name}" waits for a permission: give "allow ${first.name}" or "refuse ${first.name} <why>" as task.`);
    return null;
  }

  function pass({ id, helperId }: News): void {
    rows.changeNews(id, { told: 'passed' });
    const row = rows.get(helperId)!;
    if (row.state === 'running') tendQuestions(row);
  }

  /** Those that an agent has left without an answer for so long. */
  function passOld(row: HelperRow, patience: number): void {
    for (const { askedAt } of openAsks(row.id)) {
      const its = rows.news(questionId(row, askedAt));
      if (its && its.told !== 'passed' && now() - its.at >= patience) pass(its);
    }
  }

  /** The words of an agent as an answer to each question; those that offer only choices want one of them. */
  function replyOf(ask: Extract<Ask, { kind: 'question' }>, text: string): Reply {
    const replies = ask.questions.map(({ id, text: asked, options, many, free }) => {
      const named = (many ? text.split(',') : [text]).map((part) => options.find(({ label }) => label.toLowerCase() === part.trim().toLowerCase()));
      if (named.every((one) => one !== undefined)) return [id, { options: named.map((one) => one!.id) }] as const;
      if (free || options.length === 0) return [id, { options: [], text }] as const;
      throw new Refused('wrong-answer', `It was not answered. "${asked}" takes one of these as task, word for word: ${options.map(({ label }) => label).join(' | ')}.`);
    });
    return { kind: 'replies', replies: Object.fromEntries(replies) };
  }

  // ---- What a parent hears

  /** Null: it is of no use any more. */
  async function textOf(news: News, isKnown = false): Promise<string | null> {
    const row = rows.get(news.helperId)!;
    const chat = store.chats.get(row.id)!;
    if (news.kind === 'silent') return silentText(news, { row, chat }, now());
    if (news.kind === 'question') {
      const its = openAsks(row.id).find(({ askId }) => askId === news.body);
      if (!its || !isForParent(row, its)) return null;
      return its.ask.kind === 'question' ? questionText(news, { row }, its.ask) : its.ask.kind === 'permission' ? permissionText(news, { row }, its.ask) : null;
    }
    const its = news.body as End;
    const left = row.ownFolder && row.made ? await leftIn(row.made) : null;
    if (isClosed()) return null;
    const file = tooLong(its.words) ? files.keep(row.parentChatId, { name: `${row.name}.md`, mime: 'text/markdown' }, Buffer.from(its.words)).path : null;
    return endText(news, its, { row, chat, goal: row.goalId ? store.goals.get(row.goalId) : null }, { left, file, proof: proofOf(row), again: isKnown });
  }

  function proofOf(row: HelperRow) {
    if (!row.role || !row.goalId) return null;
    return store.proofs.ofGoal(row.goalId).findLast((one) => one.chatId === row.id && one.kind === kinds[row.role!] && one.at >= (row.beganAt ?? 0)) ?? null;
  }

  function tellSoon(parentId: string): void {
    lookAtWaiters(parentId);
    if (!isReady() || isClosed() || settling.has(parentId) || rows.untold(parentId).length === 0) return;
    settling.set(parentId, clock.at(now() + settles, () => {
      settling.delete(parentId);
      if (!isClosed()) meanwhile(`Telling chat ${parentId} of its helpers`, tell(parentId));
    }));
  }

  /** One message for all that is new. It and the crossing off are one transaction, and from there on it is the queue's to bring it once. */
  async function tell(parentId: string): Promise<void> {
    const parent = store.chats.get(parentId)!;
    const due = rows.untold(parentId).filter((one) => !isCapped(rows.get(one.helperId)!.goalId));
    if (due.length === 0) return;
    const texts = await Promise.all(due.map((one) => textOf(one)));
    const { steer } = await abilitiesOf(parent.adapter);
    if (isClosed()) return;
    store.inOne(() => {
      const parts: string[] = [];
      for (const [index, { id, helperId, kind, body }] of due.entries()) {
        // Somebody may have waited for it meanwhile.
        const its = rows.news(id)!;
        if (its.told !== 'no') continue;
        rows.changeNews(id, { told: 'yes' });
        // The act of the call that waited may have ended only after its parent came to rest.
        if (its.handedSeq !== null && hasReached(parentId, its)) continue;
        // Who may answer can have changed while its text was made.
        const text = kind === 'question' && !openAsks(helperId).some((one) => one.askId === body && isForParent(rows.get(helperId)!, one)) ? null : texts[index]!;
        if (text === null || store.chats.get(parentId)!.archivedAt !== null) continue;
        const row = rows.get(helperId)!;
        if (kind !== 'end' || row.askedIn !== null || !row.goalId) parts.push(text);
        else if (!tellMaker(row, row.goalId, text)) parts.push(text);
      }
      if (parts.length > 0) bring(parentId, parts, steer);
    });
  }

  /** The end of a check a person asked for. False: it goes to the maker like any other. */
  function tellMaker(row: HelperRow, goalId: string, text: string): boolean {
    const { state, endedAt } = goals.get(goalId);
    if (endedAt !== null) return true;
    if (state !== 'ready') return false;
    // It stands with the goal. Only faults set a maker going that has said it is done.
    const proof = proofOf(row);
    if (proof && proof.found! > proof.fixed!) goals.mend(goalId, text);
    return true;
  }

  const oursIn = 'helpers-';
  function bring(parentId: string, parts: string[], canSteer: boolean): void {
    const between = '\n\n';
    // What still waits there grows, so that one turn is enough for all.
    const last = lineOf(parentId).queue.findLast((one) => one.id.startsWith(oursIn));
    if (last && outbox.change(parentId, last.id, [last.text, ...parts].join(between), now())) return;
    const message: Outgoing = { id: `${oursIn}${newId()}`, text: parts.join(between), files: [], from: 'app' };
    chats.queue.leave(parentId, message, canSteer);
  }

  /** The agent shows by the act of its call that it has what it waited for. */
  function hasReached(parentId: string, { id, handedSeq }: News): boolean {
    return rows.actsAfter(parentId, handedSeq!).some(({ body: { act, state, output } }) => {
      if (state !== 'ok') return false;
      if (output?.text) return output.text.includes(id);
      // shortcut: any call that waited passes for the one that got it, until the core is told the id of a call.
      return act.kind === 'other' && act.name.endsWith('helper_wait');
    });
  }

  function tendParent(parentId: string): void {
    lookAtWaiters(parentId);
    const chat = store.chats.get(parentId)!;
    // Its mode may be another one now.
    for (const row of rows.ofParent(parentId)) if (row.asks !== null && row.state === 'running') tendQuestions(row);
    const isIdle = !isAtWork(chat) && (chat.queueHeld || lineOf(parentId).queue.length === 0);
    if (!isAtWork(chat)) {
      for (const one of rows.handed(parentId)) {
        const told = hasReached(parentId, one) ? 'yes' : 'no';
        rows.changeNews(one.id, { told });
        if (told === 'no') tellSoon(parentId);
      }
    }
    if (!isIdle && !chat.queueHeld && chat.archivedAt === null) return;
    for (const row of rows.ofParent(parentId)) {
      if (row.asks === null) continue;
      const its = openAsks(row.id).map(({ askedAt }) => rows.news(questionId(row, askedAt)));
      for (const one of its) if (one && (one.told === 'yes' || (one.told === 'no' && (chat.queueHeld || chat.archivedAt !== null)))) pass(one);
    }
  }

  // ---- Waiting

  /** What this core gave to calls that waited. Of those an earlier one gave nobody knows whether they got there, until an act shows it. */
  const given = new Set<string>();
  const pending = (parentId: string) => [...rows.untold(parentId), ...rows.handed(parentId).filter((one) => !given.has(one.id) && !hasReached(parentId, one))];

  function lookAtWaiters(parentId: string): void {
    for (const look of [...(waiters.get(parentId) ?? [])]) look();
  }

  /** `named` null: all that the parent does not know the end of. */
  async function wait(parentId: string, named: string[] | null, all: boolean, gone: AbortSignal): Promise<Answer> {
    const every = rows.ofParent(parentId).filter((row) => row.askedIn !== null);
    if (every.length === 0) return no('You have no helpers.');
    const news = pending(parentId);
    const ids = named ?? every.filter((row) => row.state !== 'ended' || news.some((one) => one.helperId === row.id)).map((row) => row.id);
    if (ids.length === 0) return yes('None of your helpers works any more, and you were told of every end.');

    return new Promise((resolve, reject) => {
      const its = waiters.get(parentId) ?? new Set();
      const leave = () => {
        its.delete(look);
        if (its.size === 0) waiters.delete(parentId);
        gone.removeEventListener('abort', look);
      };
      const answer = (work: Promise<Answer>) => {
        leave();
        work.then(resolve, reject);
      };
      const look = () => {
        if (gone.aborted) return answer(Promise.resolve(no('Nobody waits any more.')));
        if (isClosed()) return answer(Promise.resolve(startsAnew));
        const untold = pending(parentId).filter((one) => ids.includes(one.helperId));
        const isOver = ids.every((one) => rows.get(one)!.state === 'ended');
        const isUrgent = untold.some((one) => one.kind !== 'end');
        if (untold.length > 0 && (isOver || isUrgent || !all)) return answer(hand(parentId, untold, gone));
        if (isOver) return answer(known(ids));
        const { queue, queueHeld } = lineOf(parentId);
        // The words that began this turn may stand in the queue for a moment still.
        const isNew = (one: string) => !outbox.isAway(parentId, one) || outbox.isSteered(parentId, one);
        if (queueHeld || queue.some(({ from, id }) => from !== 'app' && isNew(id))) answer(Promise.resolve(yes('The person has written to this chat or stopped it, so nothing is waited for. End your turn. Your helpers go on, and their ends come as messages.')));
      };
      waiters.set(parentId, its.add(look));
      gone.addEventListener('abort', look);
      look();
    });
  }

  async function hand(parentId: string, news: News[], gone: AbortSignal): Promise<Answer> {
    const made = await Promise.all(news.map((one) => textOf(one)));
    if (isClosed()) return startsAnew;
    // Only now: what is crossed off before its words are there is lost with a core that goes, and told twice where Git is slow.
    const due = new Set(pending(parentId).map((one) => one.id));
    const texts = made.filter((_, index) => due.has(news[index]!.id));
    // Another call was quicker.
    if (!gone.aborted && !news.some(({ id }) => due.has(id))) return known([...new Set(news.map(({ helperId }) => helperId))]);
    if (gone.aborted) tellSoon(parentId);
    else {
      const { seq } = store.chats.get(parentId)!;
      for (const { id } of news) if (due.has(id)) given.add(id);
      store.inOne(() => news.forEach(({ id }) => due.has(id) && rows.changeNews(id, { told: 'handed', handedSeq: seq })));
    }
    const left = rows.ofParent(parentId).filter((row) => row.state !== 'ended' && row.askedIn !== null);
    return yes([...texts.filter((one) => one !== null), left.length > 0 && `Still at work: ${left.map((row) => row.name).join(', ')}.`].filter(Boolean).join('\n\n'));
  }

  async function known(ids: string[]): Promise<Answer> {
    const ends = ids.map((one) => rows.lastEnd(one)).filter((one) => one !== null);
    const texts = await Promise.all(ends.map((one) => textOf(one, true)));
    return yes(texts.filter((one) => one !== null).join('\n\n') || 'They were stopped before they began.');
  }

  return {
    tendQuestions,
    tendParent,
    tellSoon,
    lookAtWaiters,
    answerIn,
    passOld,
    wait,
    /** Who waits is told that the core goes; what is not told yet waits for the next one. */
    close(): void {
      for (const off of settling.values()) off();
      for (const parentId of [...waiters.keys()]) lookAtWaiters(parentId);
    },
  };
}
