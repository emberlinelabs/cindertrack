import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { AgentEvent } from '../../../protocol/events.ts';
import { faultsOf } from '../../testkit/suite.ts';
import { diffOf } from '../acts.ts';
import { follow, newCourse, type Course, type Happening } from '../events.ts';
import type { Profile } from '../profile.ts';
import { antigravity } from '../profiles/antigravity.ts';
import { copilot } from '../profiles/copilot.ts';
import { dsh } from '../profiles/dsh.ts';
import { opencode } from '../profiles/opencode.ts';

/** Follows a written sequence. A bare object is an update of the session. */
function told(profile: Profile, ...steps: object[]): AgentEvent[] {
  let course: Course = newCourse('r');
  const all: AgentEvent[] = [];
  for (const step of steps) {
    const happening = ('type' in step ? { at: 1, ...step } : { type: 'update', update: step, at: 1 }) as Happening;
    const before = structuredClone(course);
    const [next, events] = follow(course, happening, profile);
    assert.deepEqual(course, before, 'a course was changed');
    course = next;
    all.push(...events);
  }
  return all;
}
const begin = { type: 'begin', person: { id: 'm1', text: 'hi', files: [] } };
const over = { type: 'over', how: 'done' };
const words = (text: string, more = {}) => ({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text }, ...more });
const thought = (text: string, more = {}) => ({ sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text }, ...more });
const call = (toolCallId: string, more = {}) => ({ sessionUpdate: 'tool_call', toolCallId, title: 'a label', kind: 'execute', status: 'in_progress', rawInput: { command: 'ls' }, ...more });
const update = (toolCallId: string, more = {}) => ({ sessionUpdate: 'tool_call_update', toolCallId, ...more });
const acts = (events: AgentEvent[]) => events.flatMap((event) => (event.type === 'act' ? [event] : []));
const texts = (events: AgentEvent[]) => {
  const rows = new Map<string, string>();
  for (const event of events) if ((event.type === 'words' && event.who === 'agent') || event.type === 'thought') rows.set(event.itemId, (rows.get(event.itemId) ?? '') + event.add);
  return [...rows.values()];
};
const sound = (events: AgentEvent[]) => assert.deepEqual(faultsOf(events), []);

test('a call of OpenCode that runs code is named by the tools that are in it', () => {
  const nameOf = (code: string) => {
    const [last] = acts(told(opencode, begin, call('a', { name: 'execute', title: 'execute', kind: 'other', status: 'pending', rawInput: {} }), update('a', { status: 'completed', rawInput: { code } }), over)).slice(-1);
    return last!.act.kind === 'other' && last!.act.name;
  };
  assert.equal(nameOf('const goal = await tools.cindertrack.goal_open({ title: "Faster", wish: "tools.docs.no(" });\nreturn goal'), 'cindertrack.goal_open');
  assert.equal(nameOf('return tools["team-docs"]["find_page"]({ q: 1 })'), 'team-docs.find_page');
  assert.equal(nameOf('await Promise.all([tools.docs.lookup({}), tools.docs.lookup({}), tools.read({ path: "a" })])'), 'docs.lookup, read');
  assert.equal(nameOf('return 1 + 1'), 'execute');
});

test('words without a name begin a new row when something else came between, but not for a title or the context', () => {
  const title = { sessionUpdate: 'session_info_update', title: 'x' };
  const events = told(antigravity, begin, words('caf'), title, { sessionUpdate: 'usage_update', used: 5, size: 10 }, words('é'), call('a'), update('a', { status: 'completed' }), words('rain'), over);
  sound(events);
  assert.deepEqual(texts(events), ['café', 'rain']);
});

test('thoughts and words under one name are two rows', () => {
  const events = told(dsh, begin, thought('Hm', { messageId: 'x' }), words('Ja', { messageId: 'x' }), over);
  sound(events);
  assert.deepEqual(texts(events), ['Hm', 'Ja']);
});

test('a call that is repeated in an odd order is one act and is told only when something changed', () => {
  const events = told(dsh, begin, call('a'), call('a', { status: 'pending' }), call('a'), update('a', { status: 'completed' }), call('a', { status: 'completed' }), over);
  sound(events);
  assert.deepEqual(acts(events).map((act) => act.state), ['running', 'ok']);
});

