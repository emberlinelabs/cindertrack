import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { AgentEvent } from '../../../protocol/events.ts';
import { faultsOf } from '../../testkit/suite.ts';
import { fresh, gone, planOver, read, type News, type State } from '../events.ts';

const own = 'own';
const help = (alive: string[] = []) => ({ now: 5, alive: new Set(alive), keepPicture: () => null });

function chat(more: Partial<State> = {}) {
  let state: State = { ...fresh(own, 'gpt'), ...more };
  const events: AgentEvent[] = [];
  const hear = (method: string, params: object, alive?: string[]) => {
    const before = structuredClone(state);
    const next = read(state, { method, params: { threadId: own, ...params } } as News, help(alive));
    assert.deepEqual(state, before, 'the state before is left as it was');
    state = next.state;
    events.push(...next.events);
    return next.events;
  };
  return {
    events, hear,
    get state() { return state; },
    set(change: Partial<State>) { state = { ...state, ...change }; },
    /** A turn a person asked for. */
    begin(turnId = 't1', awaits: State['awaits'] = { kind: 'message' }) {
      state = { ...state, awaits };
      return hear('turn/started', { turn: { id: turnId } });
    },
    over: (turnId = 't1', status = 'completed', alive?: string[], error: object | null = null) => hear('turn/completed', { turn: { id: turnId, status, error } }, alive),
    item: (at: 'started' | 'completed', item: object, more: object = {}) => hear(`item/${at}`, { turnId: 't1', item, ...more }),
  };
}
const command = (id: string, more: object = {}) => ({ type: 'commandExecution', id, command: `/bin/zsh -lc 'run ${id}'`, cwd: '/p', processId: `p-${id}`, status: 'inProgress', ...more });
const answered = (total: number, last = 110) => ({ turnId: 't1', tokenUsage: { total: { totalTokens: total }, last: { totalTokens: last, inputTokens: 100, cachedInputTokens: 40, cacheWriteInputTokens: 0, outputTokens: 10 }, modelContextWindow: 1000 } });

test('words, thoughts and a person\'s message: they grow, the end replaces them, nothing comes twice', () => {
  const { hear, item, begin, over, events, set } = chat();
  set({ sent: { m1: { id: 'm1', text: 'hello', files: [] } } });
  begin();
  item('started', { type: 'userMessage', id: 'u', clientId: 'm1', content: [{ type: 'text', text: 'hello\n\nAttached' }] });
  item('completed', { type: 'userMessage', id: 'u', clientId: 'm1', content: [{ type: 'text', text: 'hello\n\nAttached' }] });
  item('started', { type: 'reasoning', id: 'r', summary: [], content: [] });
  hear('item/reasoning/summaryPartAdded', { itemId: 'r', summaryIndex: 0 });
  hear('item/reasoning/summaryTextDelta', { itemId: 'r', delta: 'one' });
  hear('item/reasoning/summaryPartAdded', { itemId: 'r', summaryIndex: 1 });
  hear('item/reasoning/summaryTextDelta', { itemId: 'r', delta: 'two' });
  item('completed', { type: 'reasoning', id: 'r', summary: ['one', 'two'], content: [] });
  item('completed', { type: 'reasoning', id: 'empty', summary: [], content: [] });
  item('started', { type: 'agentMessage', id: 'a', text: '' });
  hear('item/agentMessage/delta', { itemId: 'a', delta: 'Hello ' });
  item('completed', { type: 'agentMessage', id: 'a', text: 'Hello there' });
  over();
  assert.deepEqual(events, [
    { type: 'turn-began', turnId: 't1' },
    { type: 'words', itemId: 'm1', who: 'person', full: 'hello' },
    { type: 'thought', itemId: 'r', add: 'one' },
    { type: 'thought', itemId: 'r', add: '\n\n' },
    { type: 'thought', itemId: 'r', add: 'two' },
    { type: 'thought', itemId: 'r', full: 'one\n\ntwo' },
    { type: 'words', itemId: 'a', who: 'agent', add: 'Hello ' },
    { type: 'words', itemId: 'a', who: 'agent', full: 'Hello there' },
    { type: 'turn-over', turnId: 't1', how: 'done' },
  ]);
});

