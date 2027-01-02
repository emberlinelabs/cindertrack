import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { AgentEvent } from '../../../protocol/events.ts';
import { newCourse, type Heard } from '../course.ts';
import { read } from '../events.ts';
import { sdk } from '../sdk.ts';

// The messages have the shape the real program sent on 2026-12-24 (2.1.358), without the fields that nothing here reads.
const session = 'session-1';
const model = 'claude-sonnet-5-6';
let count = 0;
const heard = (message: object) => ({ uuid: `u${++count}`, session_id: session, ...message }) as unknown as Heard;

const handed = (uuid: string, text = uuid) => ({ type: 'handed' as const, uuid, message: { id: `m-${uuid}`, text, files: [] } }) satisfies Heard;
const init = (uuids?: string[], more: object = {}) => heard({ type: 'system', subtype: 'init', model, ...(uuids && { user_message_uuids: uuids }), ...more });
const echo = (uuid: string) => heard({ type: 'user', uuid, isReplay: true, parent_tool_use_id: null, message: { role: 'user', content: [{ type: 'text', text: 'x' }] } });
const part = (event: object) => heard({ type: 'stream_event', parent_tool_use_id: null, event });
const starts = (id: string) => part({ type: 'message_start', message: { id, model, usage: { input_tokens: 100, cache_read_input_tokens: 1000, cache_creation_input_tokens: 10, output_tokens: 1 } } });
const opens = (type: string, index = 0) => part({ type: 'content_block_start', index, content_block: { type } });
const adds = (text: string, index = 0) => part({ type: 'content_block_delta', index, delta: { type: 'text_delta', text } });
const ends = (output: number) => part({ type: 'message_delta', delta: {}, usage: { input_tokens: null, output_tokens: output } });
const block = (content: object, more: object = {}) => heard({ type: 'assistant', parent_tool_use_id: null, message: { model, content: [content] }, ...more });
const says = (text: string, more: object = {}) => block({ type: 'text', text }, more);
const calls = (id: string, name: string, input: object, more: object = {}) => block({ type: 'tool_use', id, name, input }, more);
const returns = (id: string, content: string, result: unknown = {}, more: object = {}, meta: object = {}) =>
  heard({
    type: 'user', parent_tool_use_id: null, tool_use_result: result, tool_result_meta: [{ id, ...meta }], ...more,
    message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content, is_error: typeof result === 'string' }] },
  });
const task = (subtype: string, more: object) => heard({ type: 'system', subtype, ...more });
const listed = (...tasks: object[]) => task('background_tasks_changed', { tasks });
const usageOf = (input: number, output: number) => ({ inputTokens: input, outputTokens: output, cacheReadInputTokens: 0, cacheCreationInputTokens: 0, contextWindow: 1_000_000 });
const over = (uuids?: string[], more: object = {}) =>
  heard({ type: 'result', subtype: 'success', is_error: false, result: '', permission_denials: [], modelUsage: {}, origin: { kind: 'human' }, ...(uuids && { user_message_uuids: uuids }), ...more });
const synthetic = (text: string, more: object = {}) => heard({ type: 'assistant', parent_tool_use_id: null, message: { model: '<synthetic>', content: [{ type: 'text', text }] }, ...more });

function play(...messages: Heard[]): AgentEvent[] {
  const course = newCourse(false);
  return messages.flatMap((message, at) => read(course, message, at));
}
const only = <T extends AgentEvent['type']>(events: AgentEvent[], ...types: T[]) => events.filter((event): event is Extract<AgentEvent, { type: T }> => types.includes(event.type as T));
/** The course in short: what began and ended, and what was said. */
const short = (events: AgentEvent[]) =>
  events.flatMap((event) => {
    if (event.type === 'turn-began') return `[${event.turnId}${event.woken ? ' woken' : ''}`;
    if (event.type === 'turn-over') return `${event.how}${event.error ? ` ${event.error.code}: ${event.error.text}` : ''}]`;
    if (event.type === 'words') return `${event.who}: ${event.full ?? `+${event.add}`}`;
    if (event.type === 'act') return `${event.itemId} ${event.state}`;
    return [];
  });

// As in a runner, which has it before anything is heard.
await sdk(process.env);