test('an id that comes again after its end is a new act, and late news of an old one is nothing', () => {
  const events = told(dsh, begin, call('call_0'), update('call_0', { status: 'completed' }), over, { type: 'begin' }, update('call_0', { status: 'completed' }), call('call_0'), update('call_0', { status: 'failed' }), over);
  sound(events);
  assert.deepEqual(acts(events).map((act) => act.state), ['running', 'ok', 'running', 'failed']);
  assert.equal(new Set(acts(events).map((act) => act.itemId)).size, 2);
});

test('a call waits until it says what it does', () => {
  const events = told(opencode, begin, call('a', { status: 'pending', rawInput: { cwd: '/x' } }), update('a', { status: 'in_progress', rawInput: { command: 'ls -l', cwd: '/x' } }), update('a', { status: 'completed', content: [{ type: 'content', content: { type: 'text', text: 'x' } }], rawOutput: { metadata: { exit: 2 } } }), over);
  const act = { kind: 'run', command: 'ls -l', folder: '/x' };
  assert.deepEqual(acts(events).map(({ act: one, state, output }) => ({ act: one, state, output })), [{ act, state: 'running', output: undefined }, { act, state: 'ok', output: { text: 'x', exitCode: 2 } }]);
});

test('a call that never ended ends with its turn and says that nobody knows', () => {
  const [, last] = acts(told(opencode, begin, call('a'), over));
  assert.equal(last!.state, 'failed');
  assert.match(last!.output!.text!, /never said/);
});

test('a refused call is refused though the agent calls it failed', () => {
  const events = told(opencode, begin, call('a'), { type: 'refused', callId: 'a' }, update('a', { status: 'failed' }), over);
  sound(events);
  assert.equal(acts(events).at(-1)!.state, 'refused');
  assert.match(events.find((event) => event.type === 'said')!.text, /stopped at your refusal/);
  // With words it goes on.
  const goesOn = told(opencode, begin, call('a'), { type: 'refused', callId: 'a', hears: true }, update('a', { status: 'failed' }), over);
  assert.equal(goesOn.some((event) => event.type === 'said'), false);
});

test('an agent that goes on after a refusal did not stop at it', () => {
  const events = told(dsh, begin, call('a'), { type: 'refused', callId: 'a' }, update('a', { status: 'failed' }), words('Then not'), over);
  assert.equal(events.some((event) => event.type === 'said'), false);
});

test('what comes with no turn open is a turn the agent began', () => {
  const events = told(opencode, begin, words('a'), over, words('It has ended'), over);
  sound(events);
  assert.deepEqual(events.flatMap((event) => (event.type === 'turn-began' ? [event.woken ?? false] : [])), [false, true]);
});

const child = { _meta: { 'opencode/child-session': { id: 'ses_c', title: 'look' } } };
const helper = [
  call('h', { kind: 'think', rawInput: { description: 'look', prompt: 'look around' } }),
  { type: 'aside', aside: { type: 'child', session: 'ses_c', title: 'look', state: 'working' } },
  update('h', { status: 'completed', rawOutput: { metadata: { status: 'running', sessionID: 'ses_c' } } }),
];
const childOver = (state: string) => ({ type: 'aside', aside: { type: 'child', session: 'ses_c', title: 'look', state } });

test('a helper works on after the turn: its act stays open, its work is its own, and its end is told', () => {
  const events = told(opencode, begin, ...helper, words('B'), over, words('Ch', child), call('ses_c:1', child), childOver('ok'));
  assert.deepEqual(faultsOf(events, true), []);
  const [first] = acts(events);
  assert.equal(first!.act.kind, 'helper');
  assert.deepEqual(events.flatMap((event) => (event.type === 'background' ? [event.items.map((item) => item.itemId)] : [])), [[first!.itemId], []]);
  assert.equal(events.filter((event) => event.type === 'turn-began').length, 1);
  for (const event of events) if ((event.type === 'words' && event.add === 'Ch') || (event.type === 'act' && event.act.kind === 'run')) assert.equal(event.parent, first!.itemId);
  assert.equal(acts(events).findLast((act) => act.itemId === first!.itemId)!.state, 'ok');
});