test('a turn nobody sent is woken; a sentence of ours is not shown as a person\'s', () => {
  const { hear, item, begin, over, events } = chat();
  hear('turn/started', { turn: { id: 't0' } });
  assert.deepEqual(events, [{ type: 'turn-began', turnId: 't0', woken: true }]);
  over('t0');
  begin('t1', { kind: 'own' });
  assert.deepEqual(item('started', { type: 'userMessage', id: 'u', clientId: 'ours', content: [{ type: 'text', text: 'Implement the plan.' }] }), []);
  assert.deepEqual(events.at(-1), { type: 'turn-began', turnId: 't1' });
});

test('how a turn ends: stopped, failed with the reason once, and in words a person can use', () => {
  const { begin, over, hear } = chat();
  begin('a');
  assert.deepEqual(over('a', 'interrupted'), [{ type: 'turn-over', turnId: 'a', how: 'stopped' }]);
  assert.deepEqual(over('a', 'interrupted'), [], 'a second end is no end');
  begin('b');
  const error = { message: '{"error":{"message":"No such thing"}}', codexErrorInfo: 'other', additionalDetails: null };
  assert.deepEqual(hear('error', { error, willRetry: false }), []);
  assert.deepEqual(over('b', 'failed', [], error), [{ type: 'turn-over', turnId: 'b', how: 'failed', error: { code: 'other', text: 'No such thing' } }]);
  begin('c');
  assert.deepEqual(hear('error', { error: { message: 'Reconnecting... 1/5' }, willRetry: true }), [{ type: 'said', itemId: 'retry-c', level: 'info', text: 'Reconnecting... 1/5' }]);
  const end = over('c', 'failed', [], { message: 'no', codexErrorInfo: { httpConnectionFailed: { httpStatusCode: 502 } } })[0];
  assert.deepEqual(end, { type: 'turn-over', turnId: 'c', how: 'failed', error: { code: 'httpConnectionFailed', text: 'no' } });
  begin('d');
  const signedOut = over('d', 'failed', [], { message: '401', codexErrorInfo: 'unauthorized' })[0];
  assert.ok(signedOut?.type === 'turn-over' && signedOut.error?.text.includes('codex login'));
});

test('a turn that ends in a shape nobody knows is over, and says so', () => {
  const unread = 'Codex ended the turn in a way this CinderTrack does not understand';
  const ends: [string, object, string][] = [
    ['an error without its message', { turn: { id: 't', status: 'failed', error: { text: 'over capacity', kind: 'x' } } }, unread],
    ['an error that is a word', { turn: { id: 't', status: 'failed', error: 'over capacity' } }, unread],
    ['a status nobody knows', { turn: { id: 't', status: 'expired' } }, unread],
    ['such a status, with a reason', { turn: { id: 't', status: { failed: true }, error: { message: 'Too late', misalignment: 'x' } } }, 'Too late'],
    ['no turn', { turn: null }, unread],
    ['a turn without its id', { turn: { status: 'failed', error: { message: 'no' } } }, 'no'],
    ['a thread that is no text', { threadId: 7, turn: 't' }, unread],
    ['no reason, in a shape that is known', { turn: { id: 't', status: 'failed', error: null } }, 'Codex did not say why'],
  ];
  for (const [what, params, text] of ends) {
    const { begin, hear } = chat();
    begin('t');
    assert.deepEqual(hear('turn/completed', params), [{ type: 'turn-over', turnId: 't', how: 'failed', error: { code: 'other', text } }], what);
  }
  const { begin, hear, item, over, state } = chat();
  begin('t');
  assert.deepEqual(over('t', 'completed', [], { text: 'x' }), [{ type: 'turn-over', turnId: 't', how: 'done' }], 'what is done is done');
  assert.deepEqual(hear('turn/completed', { turn: null }), [], 'a second end is no end');
  assert.equal(state.turn, null);
  begin('t2');
  assert.deepEqual(hear('turn/completed', { threadId: 'stranger', turn: null }), [], 'the end of another thread is not ours');
  item('started', spawned);
  hear('turn/started', helperTurn('child', 'c1'));
  assert.deepEqual(hear('turn/completed', { threadId: 'child', turn: null }).map((event) => event.type === 'act' && [event.itemId, event.state, event.output?.text]), [['h', 'running', unread], ['h', 'failed', unread]]);
});

