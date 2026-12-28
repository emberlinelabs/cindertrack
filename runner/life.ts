import { createHmac, randomBytes } from 'node:crypto';

import type { LiveAgent } from '../adapters/contract.ts';
import type { Printed, RunnerCommand } from '../protocol/commands.ts';
import type { AgentEvent, Ask } from '../protocol/events.ts';
import { withoutSecrets } from '../protocol/secret.ts';
import { joinGrowth, type Log, type Trouble } from './log.ts';

/**
 * Why a runner is gone. `lost`: it went without a word. `never-began`: nobody ever lived in the folder. Both are found out by the core;
 * the others stand in `state.json`.
 */
export interface Ended {
  why: 'rested' | 'closed' | 'terminated' | 'unreachable' | 'could-not-open' | 'disk' | 'crashed' | 'lost' | 'never-began';
  at: number;
  error?: Trouble;
}

export interface StateFile {
  pid: number;
  /** Milliseconds since 1970. */
  began: number;
  last: number;
  busy: boolean;
  ended?: Ended;
}

export interface Life {
  /** Carries a command out, once per id. Its answer stands in the file; `say` gives it again to who asks again. */
  take(id: string, command: RunnerCommand): void;
  /** A core is there and has everything up to `after`. */
  attached(after: number): void;
  confirm(seq: number): void;
  away(): void;
  leave(why: Ended['why'], error?: Trouble): Promise<void>;
  /** What a command in the background has printed. Nothing of it goes into the file. */
  printed(backgroundId: string): Promise<Printed | null>;
  readonly busy: boolean;
}

interface Parts {
  log: Log;
  open(tell: (event: AgentEvent) => void): Promise<LiveAgent>;
  /** Tells the core how a command went, past the file. */
  say(id: string, error: Trouble | null): void;
  /** There is more in the file. */
  grown(): void;
  changed(busy: boolean): void;
  /** The last thing that happens. */
  over(ended: Ended): void;
  openMs: number;
  /** Null: it stays until it is told to go. */
  restMs: number | null;
  graceMs: number;
}

/** These may not wait behind a message the agent does not take: only they can set it free. */
const atOnce: ReadonlySet<RunnerCommand['type']> = new Set(['stop', 'stop-background', 'answer', 'take-back', 'forget']);

export function troubleOf(error: unknown): Trouble {
  const { code, message } = error as { code?: unknown; message?: unknown };
  const full = code === 'ENOSPC' || code === 'EDQUOT';
  return { code: full ? 'disk-full' : typeof code === 'string' ? code : 'failed', text: typeof message === 'string' ? message : String(error) };
}