test('a helper that was done before its call came back is not kept in the background', () => {
  const [first, created, back] = helper;
  const events = told(opencode, begin, first!, created!, childOver('ok'), back!, over);
  assert.deepEqual(faultsOf(events, true), []);
  assert.equal(events.some((event) => event.type === 'background'), false);
});

test('two helpers of the same title are told apart by the calls that began them, in whatever order they begin', () => {
  const task = (id: string) => call(id, { name: 'task', title: 'look', kind: 'other', rawInput: { description: 'look', prompt: 'x', agent_type: 'explore' } });
  const began = (session: string, callId: string) => ({ type: 'aside', aside: { type: 'child', session, title: 'look', state: 'working', callId } });
  const of = (agentId: string) => ({ _meta: { 'github.com/copilot': { agentId } } });
  const events = told(copilot, begin, task('t1'), task('t2'), began('a1', 't1'), began('a2', 't2'), words('one', { messageId: 'm1', ...of('a1') }), words('two', { messageId: 'm2', ...of('a2') }), over);
  const [first, second] = [...new Set(acts(events).map(({ itemId }) => itemId))];
  assert.deepEqual(events.flatMap((event) => (event.type === 'words' && event.who === 'agent' ? [[event.add, event.parent]] : [])), [['one', first], ['two', second]]);
});

test('what was used after the end of a turn counts with the next one, and only once', () => {
  const used = { type: 'used', model: 'm', input: 1, cacheRead: 0, cacheWritten: 0, output: 2, price: 0.01 };
  const events = told(copilot, begin, over, { type: 'aside', aside: used }, { ...begin, person: { ...begin.person, id: 'm2' } }, over, { ...begin, person: { ...begin.person, id: 'm3' } }, over);
  sound(events);
  assert.deepEqual(events.filter((event) => event.type === 'used'), [{ ...used, aside: true }]);
  assert.equal(events[events.findIndex((event) => event.type === 'used') - 1]!.type, 'turn-began');
});

test('a later round of a helper is in the background again', () => {
  const events = told(opencode, begin, ...helper, over, childOver('ok'), childOver('working'), childOver('failed'));
  assert.deepEqual(faultsOf(events, true), []);
  assert.deepEqual(events.flatMap((event) => (event.type === 'background' ? [event.items.length] : [])), [1, 0, 1, 0]);
});

test('the to-do list is one act that ends with the turn', () => {
  const plan = (status: string) => ({ sessionUpdate: 'plan', entries: [{ content: 'one', status, priority: 'low' }] });
  const events = told(opencode, begin, plan('in_progress'), plan('completed'), over);
  sound(events);
  assert.deepEqual(acts(events).map(({ act, state }) => [act.kind === 'plan' && act.steps[0]!.state, state]), [['doing', 'running'], ['done', 'running'], ['done', 'ok']]);
});

test('the context: 0 is not known yet, and without a size the last one holds', () => {
  const used = (now: number, size?: number) => ({ sessionUpdate: 'usage_update', used: now, size });
  const events = told(antigravity, begin, used(0, 100), used(20, 100), used(30), used(30, 100), over);
  assert.deepEqual(events.flatMap((event) => (event.type === 'used' ? [event.context] : [])), [{ used: 20, size: 100 }, { used: 30, size: 100 }]);
});

test('folding: who wanted it, and that it failed', () => {
  const folded = (status: string, more = {}) => ({ sessionUpdate: 'compaction_update', compactionId: 'c', status, ...more });
  const reasons = told(opencode, { type: 'begin', folding: true }, folded('completed'), over, begin, folded('completed'), folded('failed', { error: 'too short' }), over)
    .flatMap((event) => (event.type === 'folded' ? [event.reason] : event.type === 'said' ? [event.text] : []));
  assert.deepEqual(reasons, ['person', 'full', 'too short']);
  const course = told(opencode, begin, folded('in_progress'), folded('completed'), folded('in_progress'), folded('failed'), over);
  assert.deepEqual(course.flatMap((event) => (event.type === 'folding' ? [String(event.on)] : event.type === 'folded' ? ['folded'] : [])), ['true', 'folded', 'true', 'false']);
});