test('output of a command grows at its end, and the whole takes its place', () => {
  const { begin, item, hear, over, events } = chat();
  begin();
  item('started', command('c'));
  hear('item/commandExecution/outputDelta', { itemId: 'c', delta: 'x'.repeat(5_000) });
  const grown = hear('item/commandExecution/outputDelta', { itemId: 'c', delta: 'end' })[0];
  assert.ok(grown?.type === 'act' && grown.state === 'running');
  assert.equal(grown.output!.text!.length + grown.output!.cut!, 5_003);
  assert.ok(grown.output!.text!.endsWith('xend') && grown.output!.text!.length <= 4096);
  assert.deepEqual(item('completed', command('c', { status: 'completed', aggregatedOutput: 'all', exitCode: 0 })), [
    { type: 'act', itemId: 'c', act: { kind: 'run', command: 'run c', folder: '/p' }, state: 'ok', output: { text: 'all', exitCode: 0 } },
  ]);
  over();
  assert.deepEqual(faultsOf(events, true), []);
});

test('a command still open at the end is in the background if Codex lists it, else it is over', () => {
  const { begin, item, over, events, hear } = chat();
  begin();
  item('started', command('stays'));
  item('started', command('lost'));
  over('t1', 'completed', ['stays']);
  assert.deepEqual(events.slice(-3), [
    { type: 'act', itemId: 'lost', act: { kind: 'run', command: 'run lost', folder: '/p' }, state: 'failed' },
    { type: 'background', items: [{ id: 'stays', kind: 'command', title: 'run stays', since: 5, canStop: true, itemId: 'stays' }] },
    { type: 'turn-over', turnId: 't1', how: 'done' },
  ]);
  assert.deepEqual(item('completed', command('lost', { status: 'failed' })), [], 'its end was told');
  const end = hear('item/completed', { item: command('stays', { status: 'completed', exitCode: 0 }) });
  assert.deepEqual(end.map((event) => event.type), ['act', 'background']);
  assert.deepEqual(faultsOf(events, true), []);
});

test('Codex thinks on while a command runs: that command is in the background already', () => {
  const { begin, item, hear, over, events } = chat();
  begin();
  item('started', command('server'));
  assert.deepEqual(item('started', { type: 'agentMessage', id: 'same', text: '' }), [], 'the same answer may go on beside it');
  hear('thread/tokenUsage/updated', answered(110));
  assert.equal(item('started', { type: 'reasoning', id: 'r', summary: [], content: [] })[0]?.type, 'background');
  // Stop ends what the turn was at, not what had been left running before.
  item('started', command('now'));
  over('t1', 'interrupted', ['server', 'now']);
  assert.deepEqual(events.slice(-2).map((event) => (event.type === 'act' ? [event.itemId, event.state] : event.type)), [['now', 'failed'], 'turn-over']);
  assert.deepEqual(faultsOf(events), []);
});

test('what Codex used: only what is new, without counting cached twice; an old sum counts nothing', () => {
  const { begin, hear } = chat();
  const context = { used: 110, size: 1000 };
  assert.deepEqual(hear('thread/tokenUsage/updated', answered(9_000)), [{ type: 'used', model: 'gpt', input: 0, cacheRead: 0, cacheWritten: 0, output: 0, context }], 'a chat gone on with');
  begin();
  assert.deepEqual(hear('thread/tokenUsage/updated', answered(9_110)), [{ type: 'used', model: 'gpt', input: 60, cacheRead: 40, cacheWritten: 0, output: 10, context }]);
  assert.deepEqual(hear('thread/tokenUsage/updated', answered(9_110)), []);
});