test('words grow piece by piece and the whole takes the same place', () => {
  const events = play(handed('a'), init(['a']), echo('a'), starts('r1'), opens('text'), adds('caf'), adds('é'), says('café'), ends(20), over(['a']));
  assert.deepEqual(only(events, 'words'), [
    { type: 'words', itemId: 'm-a', who: 'person', full: 'a' },
    { type: 'words', itemId: 'r1/0', who: 'agent', add: 'caf' },
    { type: 'words', itemId: 'r1/0', who: 'agent', add: 'é' },
    { type: 'words', itemId: 'r1/0', who: 'agent', full: 'café' },
  ]);
  assert.deepEqual(short(events), ['[a', 'person: a', 'agent: +caf', 'agent: +é', 'agent: café', 'done]']);
});

test('a stream that breaks and begins anew leaves nothing of its first try', () => {
  const retry = task('api_retry', { attempt: 1, max_retries: 10, retry_delay_ms: 600, error: 'unknown' });
  const events = play(handed('a'), init(['a']), starts('r1'), opens('text'), adds('half '), retry, starts('r2'), opens('text'), adds('whole'), says('whole'), over(['a']));
  const rows = new Map(only(events, 'words').map((event) => [event.itemId, event.full]));
  assert.deepEqual([...rows], [['m-a', 'a'], ['r1/0', ''], ['r2/0', 'whole']]);
  assert.match(only(events, 'said')[0]!.text, /tries again in 1 s \(1 of 10\)/);
});

const beats = (tool: string, id: string, of: string | null = null) => heard({ type: 'tool_progress', tool_use_id: id, tool_name: tool, parent_tool_use_id: of, elapsed_time_seconds: 30, heartbeat: true });
const hookBeats = (event: string, of: string, times = 0) => beats(event, `hook-${event}-${of}-heartbeat-${times}`, of);

test('a hook that runs for long is an act, once, until its tool has a result, Claude goes on or the turn ends', () => {
  const events = play(
    handed('a'), init(['a']), calls('t1', 'Bash', { command: 'x' }), hookBeats('PreToolUse', 't1'), calls('t2', 'Bash', { command: 'y' }), listed(), hookBeats('PreToolUse', 't1', 1), returns('t2', 'y'),
    returns('t1', 'x'), hookBeats('PreCompact', 'c1'), starts('r1'), hookBeats('Stop', 's1'), over(['a']), hookBeats('Stop', 's1', 1),
  );
  assert.deepEqual(short(events), [
    '[a', 'person: a', 't1 running', 'hook-PreToolUse-t1 running', 't2 running', 't2 ok', 'hook-PreToolUse-t1 ok', 't1 ok', 'hook-PreCompact-c1 running', 'hook-PreCompact-c1 ok', 'hook-Stop-s1 running', 'hook-Stop-s1 ok', 'done]',
  ]);
  assert.deepEqual(only(events, 'act').find(({ itemId }) => itemId === 'hook-Stop-s1')!.act, { kind: 'other', name: 'Stop hook', input: {} });
});

test('a hook before a tool is over once the tool itself runs, and one of a subagent stands under it', () => {
  const inside = { parent_tool_use_id: 'help' };
  const events = play(handed('a'), init(['a']), calls('help', 'Agent', { description: 'look', prompt: 'p' }), calls('t1', 'Bash', { command: 'x' }, inside), hookBeats('PreToolUse', 't1'), starts('r1'), beats('Bash', 't1', 'help'));
  assert.deepEqual(short(events).slice(-2), ['hook-PreToolUse-t1 running', 'hook-PreToolUse-t1 ok']);
  assert.equal(only(events, 'act').at(-1)!.parent, 'help');
});

test('the input for a screen that breaks off is taken back; one that came whole is not', () => {
  const writes = (index: number, id: string, name = 'mcp__cindertrack__surface_put') => part({ type: 'content_block_start', index, content_block: { type: 'tool_use', id, name, input: {} } });
  const more = (index: number, partial_json: string) => part({ type: 'content_block_delta', index, delta: { type: 'input_json_delta', partial_json } });
  const told = play(handed('a'), init(['a']), starts('m1'), writes(0, 'one'), more(0, '{"a"'), more(0, ':1}'), writes(1, 'read', 'Read'), more(1, '{"b":'), calls('one', 'mcp__cindertrack__surface_put', { a: 1 }), writes(2, 'two'), more(2, '{"c'), starts('m2'));
  const piece = (itemId: string, at: number, add: string | null) => ({ type: 'writing', itemId, tool: 'surface_put', at, add });
  assert.deepEqual(told.filter(({ type }) => type === 'writing'), [piece('one', 0, '{"a"'), piece('one', 4, ':1}'), piece('two', 0, '{"c'), piece('two', 3, null)]);
});