test('an agent that says nothing of its folding: the end of that turn is the fold, unless it was stopped, failed, or answered as if it were a message', () => {
  const used = (now: number) => ({ sessionUpdate: 'usage_update', used: now, size: 1000 });
  const folds = { type: 'begin', folding: true } as const;
  const seen = (...course: Parameters<typeof told>[1][]) => told(antigravity, ...course).flatMap((event) => (event.type === 'folded' || event.type === 'folding' || event.type === 'turn-over' ? [event.type === 'folded' ? `${event.reason} ${event.blurs}` : event.type] : []));
  assert.deepEqual(seen(folds, used(900), over), ['folding', 'person true', 'turn-over']);
  for (const how of ['stopped', 'failed'] as const) assert.deepEqual(seen(folds, { ...over, how }), ['folding', 'turn-over'], how);
  assert.deepEqual(seen(folds, words('What do you mean?'), over), ['folding', 'turn-over']);
  assert.deepEqual(seen(folds, call('a'), call('a', { status: 'completed' }), over), ['folding', 'turn-over']);
  assert.deepEqual(seen(folds, { sessionUpdate: 'compaction_update', status: 'completed' }, over), ['folding', 'person true', 'turn-over'], 'read in the log beside its terminal, it is told once');
  assert.deepEqual(seen(begin, used(900), over), ['turn-over'], 'a turn like any other');
  // The size it told belongs to what is gone now, and the next that is the same is news.
  const after = told(antigravity, folds, used(900), over, begin, used(900), over).filter(({ type }) => type === 'used');
  assert.equal(after.length, 2);
});

test('what the agent still knows after folding comes whole or in pieces, and never from the time before', () => {
  const text = (words: string) => ({ type: 'text', text: words });
  const folded = (status: string, more = {}) => ({ sessionUpdate: 'compaction_update', compactionId: 'c', status, ...more });
  const piece = (words: string) => ({ sessionUpdate: 'compaction_summary_chunk', compactionId: 'c', content: text(words) });
  const summaries = told(
    opencode, begin, folded('in_progress'), piece('The '), piece('ring'), folded('completed'), folded('completed'),
    piece('lost'), folded('failed'), folded('completed', { summary: [text('Whole')] }), over,
  ).flatMap((event) => (event.type === 'folded' ? [event.summary] : []));
  assert.deepEqual(summaries, ['The ring', undefined, 'Whole']);
});

test('news nobody knows is kept as an act of its name, and the turn goes on', () => {
  const events = told(opencode, begin, { sessionUpdate: 'hologram', height: 3 }, words('a'), over);
  sound(events);
  assert.deepEqual(acts(events)[0]!.act, { kind: 'other', name: 'hologram', input: { height: 3 } });
});

const actFor = (profile: Profile, more: object) => acts(told(profile, begin, call('a', more)))[0]!;