export function live({ log, open, say, grown, changed, over, openMs, restMs, graceMs }: Parts): Life {
  const turns = new Set<string>();
  const asks = new Map<string, Ask>();
  let inBackground = false;
  /** The turn that runs is being stopped. */
  let isStopping = false;
  const isBusy = () => turns.size > 0 || asks.size > 0 || inBackground;

  const answers = new Map<string, Trouble | null>();
  /** With what tells an answer from another one under the same id. A secret cannot be read out of it, and it is never written down. */
  const taken = new Map<string, string>();
  const salt = randomBytes(16);
  const printOf = (command: RunnerCommand) => (command.type === 'answer' ? createHmac('sha256', salt).update(JSON.stringify(command.answer)).digest('base64') : '');
  let waiting: { id: string; command: RunnerCommand }[] = [];
  let working = false;

  let agent: LiveAgent | null = null;
  let hasCore = false;
  let confirmed = 0;
  let restTimer: NodeJS.Timeout | undefined;
  let leaving = false;
  let isUsed = false;
  /** The course is closed: what the agent still says comes too late. */
  let deaf = false;

  const rest = () => {
    clearTimeout(restTimer);
    if (restMs === null || leaving || !agent || isBusy() || (hasCore && confirmed < log.last)) return;
    // Begun for a message: until that has come nothing is over, and a busy computer may take its time to bring it.
    restTimer = setTimeout(() => void leave('rested'), isUsed ? restMs : Math.max(restMs, openMs));
  };

  const follow = (event: AgentEvent) => {
    const before = isBusy();
    if (event.type === 'turn-began' || event.type === 'background') isUsed = true;
    if (event.type === 'turn-began') turns.add(event.turnId);
    if (event.type === 'turn-over') {
      turns.delete(event.turnId);
      isStopping = false;
    }
    if (event.type === 'ask') asks.set(event.askId, event.ask);
    if (event.type === 'ask-over') asks.delete(event.askId);
    if (event.type === 'background') inBackground = event.items.length > 0;
    if (isBusy() !== before) changed(!before);
  };

  const record = (told: AgentEvent) => {
    let event = told;
    if (event.type === 'ask-over') {
      const ask = asks.get(event.askId);
      if (!ask) return;
      if (event.answer) event = { ...event, answer: withoutSecrets(ask, event.answer) };
    }
    if (event.type === 'act' && event.state !== 'running' && isStopping) event = { ...event, stopped: true };
    if (deaf) return;
    try {
      log.add(event);
    } catch (error) {
      const trouble = troubleOf(error);
      log.makeRoom();
      endCourse('failed', trouble);
      void leave('disk', trouble);
      return;
    }
    follow(event);
    grown();
    rest();
    // A question nobody can answer any more would keep this process for ever.
    if (event.type === 'turn-over' && !turns.size && !inBackground) for (const askId of [...asks.keys()]) record({ type: 'ask-over', askId, answer: null });
  };
  const growth = joinGrowth(record);

  /** Ends what the agent left open, so that the file never stops in the middle if that can be helped. */
  const endCourse = (how: 'stopped' | 'failed', error?: Trouble) => {
    if (deaf) return;
    deaf = true;
    const last: AgentEvent[] = [...asks.keys()].map((askId) => ({ type: 'ask-over', askId, answer: null }));
    if (inBackground) last.push({ type: 'background', items: [] });
    for (const turnId of turns) last.push({ type: 'turn-over', turnId, how, ...(error && { error }) });
    for (const event of last) {
      try { log.add(event); } catch { /* the core finds the turn open and the runner gone, and calls it lost */ }
      follow(event);
    }
    grown();
  };

  const openTimer = setTimeout(() => void leave('could-not-open', { code: 'open-hangs', text: 'The agent did not open' }), openMs);
  const opened = open((event) => { if (!deaf) growth.tell(event); }).then((ready) => {
    clearTimeout(openTimer);
    agent = ready;
    rest();
    return ready;
  });
  opened.catch((error) => leave('could-not-open', troubleOf(error)));

  /** A message that waits here has not reached the agent: it can still be stopped, or taken back. True: there was one. */
  const dismiss = (error: Trouble, messageId?: string): boolean => {
    const out = waiting.filter(({ command }) =>
      (command.type === 'send' || command.type === 'steer') && (messageId === undefined || command.message.id === messageId));
    waiting = waiting.filter((one) => !out.includes(one));
    for (const one of out) finish(one.id, error);
    return out.length > 0;
  };

  const give = async (command: RunnerCommand): Promise<void> => {
    if (command.type === 'take-back' && dismiss({ code: 'taken-back', text: 'Taken back before the agent was given it' }, command.messageId)) return;
    if (!agent) {
      if (command.type === 'stop') return;
      throw Object.assign(new Error('The agent is not open yet'), { code: 'not-open' });
    }
    if (command.type === 'send') return agent.send(command.message);
    if (command.type === 'stop') return agent.stop();
    if (command.type === 'answer') return agent.answer(command.askId, command.answer);
    // The core counts by itself too, so an agent that cannot hold itself to a cap refuses nothing.
    if (command.type === 'cap') return agent.cap?.(command.tokens);
    // One that keeps no such rules has none to forget.
    if (command.type === 'forget') return agent.forget?.(command.choiceId);
    if (command.type === 'take-back' && agent.takeBack) {
      if (await agent.takeBack(command.messageId)) return;
      throw Object.assign(new Error('The agent has read it already'), { code: 'too-late' });
    }
    if (command.type === 'steer' && agent.steer) return agent.steer(command.message);
    if (command.type === 'now' && agent.now) return agent.now(command.messageId);
    if (command.type === 'change' && agent.change) return agent.change(command.options);
    if (command.type === 'fold' && agent.fold) return agent.fold(command.keep);
    if (command.type === 'stop-background' && agent.stopBackground) return agent.stopBackground(command.backgroundId);
    throw Object.assign(new Error('This agent cannot do that.'), { code: 'cannot' });
  };
  const finish = (id: string, error: Trouble | null) => {
    answers.set(id, error);
    try {
      log.note({ did: id, ...(error && { error }) });
      grown();
    } catch {
      say(id, error);
    }
  };
  const carryOut = async (id: string, command: RunnerCommand) => {
    let trouble: Trouble | null = null;
    try {
      try {
        log.note({ doing: id });
      } catch (error) {
        if (command.type !== 'stop') throw error;
      }
      await give(command);
    } catch (error) {
      trouble = troubleOf(error);
    }
    finish(id, trouble);
  };
  const work = async () => {
    if (working) return;
    working = true;
    if (!agent && !(await opened.catch(() => null))) return;
    for (let next = waiting.shift(); next; next = waiting.shift()) await carryOut(next.id, next.command);
    working = false;
  };

  const take = (id: string, command: RunnerCommand) => {
    const known = taken.get(id);
    const answer = answers.get(id);
    // One the agent did not take was none: whoever comes with another hears why, and may try again.
    if (answer) return say(id, answer);
    if (known !== undefined && known !== printOf(command)) return say(id, { code: 'already-answered', text: 'Another answer was given before' });
    if (answer === null) return say(id, null);
    if (known !== undefined || leaving) return;
    taken.set(id, printOf(command));
    isUsed = true;
    rest();
    if (command.type === 'stop') {
      dismiss({ code: 'stopped', text: 'Stopped before the agent was given it' });
      isStopping = turns.size > 0;
    }
    if (atOnce.has(command.type)) return void carryOut(id, command);
    waiting.push({ id, command });
    void work();
  };

  const leave = async (why: Ended['why'], error?: Trouble) => {
    if (leaving) return;
    leaving = true;
    isStopping = turns.size > 0;
    clearTimeout(restTimer);
    clearTimeout(openTimer);
    waiting = [];
    let timer: NodeJS.Timeout | undefined;
    const grace = new Promise((resolve) => (timer = setTimeout(resolve, graceMs)));
    await Promise.race([grace, opened.then((ready) => ready.close()).catch(() => {})]);
    clearTimeout(timer);
    try {
      growth.flush();
      endCourse(why === 'crashed' || why === 'could-not-open' ? 'failed' : 'stopped', error);
    } finally {
      // Nothing may keep the process: nobody would come back to end it.
      over({ why, at: Date.now(), ...(error && { error }) });
    }
  };

  return {
    take, leave,
    attached(after) { hasCore = true; confirmed = Math.max(confirmed, after); rest(); },
    confirm(seq) { confirmed = Math.max(confirmed, seq); rest(); },
    away() { hasCore = false; rest(); },
    printed: async (backgroundId) => (await agent?.printed?.(backgroundId)) ?? null,
    get busy() { return isBusy(); },
  };
}