test('an old chat closes the work of its last process before the turn: those results are not its end', () => {
  const old = (id: string) => task('task_notification', { task_id: id, tool_use_id: `t-${id}`, status: 'stopped', reason: 'unfinished_at_resume', summary: 'x' });
  const empty = over(undefined, { origin: { kind: 'task-notification' } });
  assert.deepEqual(short(play(old('1'), init(), empty, init(), empty)), [], 'without a message nothing is a turn');
  const events = play(handed('a'), old('1'), init(), empty, init(['a']), says('hello'), over(['a']));
  assert.deepEqual(short(events), ['[a', 'person: a', 'agent: hello', 'done]']);
});

test('background work wakes Claude: a turn of its own, that begins when it speaks', () => {
  const events = play(handed('a'), init(['a']), says('started'), over(['a']), init(), says('it is done'), over(undefined, { origin: { kind: 'task-notification' } }));
  assert.equal(only(events, 'turn-began')[1]!.woken, true);
  assert.deepEqual(short(events).slice(-3).map((line) => line.replace(/u\d+/, 'u')), ['[u woken', 'agent: it is done', 'done]']);
});

test('a steered message stands where Claude read it', () => {
  const events = play(handed('a'), init(['a']), calls('t1', 'Bash', { command: 'x' }), handed('b'), returns('t1', 'ok'), echo('b'), says('both'), over(['a', 'b']));
  assert.deepEqual(short(events), ['[a', 'person: a', 't1 running', 't1 ok', 'person: b', 'agent: both', 'done]']);
});

test('a turn that makes way for a message goes on with it, and is not stopped; without one that waits it ends', () => {
  const cut = (why: string) => over(['a'], { subtype: 'error_during_execution', is_error: true, errors: [], terminal_reason: why });
  const way = { type: 'gives-way' } as const;
  const events = play(handed('a'), init(['a']), starts('r1'), opens('text'), adds('half'), handed('b'), way, says('half'), cut('aborted_streaming'), init(['b']), says('at once'), over(['b']));
  assert.deepEqual(short(events), ['[a', 'person: a', 'agent: +half', 'agent: half', 'person: b', 'agent: at once', 'done]']);
  assert.equal(short(play(handed('a'), init(['a']), handed('b'), way, { type: 'taken-back', uuid: 'b' }, cut('aborted_tools'))).at(-1), 'stopped]');
  assert.equal(short(play(handed('a'), init(['a']), handed('b'), way, { type: 'stop-asked' }, cut('aborted_tools'))).at(-1), 'stopped]');
});

test('messages that wait begin the next turn together; a later one goes on waiting', () => {
  const events = play(handed('a'), init(['a']), handed('b'), handed('c'), says('1'), over(['a']), handed('d'), init(['b', 'c']), echo('b'), echo('c'), says('2'), over(['b', 'c']));
  assert.deepEqual(short(events), ['[a', 'person: a', 'agent: 1', 'done]', '[b', 'person: b', 'person: c', 'agent: 2', 'done]']);
});

test('ends: failed though it says success, stopped and never failed, and one reason', () => {
  const failed = synthetic('Not logged in · Please run /login', { error: 'authentication_failed' });
  assert.deepEqual(short(play(handed('a'), init(['a']), failed, over(['a'], { is_error: true, result: 'Not logged in · Please run /login' }))), [
    '[a', 'person: a', 'failed authentication_failed: Not logged in · Please run /login]',
  ]);
  const aborted = over(['a'], { subtype: 'error_during_execution', is_error: true, errors: ['[ede_diagnostic] x'], terminal_reason: 'aborted_tools' });
  const mark = heard({ type: 'user', parent_tool_use_id: null, message: { role: 'user', content: [{ type: 'text', text: '[Request interrupted by user for tool use]' }] } });
  assert.deepEqual(short(play(handed('a'), init(['a']), calls('t1', 'Bash', { command: 'x' }), { type: 'stop-asked' }, mark, aborted, synthetic('No response requested.'))), [
    '[a', 'person: a', 't1 running', 't1 failed', 'stopped]',
  ]);
  const start = over(undefined, { subtype: 'error_during_execution', is_error: true, origin: undefined, errors: ['No conversation found'], startup_failure_reason: 'resume_target_not_found' });
  assert.deepEqual(short(play(handed('a'), start)).at(-1), 'failed resume_target_not_found: No conversation found]');
});

