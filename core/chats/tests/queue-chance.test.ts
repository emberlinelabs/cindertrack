import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';

import type { AgentEvent } from '../../../protocol/events.ts';
import type { Telling } from '../../store/outbox.ts';
import { freshStore, tell } from '../../store/tests/help.ts';
import { queueOn, type Trouble } from '../queue.ts';
import { dice } from './dice.ts';

/** A runner with its agent as the contract wants them: a key counts once, and a stop drops what the agent has not read. */
function agentOf(hear: (...events: AgentEvent[]) => void, carried: (key: string, error: Trouble | null) => void, roll: (below: number) => number) {
  const known = new Set<string>();
  const read: string[] = [];
  let line: Telling[] = [];
  let inbox: string[] = [];
  let answers: [string, Trouble | null][] = [];
  let turnId: string | null = null;
  let turns = 0;

  const end = (how: 'done' | 'stopped') => {
    const event = { type: 'turn-over', turnId: turnId!, how } as const;
    turnId = null;
    hear(event);
  };
  const readNext = (...before: AgentEvent[]) => {
    const id = inbox.shift()!;
    read.push(id);
    hear(...before, { type: 'words', itemId: id, who: 'person', full: id });
  };
  const carryOut = ({ key, command }: Telling) => {
    let error: Trouble | null = null;
    if (command.type === 'stop') {
      inbox = [];
      if (turnId) end('stopped');
      const messages = line.filter((one) => one.command.type !== 'stop');
      line = line.filter((one) => one.command.type === 'stop');
      answers.push(...messages.map((one): [string, Trouble] => [one.key, { code: 'stopped', text: '' }]));
    } else if (command.type === 'steer' && !turnId) error = { code: 'no-turn', text: '' };
    else if (command.type === 'steer' || command.type === 'send') inbox.push(command.message.id);
    answers.push([key, error]);
  };
  return {
    read,
    take(told: Telling) {
      if (known.has(told.key)) return;
      known.add(told.key);
      line.push(told);
    },
    isIdle: () => !turnId && line.length + inbox.length + answers.length === 0,
    /** One of the things that may happen next, in any order the socket allows. */
    step() {
      if (line.length > 0 && roll(2)) carryOut(line.shift()!);
      else if (answers.length > 0 && roll(2)) {
        const [answer] = answers.splice(roll(answers.length), 1);
        carried(...answer!);
      } else if (!turnId && inbox.length > 0) {
        turnId = `t${++turns}`;
        readNext({ type: 'turn-began', turnId });
      } else if (turnId && inbox.length > 0 && roll(2)) readNext();
      else if (turnId && !roll(3)) end('done');
    },
  };
}

function round(t: TestContext, roll: (below: number) => number): void {
  const store = freshStore(t);
  let clock = 1_000_000;
  const queue = queueOn({ store, now: () => clock++, language: () => 'en' });
  const agent = agentOf(
    (...events) => store.inOne(() => {
      tell(store, ...events);
      for (const event of events) queue.heard('c', event, clock);
    }),
    (key, error) => queue.carried('c', key, error),
    roll,
  );
  const serve = () => {
    queue.advance('c');
    for (const told of store.outbox.toTell('c')) agent.take(told);
  };

  const written: string[] = [];
  const takenBack: string[] = [];
  const waiting = () => store.chats.lines()[0]!.queue.map(({ id }) => id).filter((id) => !store.outbox.isAway('c', id));
  const message = (id: string) => ({ id, text: id, files: [] });
  const write = () => {
    written.push(`m${written.length + 1}`);
    return message(written.at(-1)!);
  };
  const person = () => {
    const queued = waiting();
    const one = queued[roll(queued.length)];
    const presses = [
      () => queue.send('c', write()),
      () => { const twice = write(); queue.send('c', twice); queue.send('c', twice); },
      () => queue.steer('c', write(), true),
      () => queue.stop('c'),
      () => queue.goOn('c'),
      () => one && queue.move('c', one, roll(4)),
      () => one && queue.steer('c', message(one), true),
      () => { if (one) { void queue.takeBack('c', one); takenBack.push(one); } },
    ];
    presses[roll(presses.length)]!();
  };

  for (let step = 0; step < 120; step++) {
    if (!roll(3)) person();
    serve();
    agent.step();
  }
  for (let step = 0; step < 5000 && !(agent.isIdle() && waiting().length === 0); step++) {
    if (store.chats.get('c')!.queueHeld) queue.goOn('c');
    serve();
    agent.step();
  }
  assert.deepEqual(agent.read.toSorted(), written.filter((id) => !takenBack.includes(id)).toSorted(), 'each is read once, but for those taken back');
}

test('whatever a person presses, and whichever answer comes first: every message is read once', (t) => {
  const roll = dice(t);
  for (let n = 0; n < 60; n++) round(t, roll);
});