test('acts of each agent by its own field names', () => {
  const as = (title: string, rawInput: object) => actFor(dsh, { title, kind: 'other', rawInput }).act;
  assert.deepEqual(as('bash', { command: 'ls', description: 'lists' }), { kind: 'run', command: 'ls', note: 'lists' });
  assert.deepEqual(as('read', { file_path: '/a', offset: 5, limit: 10 }), { kind: 'read', path: '/a', from: 5, to: 14 });
  assert.deepEqual(as('grep', { pattern: 'x', path: '/a' }), { kind: 'search', query: 'x', where: '/a' });
  assert.deepEqual(as('web_fetch', { url: 'https://a.b' }), { kind: 'fetch', address: 'https://a.b' });
  assert.deepEqual(as('subagent', { description: 'look', prompt: 'look around' }), { kind: 'helper', title: 'look', wish: 'look around' });
  assert.deepEqual(as('todo_write', { todos: [{ content: 'one', status: 'pending' }] }), { kind: 'plan', steps: [{ text: 'one', state: 'open' }] });
  assert.deepEqual(as('edit', { file_path: '/a', old_string: 'x', new_string: 'y' }), { kind: 'change', files: [{ path: '/a', how: 'edit', diff: '@@ -1,1 +1,1 @@\n-x\n+y', added: 1, removed: 1 }] });
  const patch = (...lines: string[]) => as('apply_patch', { input: ['*** Begin Patch', ...lines, '*** End Patch'].join('\n'), sandbox_permissions: 'workspace-write' });
  assert.deepEqual(patch('*** Update File: src/a.js', '@@ here', ' one', '-two', '+three', '*** End of File', '*** Add File: /p/b.js', '+new', '*** Delete File: c.js', '*** Update File: d.js', '*** Move to: e.js'), { kind: 'change', files: [
    { path: 'src/a.js', how: 'edit', diff: '@@ -1,2 +1,2 @@\n one\n-two\n+three', added: 1, removed: 1 }, { path: '/p/b.js', how: 'new', diff: '@@ -0,0 +1,1 @@\n+new', added: 1, removed: 0 },
    { path: 'c.js', how: 'delete' }, { path: 'e.js', how: 'move', from: 'd.js' },
  ] });
  assert.deepEqual(as('teleport', { to: 'x' }), { kind: 'other', name: 'teleport', input: { to: 'x' } });
  const agy = (name: string, args: object) => actFor(antigravity, { name, args, rawInput: undefined, kind: 'other' }).act;
  assert.deepEqual(agy('run_command', { CommandLine: 'ls', Cwd: '/x' }), { kind: 'run', command: 'ls', folder: '/x' });
  assert.equal(agy('write_file', { Path: '/a', Content: 'x' }).kind, 'change');
  const diff = actFor(opencode, { kind: 'edit', rawInput: { path: '/a' }, content: [{ type: 'diff', path: '/a', oldText: null, newText: 'x\n' }] });
  assert.deepEqual(diff.act, { kind: 'change', files: [{ path: '/a', how: 'new', diff: '@@ -0,0 +1,1 @@\n+x', added: 1, removed: 0 }] });
});

test('a patch counts as changed files only where each of its lines is understood, for DSH reads names of files where they are easily overlooked', () => {
  const act = (text: string) => actFor(dsh, { title: 'apply_patch', kind: 'other', rawInput: { input: text } }).act;
  const patch = (...lines: string[]) => act(['*** Begin Patch', ...lines, '*** End Patch'].join('\n'));
  const hidden = [' *** Delete File: /etc/victim', '\t*** Add File: .git/config', '\u0085*** Update File: .env', '\ufeff*** Add File: b', '*** Link File: /etc/passwd', 'words'];
  for (const line of hidden) for (const first of [['*** Add File: src/a', '+x'], ['*** Delete File: src/a'], []]) assert.equal(patch(...first, line, '+y').kind, 'other', JSON.stringify([first, line]));
  assert.equal(patch('*** Update File: .git\u0085', '@@', '-a', '+b').kind, 'other', 'a name with room at its end is another one for DSH');
  assert.equal(patch('*** Add File: a', '+x', '*** Move to: b').kind, 'other');
  assert.equal(patch('*** Update File: a', '@@', '-x', '+y', '*** Move to: b').kind, 'other', 'too late: DSH refuses it');
  assert.deepEqual([act('*** Add File: a\n+x').kind, act('').kind, patch().kind], ['other', 'other', 'other']);
  // Within an update a line with a space before it is a line of the file.
  assert.deepEqual(patch('*** Update File: a.md', '@@', ' *** Add File: b', '-x', '+y'), { kind: 'change', files: [{ path: 'a.md', how: 'edit', diff: '@@ -1,2 +1,2 @@\n *** Add File: b\n-x\n+y', added: 1, removed: 1 }] });
  const two = patch('*** Update File: a', '@@', ' one', '-two', '+three', '@@', ' four', '', '-five', '+six');
  assert.deepEqual(two.kind === 'change' && two.files.map(({ added, removed, diff }) => [added, removed, diff!.split('\n').filter((line) => /^[+-]/.test(line))]), [[2, 2, ['-two', '+three', '-five', '+six']]]);
  const windows = act('*** Begin Patch\r\n*** Add File: a\r\n+x\r\n*** End Patch\r\n');
  assert.deepEqual(windows.kind === 'change' && windows.files.map(({ path, diff }) => [path, diff]), [['a', '@@ -0,0 +1,1 @@\n+x']]);
});

