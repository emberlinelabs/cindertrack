import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';

import type { Offer } from '../../../protocol/commands.ts';
import { began, freshStore, options, over, says, tell } from '../../store/tests/help.ts';
import { putInPlace } from '../other-agent.ts';
import { lookedAtAnew, startFor } from '../start.ts';

const abilities = { resume: true, branch: true, tools: 'mcp' } as never;
const hour = 60 * 60_000;
const skill = (id: string) => ({ id, folder: `/skills/${id}` });

/** A chat whose settings, build and clock the test moves. */
function world(t: TestContext) {
  const store = freshStore(t);
  const its = { tools: ['goal_open'], preface: 'first words', skills: [skill('lean')], now: 0 };
  const ports = {
    store, files: { folderOf: () => '/w/files' }, grounds: { has: () => true, temporary: [] }, environment: () => ({}), commands: '', agreed: () => [], now: () => its.now,
    startsWith: () => ({ skills: its.skills, helpers: false, preface: its.preface, offers: its.tools.map((name) => ({ name }) as Offer) }),
  };
  const start = () => startFor(ports as never, store.chats.get('c')!, abilities);
  const change = (part: object) => store.chats.change('c', part);
  const kept = () => store.chats.get('c')!.start!;
  const toolsOf = ({ offers }: ReturnType<typeof start>) => offers?.map(({ name }) => name);
  return {
    store, its, start, change, kept, toolsOf,
    /** Another build looked at it last. */
    update: () => change({ start: { ...kept(), program: '/older/runner' } }),
    /** The person opens a goal, or something like it. */
    ask: (now: Partial<typeof its>) => {
      Object.assign(its, now);
      change({ start: lookedAtAnew(kept()) });
    },
    /** Another agent goes on, or comes back. */
    go: (adapter: string, itemId: string) => {
      store.say('c', { itemId, level: 'info', text: 'came' }, 1);
      putInPlace(store, store.chats.get('c')!, { adapter, options }, itemId);
    },
    isTold: () => !start().prefaceTold,
  };
}

test('the tools of an update wait until the prompt cache of a chat is cold', (t) => {
  const w = world(t);
  w.start();
  w.change({ agentSession: 's', warmUntil: hour });
  w.update();
  Object.assign(w.its, { tools: ['goal_open', 'goal_new'], preface: 'newer words' });
  const warm = w.start();
  assert.deepEqual([w.toolsOf(warm), warm.preface, warm.prefaceTold], [['goal_open'], 'first words', true]);
  w.its.now = hour;
  const cold = w.start();
  assert.deepEqual([w.toolsOf(cold), cold.preface, cold.prefaceTold], [['goal_open', 'goal_new'], 'newer words', false]);
});

test('an update does not wait where there is nothing to spare: a new session, no cache, or a tool that is gone', (t) => {
  const w = world(t);
  w.start();
  w.its.tools = ['goal_open', 'one'];
  w.change({ warmUntil: hour });
  w.update();
  assert.deepEqual(w.toolsOf(w.start()), ['goal_open', 'one'], 'a new session has read nothing yet');
  w.its.tools = ['goal_open', 'one', 'two'];
  w.change({ agentSession: 's', warmUntil: null });
  w.update();
  assert.deepEqual(w.toolsOf(w.start()), ['goal_open', 'one', 'two']);
  w.its.tools = ['goal_open', 'one', 'two under another name'];
  w.change({ warmUntil: hour });
  w.update();
  assert.deepEqual(w.toolsOf(w.start()), ['goal_open', 'one', 'two under another name'], 'the list is another one anyway');
});

test('what the person has asked for, such as a goal, comes at once, however warm the cache is', (t) => {
  const w = world(t);
  w.start();
  w.change({ agentSession: 's', warmUntil: hour });
  w.ask({ tools: ['goal_open', 'goal_prove'], preface: 'A goal is open' });
  const next = w.start();
  assert.deepEqual([w.toolsOf(next), next.preface, next.prefaceTold], [['goal_open', 'goal_prove'], 'A goal is open', false]);
});