test('a limit is one only when the plan refused and the reply failed for it', () => {
  const event = (status: string) =>
    heard({ type: 'rate_limit_event', rate_limit_info: { status, rateLimitType: 'five_hour', resetsAt: 1798123709, unifiedWindows: { five_hour: { utilization: 1, resetsAt: 1798123709, status }, seven_day: { utilization: 0.25, resetsAt: 0, status: 'allowed' } } } });
  const busy = synthetic('Server is temporarily limiting requests', { error: 'rate_limit' });
  const end = over(['a'], { is_error: true });
  assert.deepEqual(only(play(event('rejected')), 'limits')[0]!.limits, [
    { id: 'five_hour', share: 1, resetsAt: 1798123709000, blocked: true },
    { id: 'seven_day', share: 0.25, resetsAt: null, blocked: false },
  ]);
  const code = (...messages: Heard[]) => only(play(handed('a'), init(['a']), ...messages, end), 'turn-over')[0]!.error!.code;
  assert.equal(code(event('rejected'), busy), 'limit');
  assert.equal(code(busy), 'rate_limit');
  assert.equal(code(event('rejected'), event('allowed'), busy), 'rate_limit');
  assert.equal(code(synthetic("You've hit your 5-hour limit", { error: 'rate_limit' })), 'limit');
  assert.equal(short(play(handed('a'), init(['a']), event('rejected'), says("You've reached your goal"), over(['a']))).at(-1), 'done]');
});

test('what the person may want to write next is told as such, and nothing that is empty', () => {
  const suggests = (suggestion: string) => heard({ type: 'prompt_suggestion', suggestion });
  assert.deepEqual(only(play(handed('a'), init(['a']), says('Done'), over(['a']), suggests(' Now the tests\n'), suggests(' ')), 'suggested'), [{ type: 'suggested', text: 'Now the tests' }]);
});

test('what a helper says and does belongs to it, and its task is not said twice', () => {
  const inside = { parent_tool_use_id: 'h1', agent_id: 'task1' };
  const events = play(
    handed('a'), init(['a']), calls('h1', 'Agent', { description: 'Look', prompt: 'p' }),
    task('task_started', { task_id: 'task1', run_id: '1', tool_use_id: 'h1', description: 'Look', is_backgrounded: false }),
    heard({ type: 'user', ...inside, message: { role: 'user', content: [{ type: 'text', text: 'p' }] } }),
    calls('t2', 'Bash', { command: 'ls' }, inside), returns('t2', 'x', undefined, inside), says('report', inside),
    task('task_notification', { task_id: 'task1', run_id: '1', tool_use_id: 'h1', status: 'completed', summary: 'report' }),
    returns('h1', 'frame', { status: 'completed', resolvedModel: 'claude-haiku-5-5', content: [{ type: 'text', text: 'report' }] }), over(['a']),
  );
  assert.deepEqual(only(events, 'act', 'words').filter((event) => event.parent).map((event) => event.itemId.replace(/u\d+/, 'u')), ['t2', 't2', 'u']);
  assert.deepEqual(only(events, 'act').at(-1), {
    type: 'act', itemId: 'h1', state: 'ok', output: { text: 'report' }, act: { kind: 'helper', title: 'Look', wish: 'p', model: 'claude-haiku-5-5' },
  });
  assert.deepEqual(only(events, 'background'), [], 'a helper the turn waits for is not behind it');
});

const behind = [handed('a'), init(['a']), calls('t1', 'Bash', { command: 'x', run_in_background: true })];
const entry = { task_id: 'b1', run_id: '1', task_type: 'local_bash', description: 'x' };
const begun = task('task_started', { ...entry, tool_use_id: 't1', is_backgrounded: true });
const launched = returns('t1', 'Command running in background with ID: b1', { backgroundTaskId: 'b1' });
const ended = (status: string, more: object = {}) => task('task_notification', { task_id: 'b1', run_id: '1', tool_use_id: 't1', status, summary: 'x completed (exit code 0)', ...more });

