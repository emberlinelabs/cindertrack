import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { isDeepStrictEqual } from 'node:util';

import type { StartInput } from '../../protocol/commands.ts';
import type { AgentEvent, Answer } from '../../protocol/events.ts';
import { newId } from '../../protocol/ids.ts';
import type { Adapter, LiveAgent } from '../contract.ts';
import { processesBelow, signal } from '../processes.ts';
import { faultsOf, wordsOf } from './faults.ts';

export { faultsOf, wordsOf };

/** What to say to an agent (or to the stand-in behind it) to bring each of these about. */
export interface Situations {
  /** Opens the agent in a folder of its own, anew for each test. */
  start(): StartInput | Promise<StartInput>;
  /** Said back as exactly `says`, in pieces that cut letters in two. Use letters of several bytes and emoji. */
  talk: { text: string; says: string };
  /** One act that ends well, then the turn is done. */
  act: string;
  /** An act that runs until the turn is stopped. An agent of which only words are seen says one before it. */
  hang: string;
  /** The agent asks, and goes on to the end of its turn with this answer. Needed when `abilities.asks` names anything. */
  ask?: { text: string; answer: Answer };
  /** The agent calls a tool the adapter cannot know. */
  unknownTool?: { text: string; name: string };
  /** How long anything may take before it counts as never. */
  limitMs?: number;
}

type Turn = Extract<AgentEvent, { type: 'turn-over' }>;

const turnsOver = (events: readonly AgentEvent[]) => events.filter((event): event is Turn => event.type === 'turn-over');
const isLiving = (pid: number) => signal(pid, 0);
/** Of turns, questions and items, each kind for itself. */
const idsOf = (events: readonly AgentEvent[]) => new Set(events.flatMap((event) => {
  if (event.type === 'turn-began') return `turn ${event.turnId}`;
  if (event.type === 'ask') return `ask ${event.askId}`;
  return 'itemId' in event ? `item ${event.itemId}` : [];
}));