test('windows of the plan go by their length, and a sparse piece of news keeps the rest', () => {
  const { hear } = chat();
  const window = (usedPercent: number, windowDurationMins: number) => ({ usedPercent, windowDurationMins, resetsAt: 100 });
  assert.deepEqual(hear('account/rateLimits/updated', { rateLimits: { limitId: 'codex', primary: window(50, 10_080), secondary: window(100, 300) } }), [
    { type: 'limits', limits: [{ id: '7d', share: 0.5, resetsAt: 100_000, blocked: false }, { id: '5h', share: 1, resetsAt: 100_000, blocked: true }] },
  ]);
  assert.deepEqual(hear('account/rateLimits/updated', { rateLimits: { limitId: 'codex', primary: null, secondary: null } }), []);
  const next = hear('account/rateLimits/updated', { rateLimits: { limitId: 'codex', primary: window(60, 10_080), secondary: null } })[0];
  assert.deepEqual(next?.type === 'limits' && next.limits.map((limit) => [limit.id, limit.share]), [['7d', 0.6], ['5h', 1]]);
});

test('what one may spend in a month is a limit too, unless it has no bound, and holds the chat only when Codex says so', () => {
  const { hear } = chat();
  const spends = (limit: unknown, used: string, spendControlReached: boolean | null = null, resetsAt = 100) => hear('account/rateLimits/updated', { rateLimits: { limitId: 'codex', primary: null, secondary: null, spendControlReached, individualLimit: { unit: 'usd', limit, used, remainingPercent: 100, resetsAt } } });
  const month = (share: number, blocked: boolean) => [{ type: 'limits', limits: [{ id: 'month', share, resetsAt: 100_000, blocked }] }];
  for (const none of ['unlimited', '0', null]) assert.deepEqual(spends(none, '0'), []);
  assert.deepEqual(spends('50.00', '12.50'), month(0.25, false));
  assert.deepEqual(spends('0', '3.00'), month(1, false));
  assert.deepEqual(spends('50.00', '51.20', true), month(1, true));
  assert.deepEqual(spends('50.00', '51.20'), [], 'nothing said of it is no end of it');
  assert.deepEqual(spends('80.00', '40.00', false), month(0.5, false));
  spends('50.00', '51.20', true);
  assert.deepEqual(spends('50.00', '5.00', null, 200), [{ type: 'limits', limits: [{ id: 'month', share: 0.1, resetsAt: 200_000, blocked: false }] }], 'a new month');
});

test('a goal is told with its use and its budget, and its end once', () => {
  const { hear } = chat();
  const goal = { objective: 'win', status: 'active', tokenBudget: 250, tokensUsed: 70 };
  assert.deepEqual(hear('thread/goal/cleared', {}), []);
  assert.deepEqual(hear('thread/goal/updated', { goal }), [{ type: 'native-goal', text: 'win', state: 'active', stands: 'at-work', used: 70, cap: 250 }]);
  assert.deepEqual(hear('thread/goal/updated', { goal }), []);
  assert.deepEqual(hear('thread/goal/cleared', {}), [{ type: 'native-goal', text: null }]);
});

test('each word of Codex for how its goal stands is one of ours, and one nobody knows is unknown', () => {
  const { hear } = chat();
  const stands = (status: string) => hear('thread/goal/updated', { goal: { objective: 'win', status, tokensUsed: 0 } }).map((event) => event.type === 'native-goal' && event.stands);
  const words = ['active', 'paused', 'blocked', 'usageLimited', 'budgetLimited', 'complete', 'constructor'];
  assert.deepEqual(words.flatMap(stands), ['at-work', 'paused', 'stuck', 'stuck', 'stuck', 'reached', 'unknown']);
});

test('the context is folded by a person or because it is full, and told once', () => {
  const { begin, item, hear, over } = chat();
  begin('t1', { kind: 'fold' });
  assert.deepEqual(item('started', { type: 'contextCompaction', id: 'f' }), [{ type: 'folding', on: true }]);
  assert.deepEqual([...item('completed', { type: 'contextCompaction', id: 'f' }), ...hear('thread/compacted', { turnId: 't1' })], [{ type: 'folded', itemId: 'f', reason: 'person' }]);
  over();
  begin('t2');
  assert.deepEqual(item('completed', { type: 'contextCompaction', id: 'g' }), [{ type: 'folded', itemId: 'g', reason: 'full' }]);
});