test('where a command behind the turn prints is known: by its own field, or by what Claude is told', () => {
  const course = newCourse(false);
  const where = (told: string, result: object) => {
    for (const heard of [...behind, listed(entry), begun, returns('t1', told, { backgroundTaskId: 'b1', ...result })]) read(course, heard as Heard, 1);
    return course.background.prints.get('b1');
  };
  assert.equal(where('x', { backgroundOutputPath: '/run/a b/tasks/b1.output' }), '/run/a b/tasks/b1.output');
  course.acts.set('t1', { name: 'Bash', input: {}, act: { kind: 'run', command: 'x' }, settled: false });
  course.background.prints.clear();
  assert.equal(where('Command running in background with ID: b1. Output is being written to: /run/a b/tasks/b1.output. You will be notified', {}), '/run/a b/tasks/b1.output');
  read(course, { type: 'gone', closed: true, error: null }, 1);
  assert.equal(course.background.prints.size, 0);
});

test('work behind a turn stays open over its end, and ends with its own news', () => {
  const events = play(...behind, listed(entry), begun, launched, over(['a']), ended('completed', { output: 'woke\n\n[exited with code 0]\n' }), listed());
  assert.deepEqual(short(events), ['[a', 'person: a', 't1 running', 't1 running', 'done]', 't1 ok']);
  assert.deepEqual(only(events, 'act').at(-1)!.output, { text: 'woke\n', exitCode: 0 });
  assert.deepEqual(only(events, 'background').map(({ items }) => items.map(({ id, itemId, kind }) => ({ id, itemId, kind }))).at(-2), [{ id: 'b1', itemId: 't1', kind: 'command' }]);
  assert.deepEqual(only(events, 'background').at(-1)!.items, []);
});

test('the news and the list come in any order, and one of them may be missing', () => {
  const last = (...news: Heard[]) => {
    const events = play(...behind, listed(entry), begun, launched, over(['a']), ...news);
    return [short(events).at(-1), only(events, 'background').at(-1)!.items.length];
  };
  assert.deepEqual(last(listed(), ended('completed')), ['t1 ok', 0]);
  assert.deepEqual(last(ended('completed')), ['t1 ok', 0], 'the list still names it');
  assert.deepEqual(last(listed(), init()), ['t1 failed', 0], 'no word of its end');
  assert.deepEqual(last(ended('completed', { run_id: '0' })), ['done]', 1], 'news of an earlier run');
  const again = { ...entry, run_id: '2' };
  assert.deepEqual(last(ended('completed'), listed(again)), ['t1 ok', 1], 'begun again');
});

test('what a helper began is shown under it, and by itself once the helper is done', () => {
  const child = { task_id: 'b2', run_id: '1', task_type: 'local_bash', description: 'y', parent_task_id: 'h' };
  const helper = { task_id: 'h', run_id: '1', task_type: 'local_agent', description: 'Look' };
  const events = play(handed('a'), init(['a']), listed(helper), listed(helper, child), task('task_notification', { task_id: 'h', run_id: '1', status: 'completed', summary: '' }));
  assert.deepEqual(only(events, 'background').map(({ items }) => items.map((item) => item.id)), [['h'], ['b2']]);
});

test('a helper of a helper stands within it, also below one that is waited for, but not when the turn itself waits', () => {
  const agent = (id: string, parent?: string) => ({ task_id: id, run_id: '1', task_type: 'local_agent', description: id, ...(parent && { parent_task_id: parent }) });
  const starts = (id: string, parent?: string) => task('task_started', { ...agent(id, parent), tool_use_id: `call-${id}` });
  const last = (...news: Heard[]) => only(play(handed('a'), init(['a']), starts('one'), starts('two', 'one'), starts('three', 'two'), ...news), 'background').at(-1)?.items.map(({ id, within }) => [id, within]);
  assert.deepEqual(last(listed(agent('one'), agent('two', 'one'), agent('three', 'two'))), [['one', undefined], ['two', 'call-one'], ['three', 'call-two']]);
  assert.deepEqual(last(listed(agent('one'), agent('three', 'two'))), [['one', undefined], ['three', 'call-two']], 'the second is waited for by the first');
  assert.deepEqual(last(listed(agent('three', 'two'))) ?? [], [], 'all above it is part of the turn');
  assert.deepEqual(last(listed(agent('one'), agent('two', 'one')), task('task_notification', { task_id: 'one', run_id: '1', status: 'completed', summary: '' })), [['two', undefined]]);
});