test('with new words and skills an agent still hears which ones its session was begun with, until a new session begins', (t) => {
  const w = world(t);
  assert.equal(w.start().begunWith, undefined);
  w.change({ agentSession: 's' });
  const first = { preface: 'first words', skills: [skill('lean')] };
  for (const preface of ['second words', 'third words']) {
    w.ask({ preface, skills: [skill('lean'), skill('land')] });
    const now = w.start();
    assert.deepEqual([now.begunWith, now.preface, now.skills.length], [first, preface, 2]);
  }
  assert.deepEqual(w.start().begunWith, first, 'each of its processes');
  w.change({ agentSession: null });
  assert.equal(w.start().begunWith, undefined);
  w.change({ agentSession: 'new' });
  assert.deepEqual([w.start().begunWith, w.start().preface, w.start().prefaceTold], [undefined, 'third words', true]);
});

test('a session that was begun in the agent’s own program was begun without anything of ours', (t) => {
  const w = world(t);
  w.change({ agentSession: 'theirs' });
  const { begunWith, preface, prefaceTold } = w.start();
  assert.deepEqual([begunWith, preface, prefaceTold], [{ preface: null, skills: [] }, 'first words', false]);
});

test('an agent that comes back hears of a goal that was opened while another one was here, and else goes on as it was', (t) => {
  const w = world(t);
  w.start();
  w.change({ agentSession: 's', warmUntil: hour });
  tell(w.store, began(), says('a', 'One'), over());
  w.go('other', 'came-1');
  w.go('scripted', 'came-2');
  assert.deepEqual([w.start().prefaceTold, w.start().begunWith], [true, undefined]);
  w.go('other', 'came-3');
  w.its.preface = 'A goal is open';
  w.go('scripted', 'came-4');
  const { preface, prefaceTold, begunWith } = w.start();
  assert.deepEqual([preface, prefaceTold, begunWith?.preface], ['A goal is open', false, 'first words']);
});

test('new words are told with each process until a turn has ended with them, so one that could not start takes none along', (t) => {
  const w = world(t);
  w.start();
  w.change({ agentSession: 's' });
  tell(w.store, began(), says('a', 'One'), over());
  w.ask({ preface: 'A goal is open' });
  assert.deepEqual([w.isTold(), w.isTold()], [true, true]);
  tell(w.store, began('t2'), { type: 'turn-over', turnId: 't2', how: 'failed', error: { code: 'x', text: 'x' } });
  assert.equal(w.isTold(), true);
  tell(w.store, began('t3'), { type: 'words', itemId: 'p', who: 'person', full: '/hey' }, over('t3'));
  assert.equal(w.isTold(), true, 'a command that its model never heard of');
  tell(w.store, began('t4'), says('b', 'Two'), over('t4'));
  assert.equal(w.isTold(), false);
});

test('what another agent has answered meanwhile does not count as heard', (t) => {
  const w = world(t);
  w.start();
  w.change({ agentSession: 's' });
  tell(w.store, began(), says('a', 'One'), over());
  w.ask({ preface: 'A goal is open' });
  w.start();
  for (const count of [1, 2]) {
    w.go('other', `gone-${count}`);
    tell(w.store, began(`o${count}`), says(`o-${count}`, 'Theirs'), over(`o${count}`));
    w.go('scripted', `back-${count}`);
  }
  assert.equal(w.isTold(), true);
  tell(w.store, began('t2'), says('b', 'Two'), over('t2'));
  assert.equal(w.isTold(), false);
  w.go('other', 'gone-3');
  w.go('scripted', 'back-3');
  assert.equal(w.isTold(), false, 'what it has heard itself it still knows');
});

test('new words are told again after a summary, and after the chat was taken back to before them', (t) => {
  const w = world(t);
  w.start();
  w.change({ agentSession: 's' });
  tell(w.store, began(), says('a', 'One'), over());
  w.ask({ preface: 'A goal is open' });
  w.start();
  tell(w.store, began('t2'), says('b', 'Two'), { type: 'folded', itemId: 'f', reason: 'full' }, says('b2', 'Still at it'), over('t2'));
  assert.equal(w.isTold(), true);
  tell(w.store, began('t3'), says('c', 'Three'), over('t3'));
  assert.equal(w.isTold(), false);
  w.store.rewind('c', 'b');
  assert.equal(w.isTold(), true);
  tell(w.store, began('t4'), says('d', 'Four'), over('t4'));
  assert.equal(w.isTold(), false);
});