test('the to-do list is one act that changes, and never a failed one', () => {
  const { begin, hear, over, events } = chat();
  begin();
  hear('turn/plan/updated', { turnId: 't1', plan: [{ step: 'a', status: 'inProgress' }] });
  hear('turn/plan/updated', { turnId: 't1', plan: [{ step: 'a', status: 'completed' }, { step: 'b', status: 'pending' }] });
  over();
  assert.deepEqual(events.at(-2), { type: 'act', itemId: 'plan-t1', act: { kind: 'plan', steps: [{ text: 'a', state: 'done' }, { text: 'b', state: 'open' }] }, state: 'ok' });
  assert.deepEqual(faultsOf(events, true), []);
});

test('a plan is asked about at the end of its turn, which is over with the answer', () => {
  const plan = chat();
  plan.begin('t1', { kind: 'message', plan: true });
  plan.item('completed', { type: 'plan', id: 'p', text: '# Do' });
  const ask = plan.over()[0];
  assert.ok(ask?.type === 'ask');
  assert.deepEqual(ask.ask, { kind: 'plan', text: '# Do' });
  const last = planOver(plan.state, { kind: 'plan', agreed: true }, 'done');
  assert.deepEqual(last.events, [{ type: 'ask-over', askId: ask.askId, answer: { kind: 'plan', agreed: true } }, { type: 'turn-over', turnId: 't1', how: 'done' }]);
  assert.equal(last.state.turn, null);
  assert.deepEqual(faultsOf([...plan.events, ...last.events], true), []);
});

test('a plan inside the words is taken out of them, also without its end', () => {
  const { begin, item, over } = chat();
  begin('t1', { kind: 'message', plan: true });
  assert.deepEqual(item('completed', { type: 'agentMessage', id: 'a', text: 'Here:\n<proposed_plan>\n# Do' }), [{ type: 'words', itemId: 'a', who: 'agent', full: 'Here:' }]);
  const ask = over()[0];
  assert.deepEqual(ask?.type === 'ask' && ask.ask, { kind: 'plan', text: '# Do' });
});

const helperTurn = (thread: string, turnId: string, status?: string) => ({ threadId: thread, turn: { id: turnId, ...(status && { status, error: null }) } });
const spawned = { type: 'subAgentActivity', id: 'h', kind: 'started', agentThreadId: 'child', agentPath: '/root/reader', model: 'small' };

test('a helper: its first words may come before it is known, its end is not the turn\'s', () => {
  const { begin, item, hear, over, events } = chat();
  begin();
  assert.deepEqual(hear('turn/started', helperTurn('child', 'c1')), []);
  assert.deepEqual(hear('item/completed', { threadId: 'child', item: { type: 'agentMessage', id: 'w', text: 'early' } }), []);
  assert.deepEqual(item('started', spawned), [
    { type: 'act', itemId: 'h', act: { kind: 'helper', title: 'reader', model: 'small' }, state: 'running' },
    { type: 'words', itemId: 'w', who: 'agent', full: 'early', parent: 'h' },
  ]);
  assert.deepEqual(item('completed', spawned), []);
  assert.deepEqual(hear('item/started', { threadId: 'child', item: { type: 'userMessage', id: 'u', clientId: null, content: [{ type: 'text', text: 'its task' }] } }), []);
  hear('item/started', { threadId: 'child', item: command('hc') });
  const end = hear('turn/completed', helperTurn('child', 'c1', 'completed'));
  assert.deepEqual(end.map((event) => event.type === 'act' && [event.itemId, event.state, event.parent]), [['hc', 'failed', 'h'], ['h', 'ok', undefined]]);
  over();
  assert.deepEqual(faultsOf(events, true), []);
});