test('a wake-up at a time of its own is work behind the turn', () => {
  const crons = [{ id: 'c', schedule: '47 20 * * *', recurring: false, prompt: 'look again' }];
  const events = play(handed('a'), { type: 'waits', crons }, over(['a']), { type: 'waits', crons: [] });
  assert.deepEqual(only(events, 'background').map(({ items }) => items), [[{ id: 'cron-c', title: 'look again', since: 1, kind: 'other', canStop: false }], []]);
});

test('when the process is gone nothing runs any more, and the turn has one end', () => {
  const dead = { type: 'gone', closed: false, error: { code: 'agent-gone', text: 'SIGKILL' } } as const;
  const events = play(...behind, listed(entry), begun, launched, dead);
  assert.deepEqual(short(events).slice(-2), ['t1 failed', 'failed agent-gone: SIGKILL]']);
  assert.deepEqual(only(events, 'background').at(-1)!.items, []);
  assert.equal(short(play(handed('a'), { ...dead, error: null })).at(-1), 'lost]');
  assert.equal(short(play(handed('a'), { type: 'stop-asked' }, dead)).at(-1), 'stopped]');
  assert.equal(short(play(handed('a'), { ...dead, closed: true })).at(-1), 'stopped]');
});

test('the steps are one list of the turn, and one that comes after it is dropped', () => {
  const todo = (id: string, status: string) => calls(id, 'TodoWrite', { todos: [{ content: 'write', status, activeForm: 'writing' }] });
  const events = play(handed('a'), init(['a']), todo('t1', 'in_progress'), returns('t1', ''), todo('t2', 'completed'), returns('t2', ''), todo('t3', 'pending'), over(['a']), returns('t3', ''));
  assert.deepEqual(short(events), ['[a', 'person: a', 'a/steps running', 'a/steps running', 'a/steps ok', 'done]']);
  assert.deepEqual(only(events, 'act').at(-1)!.act, { kind: 'plan', steps: [{ text: 'write', state: 'done' }] });
});

test('steps that Claude keeps as tasks are the same list', () => {
  const events = play(
    handed('a'), init(['a']), calls('t1', 'TaskCreate', { subject: 'one' }), returns('t1', '', { task: { id: '1', subject: 'one' } }),
    calls('t2', 'TaskUpdate', { taskId: '1', status: 'in_progress' }), returns('t2', '', { success: true }),
  );
  assert.deepEqual(only(events, 'act').map(({ act }) => act.kind === 'plan' && act.steps[0]!.state), ['open', 'doing']);
});

test('refused is not failed; a call that failed is shown even when it has a row of its own', () => {
  const events = play(
    handed('a'), init(['a']), calls('t1', 'Bash', { command: 'x' }), returns('t1', 'no', 'Error: no', {}, { permission_decision: { decision: 'reject' } }),
    calls('t2', 'ExitPlanMode', {}), returns('t2', '<tool_use_error>no plan</tool_use_error>', 'Error: no plan'), calls('t3', 'AskUserQuestion', {}), returns('t3', 'answered'),
  );
  assert.deepEqual(short(events).slice(2), ['t1 running', 't1 refused', 't2 failed']);
  const stopped = play(handed('a'), init(['a']), calls('t1', 'Bash', { command: 'x' }), returns('t1', "The user doesn't want to proceed", 'User rejected tool use', {}, { call_ended: 'stopped_during_run' }));
  assert.deepEqual(only(stopped, 'act').at(-1), { type: 'act', itemId: 't1', act: { kind: 'run', command: 'x' }, state: 'failed' });
});

test('tokens: each reply once, the rest at the end, and only the main thread fills the context', () => {
  const events = play(handed('a'), init(['a']), { type: 'window', size: 1_000_000 }, starts('r1'), ends(20), says('sub', { parent_tool_use_id: 'h' }), over(['a'], { modelUsage: { [model]: { ...usageOf(150, 50), cacheReadInputTokens: 1000, cacheCreationInputTokens: 10 } } }));
  assert.deepEqual(only(events, 'used'), [
    { type: 'used', model, input: 100, cacheRead: 1000, cacheWritten: 10, output: 20, context: { used: 1130, size: 1_000_000 } },
    { type: 'used', model, input: 50, cacheRead: 0, cacheWritten: 0, output: 30 },
  ]);
});