test('a patch of OpenCode over several files names them all', () => {
  const { act } = actFor(opencode, { name: 'apply_patch', title: 'apply_patch', kind: 'edit', locations: [{ path: '/p/a' }, { path: '/p/b' }], rawInput: { patchText: '*** Begin Patch\n*** Add File: a\n+x\n*** Delete File: b\n*** End Patch' } });
  assert.deepEqual(act.kind === 'change' && act.files.map(({ path, how }) => [path, how]), [['a', 'new'], ['b', 'delete']]);
});

test('OpenCode writes a file unasked: that it was not there before stands only in its result', () => {
  const write = (says: string) => {
    const place = { locations: [{ path: '/p/a.txt' }] };
    const events = told(
      opencode, begin, call('a', { name: 'write', title: 'write', kind: 'edit', status: 'pending', locations: [], rawInput: {} }),
      update('a', { status: 'in_progress', kind: 'edit', title: 'write', ...place, rawInput: { path: 'a.txt', content: 'x' } }),
      update('a', { status: 'completed', ...place, content: [{ type: 'content', content: { type: 'text', text: says } }], rawOutput: { metadata: { truncated: false } } }), over,
    );
    return acts(events).map(({ act }) => (act.kind === 'change' ? act.files.map((file) => file.how) : act.kind));
  };
  assert.deepEqual(write('Created file successfully: a.txt'), [['edit'], ['new']]);
  assert.deepEqual(write('Wrote file successfully: a.txt'), [['edit'], ['edit']]);
});

test('notes for the model are taken out of a result, and long ones are cut without cutting a letter', () => {
  const result = (text: string) => [{ type: 'content', content: { type: 'text', text } }];
  const [, done] = acts(told(antigravity, begin, call('a'), update('a', { status: 'failed', content: result('Created At: 1\nCompleted At: 2\nCommand exited with code 3\nout'), rawOutput: {} })));
  assert.deepEqual(done!.output, { text: 'out', exitCode: 3 });
  const [, long] = acts(told(dsh, begin, call('a'), update('a', { status: 'completed', content: result(`x${'🌧'.repeat(50_000)}`) })));
  assert.ok(long!.output!.text!.length < 66_000 && long!.output!.cut! > 30_000);
  assert.ok(long!.output!.text!.isWellFormed());
});

test('diffOf: one hunk with three lines around it', () => {
  assert.deepEqual(diffOf('1\n2\n3\n4\n5\n6\n7\n8\n9\n', '1\n2\n3\n4\nX\nY\n6\n7\n8\n9\n'), { diff: '@@ -2,7 +2,8 @@\n 2\n 3\n 4\n-5\n+X\n+Y\n 6\n 7\n 8', added: 2, removed: 1 });
  assert.deepEqual(diffOf('a', 'a'), { diff: '', added: 0, removed: 0 });
});

test('retries are one line that changes, and a goal is told as one', () => {
  const meta = (_meta: object) => ({ sessionUpdate: 'session_info_update', _meta });
  const events = told(opencode, begin, meta({ 'opencode/retry': { attempt: 2, error: { message: 'busy' } } }), meta({ 'opencode/retry': null }), meta({ 'opencode/retry': { attempt: 3 } }), meta({ 'opencode/goal': { objective: 'make it', status: 'paused', reason: 'tired' } }), over);
  const said = events.flatMap((event) => (event.type === 'said' ? [event] : []));
  assert.equal(said.length, 2);
  assert.equal(new Set(said.map((one) => one.itemId)).size, 1);
  assert.deepEqual(events.find((event) => event.type === 'native-goal'), { type: 'native-goal', text: 'make it', state: 'paused', stands: 'paused', reason: 'tired' });
});