/** The rules of `contract.ts`, tried out on an agent. `makeAdapter` gives the adapter under test. */
export function adapterSuite(name: string, makeAdapter: () => Adapter, situations: Situations): void {
  const adapter = makeAdapter();
  const onlyWords = adapter.abilities.seen === 'words';
  const actRuns = (events: readonly AgentEvent[]) => events.some((event) => (onlyWords ? event.type === 'words' && event.who === 'agent' : event.type === 'act' && event.state === 'running'));
  const limitMs = situations.limitMs ?? 60_000;

  /** Fails with what was told so far if `promise` takes for ever. */
  const inTime = async <T>(what: string, promise: Promise<T>, events: readonly AgentEvent[] = []): Promise<T> => {
    let timer: NodeJS.Timeout | undefined;
    const limit = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${what}: not within ${limitMs} ms. Told so far: ${JSON.stringify(events, null, 1)}`)), limitMs);
    });
    try {
      return await Promise.race([promise, limit]);
    } finally {
      clearTimeout(timer);
    }
  };

  class Chat {
    events: AgentEvent[] = [];
    agent!: LiveAgent;
    #before = new Set(processesBelow(process.pid));
    #seen = new Set<number>();
    #wake = new Set<() => void>();
    #sent = new Set<string>();

    async open(start: StartInput): Promise<this> {
      const told = (event: AgentEvent) => {
        this.events.push(structuredClone(event));
        for (const wake of this.#wake) wake();
      };
      // As a runner does: a new one for each run, so nothing may be looked for in the one of an earlier run.
      const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'cindertrack-scratch-'));
      after(() => fs.rmSync(scratch, { recursive: true, force: true }));
      this.agent = await inTime('open', adapter.open({ scratch, ...start }, told));
      return this;
    }
    async say(text: string): Promise<string> {
      const id = newId();
      this.#sent.add(id);
      await inTime('send', this.agent.send({ id, text, files: [] }), this.events);
      return id;
    }
    faults(over = false): string[] {
      const strange = this.events.filter((event) => event.type === 'words' && event.who === 'person' && !event.parent && !this.#sent.has(event.itemId));
      return [...faultsOf(this.events, over), ...strange.map((event) => `words of a person without the id of their message: ${JSON.stringify(event)}`)];
    }
    async until(what: string, ready: (events: readonly AgentEvent[]) => boolean): Promise<void> {
      let check = () => {};
      const reached = new Promise<void>((resolve) => (check = () => { if (ready(this.events)) resolve(); }));
      this.#wake.add(check);
      check();
      await inTime(what, reached, this.events).finally(() => this.#wake.delete(check));
    }
    /** Says something and waits for the end of the turn that answers it. */
    async turn(text: string): Promise<{ how: Turn['how']; events: AgentEvent[] }> {
      const from = this.events.length;
      await this.say(text);
      await this.until(`the end of the turn after "${text}"`, (events) => turnsOver(events.slice(from)).length > 0);
      const events = this.events.slice(from);
      return { how: turnsOver(events)[0]!.how, events };
    }
    /** The processes of this chat that live now. They are remembered: at the end none of them may live. */
    processes(): number[] {
      const now = processesBelow(process.pid).filter((pid) => !this.#before.has(pid));
      for (const pid of now) this.#seen.add(pid);
      return now;
    }
    async close(): Promise<void> {
      await this.allProcesses();
      try {
        await inTime('close', this.agent.close(), this.events);
        assert.deepEqual(this.faults(true), []);
      } catch (error) {
        // What is left would keep the test run alive for ever.
        for (const pid of this.left()) signal(pid, 'SIGKILL');
        throw error;
      }
      await this.noProcessLeft();
    }
    /** Twice the same, because a shell that has just begun may be about to start another. */
    async allProcesses(): Promise<number[]> {
      for (let before = this.processes(); ; ) {
        await new Promise((resolve) => setTimeout(resolve, 20));
        const now = this.processes();
        if (isDeepStrictEqual(now, before)) return now;
        before = now;
      }
    }
    left(): number[] {
      return [...new Set([...this.#seen, ...this.processes()])].filter(isLiving);
    }
    async noProcessLeft(): Promise<void> {
      const until = Date.now() + limitMs;
      while (this.left().length && Date.now() < until) await new Promise((resolve) => setTimeout(resolve, 20));
      const all = this.left();
      const [head = '', ...rows] = all.length ? spawnSync('ps', ['-o', 'pid,ppid,stat,etime,args', '-p', String(all)], { encoding: 'utf8' }).stdout.trimEnd().split('\n') : [];
      // On its way out (E) or only not fetched yet (Z), it runs nothing any more.
      const staying = rows.filter((row) => !/^\s*\d+\s+\d+\s+\S*[EZ]/.test(row));
      const [pids, names] = [staying.map((row) => parseInt(row)), [head, ...staying].join('\n')];
      for (const pid of pids) signal(pid, 'SIGKILL');
      assert.deepEqual(pids, [], `processes left behind:\n${names}`);
    }
  }

  const open = async (change: Partial<StartInput> = {}) => new Chat().open({ ...(await situations.start()), ...change });
  /** As long as a whole turn of the same agent takes: what would have come by itself has come by then. */
  const aWhile = async () => {
    const other = await open();
    await other.turn(situations.talk.text);
    await other.close();
  };
  const check = (title: string, work: (chat: Chat) => Promise<void>, skip: string | false = false) => {
    test(`${name}: ${title}`, { skip }, async () => {
      const chat = await open();
      try {
        await work(chat);
        assert.deepEqual(chat.faults(), []);
      } catch (error) {
        // The first fault is the one to read; the agent is still closed, so that no process stays.
        await chat.close().catch(() => {});
        throw error;
      }
      await chat.close();
    });
  };
  const noAsk = situations.ask ? false : 'this agent does not ask';

  test(`${name}: what it says it can do is there`, async () => {
    const { abilities } = adapter;
    const chat = await open();
    await chat.close();
    assert.equal(typeof chat.agent.steer === 'function', abilities.steer, 'steer');
    assert.equal(typeof chat.agent.now === 'function', abilities.now === true, 'now');
    // One without it may still take back what it holds itself, which no turn has got yet.
    if (abilities.takesBack) assert.ok(chat.agent.takeBack, 'takeBack');
    assert.equal(typeof chat.agent.change === 'function', abilities.changeInChat, 'change');
    assert.equal(typeof chat.agent.fold === 'function', abilities.fold, 'fold');
    assert.ok(abilities.permissions.length > 0, 'at least one way to act');
    assert.equal(abilities.asks.length > 0, situations.ask !== undefined, 'an agent that asks needs the situation `ask`');
  });

  check('a turn begins and ends once, its words come once and whole', async (chat) => {
    const { how, events } = await chat.turn(situations.talk.text);
    assert.equal(how, 'done');
    assert.equal(wordsOf(events), situations.talk.says);
  });

  check('a second turn is a new one and leaves the first as it is', async (chat) => {
    await chat.turn(situations.talk.text);
    const { how, events } = await chat.turn(situations.talk.text);
    assert.equal(how, 'done');
    assert.equal(wordsOf(events), situations.talk.says);
    assert.equal(turnsOver(chat.events).length, 2);
  });

  check('an act ends before its turn does', async (chat) => {
    const { how, events } = await chat.turn(situations.act);
    assert.equal(how, 'done');
    assert.ok(events.some((event) => event.type === 'act' && event.state === 'ok'), 'no act ended well');
  }, onlyWords ? 'its acts cannot be seen' : false);

  check('stop ends the turn as stopped, and the next message is answered', async (chat) => {
    await chat.say(situations.hang);
    await chat.until('an act that runs', actRuns);
    await inTime('stop', chat.agent.stop(), chat.events);
    await chat.until('the end of the stopped turn', (events) => turnsOver(events).length > 0);
    assert.equal(turnsOver(chat.events)[0]!.how, 'stopped');
    const { how, events } = await chat.turn(situations.talk.text);
    assert.equal(how, 'done');
    assert.equal(wordsOf(events), situations.talk.says);
  });

  check('stop right behind a message is not lost', async (chat) => {
    await chat.say(situations.hang);
    await inTime('stop', chat.agent.stop(), chat.events);
    await chat.say(situations.talk.text);
    await chat.until('the answer to the next message', (events) => wordsOf(events).includes(situations.talk.says) && turnsOver(events).at(-1)?.how === 'done');
  });

  check('stop does nothing when nothing runs, also not to the next turn', async (chat) => {
    await inTime('stop', chat.agent.stop(), chat.events);
    await chat.turn(situations.talk.text);
    await inTime('stop', chat.agent.stop(), chat.events);
    assert.equal((await chat.turn(situations.talk.text)).how, 'done');
    assert.equal(turnsOver(chat.events).length, 2);
  });

  check('a message taken back is never answered, one that was read cannot be taken back', async (chat) => {
    if (!chat.agent.takeBack) return;
    const read = await chat.say(situations.talk.text);
    await chat.until('the end of the turn', (events) => turnsOver(events).length > 0);
    assert.equal(await inTime('takeBack', chat.agent.takeBack(read), chat.events), false);
    const from = chat.events.length;
    await chat.say(situations.hang);
    await chat.until('an act that runs', (events) => actRuns(events.slice(from)));
    const taken = await inTime('takeBack', chat.agent.takeBack(await chat.say(situations.talk.text)), chat.events);
    await inTime('stop', chat.agent.stop(), chat.events);
    await chat.until('the end of the stopped turn', (events) => turnsOver(events.slice(from)).length > 0);
    const { events } = await chat.turn(situations.act);
    if (taken) assert.ok(!wordsOf([...chat.events.slice(from), ...events]).includes(situations.talk.says), 'it was answered all the same');
  });

  check('close in a turn ends it as stopped and leaves no process', async (chat) => {
    await chat.say(situations.hang);
    await chat.until('an act that runs', actRuns);
    await chat.close();
    assert.equal(turnsOver(chat.events)[0]?.how, 'stopped');
    const told = chat.events.length;
    await aWhile();
    assert.equal(chat.events.length, told, 'something was told after close');
  });

  check('close may come twice', async (chat) => {
    await chat.turn(situations.talk.text);
    await chat.close();
  });

  check('when the process of the agent dies, the turn fails once and nothing hangs', async (chat) => {
    await chat.say(situations.hang);
    await chat.until('an act that runs', actRuns);
    // With all it had started: whose parent is gone is out of an adapter's reach.
    const agents = await chat.allProcesses();
    assert.ok(agents.length > 0, 'the agent has no process of its own');
    for (const pid of agents) signal(pid, 'SIGKILL');
    await chat.until('the end of the failed turn', (events) => turnsOver(events).length > 0);
    assert.equal(turnsOver(chat.events)[0]!.how, 'failed');
    // It may refuse the next message or begin again by itself, but it may not leave it hanging.
    const from = chat.events.length;
    const taken = await chat.say(situations.talk.text).then(() => true, (error) => {
      if (String(error).includes('not within')) throw error;
      return false;
    });
    if (taken) await chat.until('the turn after the crash', (events) => turnsOver(events.slice(from)).length > 0);
  });

  test(`${name}: a folder that is not there is refused, with a reason and without a process`, async () => {
    const start = await situations.start();
    const chat = new Chat();
    const wrong = { ...start, folder: path.join(start.folder, 'not-there') };
    await assert.rejects(chat.open(wrong), (error: Error) => error.message.length > 0 && !error.message.includes('not within'));
    await chat.noProcessLeft();
  });

  check('a question waits for its answer, and the turn goes on with it', async (chat) => {
    const { text, answer } = situations.ask!;
    await chat.say(text);
    await chat.until('a question', (events) => events.some((event) => event.type === 'ask'));
    await aWhile();
    assert.equal(turnsOver(chat.events).length, 0, 'the turn ended without an answer');
    const { askId } = chat.events.find((event) => event.type === 'ask')!;
    await inTime('answer', chat.agent.answer(askId, answer), chat.events);
    await chat.until('the end of the turn', (events) => turnsOver(events).length > 0);
    assert.equal(turnsOver(chat.events)[0]!.how, 'done');
    assert.deepEqual(chat.events.filter((event) => event.type === 'ask-over'), [{ type: 'ask-over', askId, answer }]);
  }, noAsk);

  check('an answer to a question that is gone is refused and changes nothing', async (chat) => {
    const { text, answer } = situations.ask!;
    await assert.rejects(inTime('answer', chat.agent.answer('never-asked', answer)), (error: Error) => !error.message.includes('not within'));
    await chat.say(text);
    await chat.until('a question', (events) => events.some((event) => event.type === 'ask'));
    const { askId } = chat.events.find((event) => event.type === 'ask')!;
    await inTime('stop', chat.agent.stop(), chat.events);
    await chat.until('the end of the stopped turn', (events) => turnsOver(events).length > 0);
    assert.deepEqual(chat.events.filter((event) => event.type === 'ask-over'), [{ type: 'ask-over', askId, answer: null }]);
    await assert.rejects(inTime('answer', chat.agent.answer(askId, answer)), (error: Error) => !error.message.includes('not within'));
    assert.equal((await chat.turn(situations.talk.text)).how, 'done');
  }, noAsk);

  check('close with an open question', async (chat) => {
    await chat.say(situations.ask!.text);
    await chat.until('a question', (events) => events.some((event) => event.type === 'ask'));
  }, noAsk);

  check('a tool nobody knows is an act of kind other, with its name', async (chat) => {
    const { events } = await chat.turn(situations.unknownTool!.text);
    const names = events.flatMap((event) => (event.type === 'act' && event.act.kind === 'other' ? event.act.name : []));
    assert.ok(names.includes(situations.unknownTool!.name), `acts of kind other: ${names.join(', ') || 'none'}`);
  }, situations.unknownTool ? false : 'no situation given');

  test(`${name}: a chat goes on after its process is gone`, { skip: adapter.abilities.resume ? false : 'this agent cannot' }, async () => {
    const start = await situations.start();
    const first = await new Chat().open(start);
    await first.turn(situations.talk.text);
    const who = first.events.find((event) => event.type === 'identity');
    await first.close();
    assert.ok(who, 'it never said which session it is');
    const second = await new Chat().open({ ...start, resume: { agentSession: who.agentSession, asNew: false } });
    const { how, events } = await second.turn(situations.talk.text);
    await second.close();
    assert.equal(how, 'done');
    assert.equal(wordsOf(events), situations.talk.says);
    assert.equal(second.events.findLast((event) => event.type === 'identity')?.agentSession ?? who.agentSession, who.agentSession);
    const earlier = idsOf(first.events);
    assert.deepEqual([...idsOf(second.events)].filter((id) => earlier.has(id)), [], 'ids of the first run came again: their rows would be written over');

    const upTo = first.events.findLast((event) => event.type === 'words' && event.who === 'agent');
    assert.ok(upTo && 'itemId' in upTo);
    const back = { ...start, resume: { agentSession: who.agentSession, asNew: adapter.abilities.branch, upTo: upTo.itemId! } };
    if (!adapter.abilities.cutBack) {
      const third = new Chat();
      await assert.rejects(third.open(back), (error: { code?: string }) => error.code === 'cannot-cut', 'it cannot be taken back, and has to say so');
      return third.noProcessLeft();
    }
    const third = await new Chat().open(back);
    assert.equal(wordsOf((await third.turn(situations.talk.text)).events), situations.talk.says);
    await third.close();
  });
}