test('what another model did beside the turn, such as a request of the program itself, is told as beside it', () => {
  const events = play(handed('a'), init(['a']), starts('r1'), ends(20), over(['a'], { modelUsage: { 'claude-haiku-5-5': usageOf(12, 5) } }));
  assert.deepEqual(only(events, 'used').at(-1), { type: 'used', model: 'claude-haiku-5-5', aside: true, input: 12, cacheRead: 0, cacheWritten: 0, output: 5 });
});

test('how long the cache lives is what the replies of the main thread say, from their beginning on; one that only read had the life of the last', () => {
  const hour = 60 * 60_000;
  const reply = (at: number, long: number, short: number) => {
    const usage = { input_tokens: 1, cache_read_input_tokens: 5, cache_creation_input_tokens: long + short, output_tokens: 1, cache_creation: { ephemeral_1h_input_tokens: long, ephemeral_5m_input_tokens: short } };
    return [[part({ type: 'message_start', message: { id: `r${at}`, model, usage } }), at], [ends(9), at + 1000]] as const;
  };
  const lives = (...replies: (readonly (readonly [Heard, number])[])[]) => {
    const course = newCourse(false);
    return only(replies.flat().flatMap(([message, at]) => read(course, message, at)), 'used').map((event) => event.cacheMs);
  };
  assert.deepEqual(lives(reply(0, 0, 0), reply(5000, 9, 0), reply(9000, 0, 0), reply(20_000, 0, 9)), [undefined, hour - 1000, hour - 1000, 300_000 - 1000]);
  assert.deepEqual(lives(reply(0, 9, 9)), [300_000 - 1000], 'what was said last goes first');
});

test('an old chat brings the sum of its past: it is not counted again', () => {
  const course = newCourse(true);
  const turn = (uuid: string, input: number) => [handed(uuid), init([uuid]), over([uuid], { modelUsage: { [model]: usageOf(input, 0) } })].flatMap((message) => read(course, message, 0));
  assert.deepEqual(only(turn('a', 9000), 'used').map((event) => event.input), []);
  assert.deepEqual(only(turn('b', 9100), 'used').map((event) => event.input), [100]);
});

test('the window under the long name of a model is not taken for the short one', () => {
  const usage = { modelUsage: { 'claude-opus-4-8[1m]': usageOf(1, 1), 'claude-opus-4-8': { ...usageOf(1, 1), contextWindow: 200_000 } } };
  const size = (name: string) => only(play(handed('a'), init(['a'], { model: name }), starts('r'), ends(1), over(['a'], usage)), 'used').at(-1)!.context!.size;
  assert.equal(size('claude-opus-4-8[1m]'), 1_000_000);
  assert.equal(size('claude-opus-4-8'), 200_000);
});

test('how full the context is goes by where Claude folds it, not by all the model could take', () => {
  const its = [handed('a'), init(['a']), starts('r'), ends(20), { type: 'window', size: 400_000 } as const, over(['a'], { modelUsage: { [model]: usageOf(1, 1) } })];
  assert.deepEqual(only(play(...its), 'used').flatMap(({ context }) => context ?? []), [{ used: 1130, size: 400_000 }], 'told at once, and the end of the turn does not undo it');
});

test('what fills the context is told once, when it is another than before, and not with each answer', () => {
  const parts = [{ kind: 'system' as const, tokens: 30 }, { kind: 'messages' as const, tokens: 1100 }];
  const its = [handed('a'), init(['a']), starts('r'), ends(20), { type: 'window', size: 400_000, parts, foldsAt: 300_000 } as const, { type: 'window', size: 400_000, parts, foldsAt: 300_000 } as const, over(['a'])];
  assert.deepEqual(only(play(...its), 'used').flatMap(({ context }) => context ?? []), [{ used: 1130, size: 400_000, parts, foldsAt: 300_000 }]);
});