test('a helper that outlives the turn is in the background, and more work for it is a new row', () => {
  const { begin, item, hear, over, events } = chat();
  begin();
  item('started', { type: 'collabAgentToolCall', id: 'h', tool: 'spawnAgent', status: 'inProgress', receiverThreadIds: [], prompt: 'Read it\nall', model: '' });
  hear('thread/started', { threadId: undefined, thread: { id: 'child', agentNickname: 'Tesla' } });
  item('completed', { type: 'collabAgentToolCall', id: 'h', tool: 'spawnAgent', status: 'completed', receiverThreadIds: ['child'], prompt: 'Read it\nall', model: 'small' });
  assert.deepEqual(events.at(-1), { type: 'act', itemId: 'h', act: { kind: 'helper', title: 'Read it', agent: 'Tesla', model: 'small', wish: 'Read it\nall' }, state: 'running' });
  hear('turn/started', helperTurn('child', 'c1'));
  const [used] = hear('thread/tokenUsage/updated', { threadId: 'child', ...answered(110) });
  assert.ok(used?.type === 'used' && used.model === 'small' && used.aside, 'the turn keeps the model of the chat');
  assert.deepEqual(over()[0], { type: 'background', items: [{ id: 'h', kind: 'helper', title: 'Read it', since: 5, canStop: true, itemId: 'h' }] });
  assert.deepEqual(hear('turn/completed', helperTurn('child', 'c1', 'completed')).map((event) => event.type), ['act', 'background']);
  begin('t2');
  const again = hear('turn/started', helperTurn('child', 'c2'))[0];
  assert.ok(again?.type === 'act' && again.itemId === 'c2' && again.state === 'running');
  over('t2');
  hear('turn/completed', helperTurn('child', 'c2', 'interrupted'));
  assert.deepEqual(faultsOf(events, true), []);
});

test('a helper that could not begin has failed', () => {
  const { begin, item, over, events } = chat();
  begin();
  item('completed', { type: 'collabAgentToolCall', id: 'h', tool: 'spawnAgent', status: 'failed', receiverThreadIds: [], prompt: 'x' });
  over();
  assert.deepEqual(events.at(-2), { type: 'act', itemId: 'h', act: { kind: 'helper', title: 'x', wish: 'x' }, state: 'failed' });
});

test('when Codex is gone, everything open is over, the turn last', () => {
  const c = chat();
  c.begin();
  c.item('started', command('server'));
  c.over('t1', 'completed', ['server']);
  c.begin('t2');
  c.item('started', command('now'));
  c.hear('turn/plan/updated', { turnId: 't2', plan: [{ step: 'a', status: 'pending' }] });
  const last = gone(c.state, 'failed', { code: 'agent-gone', text: 'x' }).events;
  assert.deepEqual(last.map((event) => (event.type === 'act' ? [event.itemId, event.state] : event.type)), ['background', ['server', 'failed'], ['now', 'failed'], ['plan-t2', 'ok'], 'turn-over']);
  assert.deepEqual(last.at(-1), { type: 'turn-over', turnId: 't2', how: 'failed', error: { code: 'agent-gone', text: 'x' } });
  assert.deepEqual(faultsOf([...c.events, ...last], true), []);
});

test('what Codex\'s own judge decided is shown, and kept for the request it passes on', () => {
  const c = chat();
  c.begin();
  c.hear('item/autoApprovalReview/completed', { reviewId: 'v', targetItemId: 'c', review: { status: 'denied', riskLevel: 'high', rationale: 'It deletes' }, action: { type: 'command', command: 'rm -rf /', cwd: '/p' } });
  const text = 'Codex\'s judge: denied, risk high. It deletes (rm -rf /)';
  assert.deepEqual(c.events.at(-1), { type: 'said', itemId: 'v', level: 'warning', text });
  assert.equal(c.state.verdicts.c, text);
});

test('warnings once, another model by name, and news nobody knows changes nothing', () => {
  const { hear } = chat();
  assert.equal(hear('warning', { threadId: null, message: 'careful' })[0]?.type, 'said');
  assert.deepEqual(hear('warning', { threadId: null, message: 'careful' }), []);
  const moved = hear('model/rerouted', { fromModel: 'gpt', toModel: 'other', turnId: 't' });
  assert.deepEqual(moved.map((event) => event.type), ['said', 'identity']);
  assert.deepEqual([...hear('thread/teleported', { to: 1 }), ...hear('item/started', { item: 'no item' }), ...hear('turn/started', {})], []);
});