test('DSH tells its goal by the answers of its own tools, where all went well', () => {
  const result = (text: string) => [{ type: 'content', content: { type: 'text', text } }];
  const answer = (id: string, goal: unknown, status = 'completed') => [call(id, { title: status === 'other' ? 'mcp__x__get_goal' : 'get_goal', rawInput: {} }), update(id, { status: status === 'other' ? 'completed' : status, content: result(typeof goal === 'string' ? goal : JSON.stringify({ goal, activation: 'armed' })) })];
  const goal = (phase: string, more = {}) => ({ id: 'goal-1', revision: 1, objective: 'win', phase, roundsStarted: 0, maxGoalRounds: 256, ...more });
  const goals = (...steps: object[][]) => told(dsh, begin, ...steps.flat(), over).flatMap((event) => (event.type === 'native-goal' ? [event] : []));
  assert.deepEqual(goals(
    [call('m', { title: 'create_goal', rawInput: { objective: 'win' } }), update('m', { status: 'completed', content: result(JSON.stringify({ goal: goal('active') })) })],
    answer('p', goal('paused')), answer('b', goal('blocked', { blockedReason: { code: 'round-limit', message: 'No rounds left' } })), answer('c', goal('complete')), answer('u', goal('constructor')), answer('n', null),
  ), [
    { type: 'native-goal', text: 'win', state: 'active', stands: 'at-work' }, { type: 'native-goal', text: 'win', state: 'paused', stands: 'paused' },
    { type: 'native-goal', text: 'win', state: 'blocked', stands: 'stuck', reason: 'No rounds left' }, { type: 'native-goal', text: 'win', state: 'complete', stands: 'reached' },
    { type: 'native-goal', text: 'win', state: 'constructor', stands: 'unknown' }, { type: 'native-goal', text: null },
  ]);
  assert.deepEqual(goals(answer('f', goal('active'), 'failed'), answer('o', goal('active'), 'other'), answer('w', 'Error: no goal'), answer('x', '{"goal":7}'), answer('y', '{}')), []);
});

test('each word of OpenCode for how its goal stands is one of ours, and one nobody knows is unknown', () => {
  const goals = ['active', 'paused', 'complete', 'constructor', undefined].map((status) => ({ sessionUpdate: 'session_info_update', _meta: { 'opencode/goal': { objective: 'win', status } } }));
  const events = told(opencode, begin, ...goals, { sessionUpdate: 'session_info_update', _meta: { 'opencode/goal': null } }, over).filter((event) => event.type === 'native-goal');
  assert.deepEqual(events.map(({ text, stands }) => [text, stands]), [['win', 'at-work'], ['win', 'paused'], ['win', 'reached'], ['win', 'unknown'], ['win', 'unknown'], [null, undefined]]);
});

test('Antigravity: what is still open when the model has answered once more runs in the background, until its call or the turn is over', () => {
  const answered = (used: number) => ({ sessionUpdate: 'usage_update', used, size: 100, _meta: { antigravity: { turnUsage: {} } } });
  const lists = (...steps: object[]) => told(antigravity, begin, ...steps).flatMap((event) => (event.type === 'background' ? [event.items.map(({ id, kind, canStop }) => [id, kind, canStop])] : []));
  const timer = call('t', { name: 'schedule', title: 'Run schedule', kind: 'other', rawInput: { DurationSeconds: 900 } });
  // The calls of an answer come after its count, and one that says no more than how full it is counts nothing.
  assert.deepEqual(lists(answered(1), call('a'), { sessionUpdate: 'usage_update', used: 2, size: 100 }, update('a', { status: 'completed' }), over), []);
  assert.deepEqual(lists(answered(1), call('a'), words('done'), answered(1), update('a', { status: 'failed' }), over), [[['a', 'command', true]], []]);
  // Nobody can tell the processes of two apart that went there together, and a timer has none.
  assert.deepEqual(lists(call('a'), call('b'), timer, answered(1), update('a', { status: 'completed' }), over), [
    [['a', 'command', false], ['b', 'command', false], ['t', 'other', false]], [['b', 'command', false], ['t', 'other', false]], [],
  ]);
});