test('compacting: by the person or by itself; the summary is nobody\'s message', () => {
  const boundary = (trigger: string) => task('compact_boundary', { compact_metadata: { trigger, pre_tokens: 9000, post_tokens: 300 } });
  const summary = heard({ type: 'user', parent_tool_use_id: null, message: { role: 'user', content: 'This session is being continued' } });
  const events = play({ type: 'window', size: 1000 }, { type: 'handed', uuid: 'c', message: null }, boundary('manual'), init(['c']), summary, over(['c']));
  assert.deepEqual(short(events), ['[c', 'done]']);
  assert.equal(only(events, 'folded')[0]!.reason, 'person');
  assert.deepEqual(only(events, 'used')[0]!.context, { used: 300, size: 1000 });
  assert.equal(only(play(boundary('auto')), 'folded')[0]!.reason, 'full');
});

test('what Claude still knows after compacting is told with the line of it, without the notes to itself', () => {
  const boundary = task('compact_boundary', { compact_metadata: { trigger: 'auto', pre_tokens: 9000, post_tokens: 300 } });
  const written = (content: unknown, more = {}) => heard({ type: 'user', isSynthetic: true, parent_tool_use_id: null, message: { role: 'user', content }, ...more });
  const text = 'It goes on.\n\n<system-reminder>\n<tools>Bash</tools>\n</system-reminder>\nSummary:\n1. **The ring**';
  for (const content of [text, [{ type: 'text', text }]]) {
    const [first, second, ...more] = only(play(handed('a'), init(['a']), boundary, written('of a helper', { parent_tool_use_id: 'h' }), written(content), written('a reminder')), 'folded');
    assert.deepEqual([first!.summary, second, more], [undefined, { ...first, summary: 'It goes on.\n\nSummary:\n1. **The ring**' }, []]);
  }
});

test('compacting is told when it begins, and again only when it came to nothing', () => {
  const status = (more: object) => task('status', { status: null, ...more });
  const folding = (...heard: Parameters<typeof play>) => only(play(...heard), 'folding').map(({ on }) => on);
  assert.deepEqual(folding(status({ status: 'compacting' }), status({ compact_result: 'success' })), [true]);
  assert.deepEqual(folding(status({ status: 'compacting' }), status({ compact_result: 'failed', compact_error: 'Too short' })), [true, false]);
  assert.deepEqual(folding(status({ status: 'requesting' })), []);
});

test('a goal: told by the program where it does, read from its words where not, and never called met', () => {
  const told = (value: object | null) => heard({ type: 'active_goal', value });
  assert.deepEqual(only(play(told({ condition: 'g', iterations: 0 }), told({ condition: 'g', iterations: 2, last_reason: 'not yet' }), told(null)), 'native-goal'), [
    { type: 'native-goal', text: 'g', state: 'set', stands: 'at-work' }, { type: 'native-goal', text: 'g', state: 'checked', stands: 'at-work', reason: 'not yet' }, { type: 'native-goal', text: null },
  ]);
  const no = heard({ type: 'user', parent_tool_use_id: null, isSynthetic: true, goal_not_met: true, message: { role: 'user', content: [{ type: 'text', text: 'Stop hook feedback:\n[g]: not blue' }] } });
  const events = play(handed('a'), init(['a']), synthetic('Goal set: g'), says('x'), no, says('y'), over(['a']));
  assert.deepEqual(only(events, 'native-goal'), [
    { type: 'native-goal', text: 'g', state: 'set', stands: 'at-work' }, { type: 'native-goal', text: 'g', state: 'checked', stands: 'at-work', reason: 'not blue' }, { type: 'native-goal', text: null },
  ]);
  const broken = task('notification', { key: 'stop-hook-error', text: 'x' });
  assert.equal(only(play(handed('a'), init(['a']), synthetic('Goal set: g'), broken, over(['a'])), 'native-goal').length, 1, 'a check that broke says nothing');
});

test('a refusal takes back what was said, and another model goes on', () => {
  const events = play(handed('a'), init(['a']), says('I can', { uuid: 'bad' }), task('model_refusal_fallback', { retracted_message_uuids: ['bad'], content: 'Goes on with Opus' }), says('Good'), over(['a']));
  assert.deepEqual(short(events), ['[a', 'person: a', 'agent: I can', 'agent: ', 'agent: Good', 'done]']);
  assert.equal(only(events, 'said')[0]!.text, 'Goes on with Opus');
});

test('who the chat is, is told once, and again when it changes', () => {
  const events = play(init(), init(), init(undefined, { session_id: 'session-2' }));
  assert.deepEqual(only(events, 'identity').map((event) => event.agentSession), ['session-1', 'session-2']);
});
