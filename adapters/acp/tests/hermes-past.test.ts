import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import type { OutsideEvent } from '../../contract.ts';
import { all, freshHome, ofType, seen } from '../../tests/outside-help.ts';
import { acpAdapter } from '../index.ts';
import { unknownYet } from '../profiles/base.ts';
import { hermesTools } from '../profiles/hermes-calls.ts';
import { hermesFiles, hermesPast, homeOf, modelsIn, turnLeft, usedSoFar } from '../profiles/hermes-past.ts';
import { storeIn } from './hermes-store.ts';

/** Only what reads: it has no program, so nothing can be started by it. */
const adapter = acpAdapter({
  ...unknownYet, id: 'reader', label: 'Hermes', commands: [], home: '', abilities: { ...unknownYet.abilities, permissions: [], asks: [] },
  tools: hermesTools, files: hermesFiles, past: hermesPast, turnLeft,
});
const chat = (agentSession: string) => ({ agentSession, folder: '/work', title: null, named: false, file: '', size: 0, createdAt: 0, changedAt: 0 });

/** `readOutside` is not told an environment, as the core reads with its own. */
function world(t: TestContext) {
  const home = freshHome(t);
  const before = process.env.HERMES_HOME;
  process.env.HERMES_HOME = path.join(home, '.hermes');
  const store = storeIn(process.env.HERMES_HOME);
  t.after(() => {
    store.db.close();
    if (before === undefined) delete process.env.HERMES_HOME;
    else process.env.HERMES_HOME = before;
  });
  const environment = { HOME: home, HERMES_HOME: path.join(home, '.hermes') };
  return { ...store, home, environment, read: (id: string): Promise<OutsideEvent[]> => all(adapter.readOutside!(chat(id))), list: () => all(adapter.outsideChats!(0, environment)) };
}
const people = (events: OutsideEvent[]) => ofType(events, 'words').filter(({ who }) => who === 'person').map(({ full }) => full);

test('the home follows active_profile, and a profile folder in HERMES_HOME wins', (t) => {
  const home = freshHome(t);
  const root = path.join(home, '.hermes');
  mkdirSync(root);
  assert.equal(homeOf({ HOME: home }), root);
  writeFileSync(path.join(root, 'active_profile'), 'default\n');
  assert.equal(homeOf({ HOME: home }), root);
  writeFileSync(path.join(root, 'active_profile'), 'work\n');
  assert.equal(homeOf({ HOME: home }), path.join(root, 'profiles/work'));
  assert.equal(homeOf({ HOME: home, HERMES_HOME: root }), path.join(root, 'profiles/work'));
  assert.equal(homeOf({ HOME: home, HERMES_HOME: path.join(root, 'profiles/play') }), path.join(root, 'profiles/play'));
});

test('a chat shows words, thoughts and acts with their times', async (t) => {
  const { session, message, calls, read } = world(t);
  session('s');
  message('s', 'user', 'look');
  message('s', 'assistant', 'I look.', { reasoning: 'Hm', tool_calls: calls(['c1', 'terminal', { command: 'ls', workdir: '/work' }], ['c2', 'read_file', { path: 'a.md' }]) });
  message('s', 'tool', '{"output":"a.md","exit_code":0,"error":null}', { tool_call_id: 'c1', tool_name: 'terminal' });
  message('s', 'tool', '{"error":"no such file"}', { tool_call_id: 'c2', tool_name: 'read_file' });
  message('s', 'assistant', 'Done.');
  message('s', 'user', 'thanks');
  message('s', 'assistant', 'Any time.');
  const events = await read('s');
  assert.deepEqual(seen(events), ['person: look', 'thought', 'agent: I look.', 'run ok', 'read failed', 'agent: Done.', 'done', 'person: thanks', 'agent: Any time.', 'done']);
  const run = ofType(events, 'act').find(({ act, state }) => act.kind === 'run' && state === 'ok')!;
  assert.deepEqual([run.act, run.output], [{ kind: 'run', command: 'ls', folder: '/work' }, { text: 'a.md', exitCode: 0 }]);
  assert.equal(events[0]!.at, 1_000_500);
});

test('what was changed is seen: a file written, a piece replaced, and a patch over several files', async (t) => {
  const { session, message, calls, read } = world(t);
  session('s');
  message('s', 'user', 'change');
  const patch = '*** Begin Patch\n*** Update File: a.txt\n@@\n one\n-two\n+three\n*** Add File: b.txt\n+new\n*** Delete File: c.txt\n*** End Patch';
  message('s', 'assistant', null, { tool_calls: calls(['w', 'write_file', { path: 'n.md', content: 'hi\n' }], ['p', 'patch', { mode: 'replace', path: 'a.md', old_string: 'x', new_string: 'y' }], ['v', 'patch', { mode: 'patch', patch }]) });
  for (const id of ['w', 'p', 'v']) message('s', 'tool', '{"success":true}', { tool_call_id: id });
  const files = ofType(await read('s'), 'act').filter(({ state }) => state === 'ok').map(({ act }) => (act.kind === 'change' ? act.files.map((file) => [file.path, file.added, file.removed]) : act.kind));
  assert.deepEqual(files, [[['n.md', 1, 0]], [['a.md', 1, 1]], [['a.txt', 1, 1], ['b.txt', 1, 0], ['c.txt', 0, 0]]]);
});

test('work that is handed to helpers says what each of them is to do', async (t) => {
  const { session, message, calls, read } = world(t);
  session('s');
  message('s', 'user', 'share it');
  message('s', 'assistant', null, { tool_calls: calls(['d', 'delegate_task', { tasks: [{ goal: 'look', context: 'x' }, { goal: 'mend', output_schema: { type: 'object' } }] }]) });
  const { act } = ofType(await read('s'), 'act')[0]!;
  assert.deepEqual([act.kind, act.kind === 'helper' && act.wish], ['helper', 'look\nmend']);
});

test('a compacted chat shows each message once, the archived ones too, and its places stay', async (t) => {
  const { session, message, db, read } = world(t);
  session('s');
  message('s', 'user', 'one', { message_uid: 'u1' });
  message('s', 'assistant', 'first', { message_uid: 'u2' });
  message('s', 'user', 'two', { message_uid: 'u3' });
  message('s', 'assistant', 'second', { message_uid: 'u4' });
  const before = await read('s');
  // As Hermes does it: the old rows are put away, a summary comes, and what stays is copied under its own name.
  db.exec('UPDATE messages SET active = 0, compacted = 1');
  message('s', 'user', 'They said one.', { _compressed_summary: 1 });
  message('s', 'user', 'two', { message_uid: 'u3' });
  message('s', 'assistant', 'second', { message_uid: 'u4' });
  const after = await read('s');
  assert.deepEqual(seen(after), ['person: one', 'agent: first', 'done', 'person: two', 'agent: second', 'folded', 'done']);
  assert.equal(ofType(after, 'folded')[0]!.summary, 'They said one.');
  const ids = (events: OutsideEvent[]) => events.flatMap(({ event, place }) => (event.type === 'words' ? [`${place} ${event.itemId}`] : []));
  assert.deepEqual(ids(after), ids(before));
});

test('an undone turn is not shown', async (t) => {
  const { session, message, read } = world(t);
  session('s');
  message('s', 'user', 'wrong', { active: 0 });
  message('s', 'assistant', 'no', { active: 0 });
  message('s', 'user', 'right');
  assert.deepEqual(people(await read('s')), ['right']);
});

test('a chat Hermes split when it compacted reads as one and is one in the list; a branch of it is its own', async (t) => {
  const { session, message, read, list } = world(t);
  session('root', { end_reason: 'compression', title: 'Rain', last_activity_at: 2_000 });
  session('next', { parent_session_id: 'root', last_activity_at: 3_000 });
  session('fork', { parent_session_id: 'root', model_config: '{"_branched_from":"root"}', title: 'Fork' });
  message('root', 'user', 'one');
  message('next', 'user', 'two');
  message('fork', 'user', 'other way');
  assert.deepEqual(people(await read('root')), ['one', 'two']);
  assert.deepEqual(people(await read('fork')), ['other way']);
  const found = await list();
  assert.deepEqual(found.map(({ agentSession, title, changedAt }) => [agentSession, title, changedAt]).sort(), [['fork', 'Fork', 1_000_000], ['root', 'Rain', 3_000_000]]);
});

test('a steered message shows the words of the person without the marks around them, in the turn it came into', async (t) => {
  const { session, message, read } = world(t);
  const marked = '[OUT-OF-BAND USER MESSAGE — a direct message]\nuse tabs\n[/OUT-OF-BAND USER MESSAGE]';
  session('s');
  message('s', 'user', 'go');
  message('s', 'user', marked, { display_kind: 'steer' });
  message('s', 'user', 'go', { display_kind: 'steer', api_content: marked });
  message('s', 'assistant', 'Tabs.');
  const events = await read('s');
  assert.deepEqual(people(events), ['go', 'use tabs', 'use tabs']);
  assert.equal(ofType(events, 'turn-began').length, 1);
});

test('a skill shows as it was typed, a picture is one, and notes of Hermes to the model are left out', async (t) => {
  const { session, message, read, list } = world(t);
  session('s');
  message('s', 'user', '[IMPORTANT: The user has invoked the "work" skill, indicating they want you to follow it. The full skill content is loaded below.]\n\n# Work\n\nThe user has provided the following instruction alongside the skill invocation: fix the title\n\n[Runtime note: x]');
  message('s', 'user', '\u0000json:[{"type":"text","text":"see"},{"type":"image_url","image_url":{"url":"data:image/png;base64,iVBORw0KGgo="}}]');
  message('s', 'user', 'a note', { display_kind: 'hidden' });
  assert.deepEqual(seen(await read('s')).filter((one) => one.startsWith('person')), ['person: /work fix the title', 'person: see\n[image/png]']);
  assert.deepEqual((await list()).map(({ title, named }) => [title, named]), [['/work fix the title', false]]);
});

test('of a skill only the words of the person are theirs, however much it was sent with and whatever stands in it', async (t) => {
  const { session, message, read } = world(t);
  const mark = 'The user has provided the following instruction alongside the skill invocation: ';
  const footer = '[Skill directory: /s]\nResolve any relative paths in this skill (e.g. `scripts/foo.js`, `templates/config.yaml`) against that directory, then run them with the terminal tool using the absolute path.';
  const one = (name: string, body: string, rest = '') => `[IMPORTANT: The user has invoked the "${name}" skill, indicating they want you to follow its instructions. The full skill content is loaded below.]\n\n${body}\n\n${footer}${rest}`;
  const many = (subject: string, header: string, blocks: string[]) => [`[IMPORTANT: The user has invoked the ${subject} skill bundle, loading 2 skills together. Treat every skill below as active guidance for this turn.]\n\n${header}`, ...blocks].join('\n\n');
  const quotes = `# Skills\n\n${mark}of the skill\n\nUser instruction: of the skill\n\nEnd`;
  const said = 'fix it\n\nUser instruction: is what I call it\n\n[Runtime note: mine]\n\nand the rest';
  const stacked = (words: string) => many('"/work /tidy-up" stacked', `Skills loaded: work, Tidy Up${words && `\n\nUser instruction: ${words}`}`, [`[Loaded as part of the stacked skill invocation "work".]\n\n${quotes}\n\n${footer}`, `[Loaded as part of the stacked skill invocation "Tidy Up".]\n\n${quotes}`]);
  const cases: [string, string][] = [
    [one('work', quotes), '/work'],
    [one('work', quotes, `\n\n${mark}${said}`), `/work ${said}`],
    [one('work', 'x', `\n\n[Skill config (from /c):\n  a = 1\n]\n\n[Skill setup note: y]\n\n${mark}${mark}twice`), `/work ${mark}twice`],
    [one('work', 'x', `\n\n${mark}do\n\n[Runtime note: from Hermes]`), '/work do'],
    [one('Tidy Up_now', 'x', `\n\n${mark}do`), '/tidy-up-now do'],
    [stacked(''), '/work /tidy-up'],
    [stacked(said), `/work /tidy-up ${said}`],
    [many('"Review Pack"', 'Bundle: Review Pack\nSkills loaded: a, b\n\nBundle instruction: be strict\n\nUser instruction: look here', [`[Loaded as part of the "Review Pack" skill bundle.]\n\n${quotes}`]), '/review-pack look here'],
  ];
  for (const [index, [content]] of cases.entries()) {
    session(`s${index}`);
    message(`s${index}`, 'user', content);
  }
  for (const [index, [, typed]] of cases.entries()) assert.deepEqual(people(await read(`s${index}`)), [typed]);
});

test('a refused prompt stands there with its notice, and a failed turn is an error and no answer', async (t) => {
  const { session, message, read } = world(t);
  session('s');
  message('s', 'user', 'bad', { active: 0, compacted: 1, display_kind: 'content_refused', display_metadata: '{"content_refused":{"notice":"Refused by the filter."}}' });
  message('s', 'user', 'good');
  message('s', 'assistant', 'The model is on fire', { display_kind: 'failed_turn' });
  const events = await read('s');
  assert.deepEqual(people(events), ['bad', 'good']);
  assert.equal(ofType(events, 'said')[0]!.text, 'Refused by the filter.');
  assert.deepEqual(ofType(events, 'words').filter(({ who }) => who === 'agent'), []);
  assert.deepEqual(ofType(events, 'turn-over').at(-1)!.error, { code: 'agent-error', text: 'The model is on fire' });
});

test('that a turn was interrupted while the model was waited for is no answer', async (t) => {
  const { session, message, calls, read } = world(t);
  session('s');
  message('s', 'user', 'look');
  message('s', 'assistant', 'I look.', { tool_calls: calls(['c1', 'terminal', { command: 'ls' }]) });
  message('s', 'tool', '{"output":"a.md","exit_code":0,"error":null}', { tool_call_id: 'c1', tool_name: 'terminal' });
  message('s', 'assistant', 'Operation interrupted: waiting for model response (4.2s elapsed).');
  assert.deepEqual(seen(await read('s')), ['person: look', 'agent: I look.', 'run ok', 'done']);
});

test('a turn is running, lost or none as the store says, and one that runs has no end yet', async (t) => {
  const { session, message, turn, db, environment, read } = world(t);
  session('s');
  message('s', 'user', 'go');
  turn('s', 'terminal');
  assert.equal(turnLeft('s', environment), null);
  assert.equal(ofType(await read('s'), 'turn-over')[0]!.how, 'done');
  turn('s', 'started');
  assert.equal(turnLeft('s', environment), 'running');
  assert.equal((await adapter.outsidePage!(chat('s'), null)).events.some(({ event }) => event.type === 'turn-over'), false);
  assert.deepEqual([...(await adapter.openOutside!([chat('s')], environment))], [['s', 'maybe']]);
  db.exec("UPDATE session_admissions SET status = 'unknown' WHERE status = 'started'");
  assert.equal(turnLeft('s', environment), 'lost');
  assert.equal(turnLeft('nobody', environment), null);
});

test('the list has the chats of a person and leaves out bots, helpers, what is put away and what is empty', async (t) => {
  const { session, message, list } = world(t);
  for (const source of ['acp', 'cli', 'tui', 'gui', 'desktop', 'telegram', 'cron', 'tool']) {
    session(source, { created_source: source });
    message(source, 'user', `from ${source}`);
  }
  session('older', { source: 'cli', created_source: null, title: 'Older' });
  session('empty', { message_count: 0 });
  session('away', { archived: 1 });
  session('hidden', { hidden: 1 });
  session('nowhere', { cwd: null });
  session('helper', { created_source: 'cli', parent_session_id: 'cli', model_config: '{"_delegate_from":"cli"}' });
  session('bad', { created_source: 'cli', model_config: '{broken', title: 'Bad' });
  assert.deepEqual((await list()).map(({ agentSession }) => agentSession).sort(), ['acp', 'bad', 'cli', 'desktop', 'gui', 'older', 'tui']);
});

test('no helper of Hermes\' own is listed as a chat: not where its chat was branched since, nor where that chat is deleted', async (t) => {
  const { session, message, list } = world(t);
  session('chat', { created_source: 'cli', end_reason: 'branched', title: 'Chat' });
  session('branch', { created_source: 'cli', parent_session_id: 'chat', model_config: '{"_branched_from":"chat"}', title: 'Branch' });
  session('old branch', { created_source: 'cli', parent_session_id: 'chat', title: 'Old branch' });
  session('anew', { created_source: 'cli', parent_session_id: 'chat', model_config: '{"_reset_from":"chat","_delegate_from":"chat"}', title: 'Anew' });
  session('helper', { created_source: 'cli', parent_session_id: 'chat', model_config: '{"_delegate_from":"chat"}', title: 'Helper', end_reason: 'compression' });
  session('goes on', { created_source: 'cli', parent_session_id: 'helper', model_config: '{"_delegate_from":"chat"}', title: 'Helper 2' });
  session('orphan', { created_source: 'cli', model_config: '{"_delegate_from":"__orphaned__"}', title: 'Orphan' });
  message('chat', 'user', 'x');
  assert.deepEqual((await list()).map(({ agentSession }) => agentSession).sort(), ['anew', 'branch', 'chat', 'old branch']);
});

test('a store of thousands of chats is read in a moment, for the core stands still meanwhile', async (t) => {
  const { session, message, turn, db, environment, list } = world(t);
  db.exec('CREATE INDEX of_parent ON sessions(parent_session_id); CREATE INDEX of_session ON messages(session_id, id); BEGIN');
  for (let n = 0; n < 5_000; n++) {
    session(`s${n}`, n % 10 === 5 ? { parent_session_id: `s${n - 1}` } : n % 10 === 4 ? { end_reason: 'compression' } : {});
    message(`s${n}`, 'user', `words ${n}`);
  }
  turn('s5', 'started');
  db.exec('COMMIT');
  const before = process.cpuUsage();
  const found = await list();
  const open = await adapter.openOutside!(found, environment);
  const { user, system } = process.cpuUsage(before);
  assert.deepEqual([found.length, [...open], found.find(({ agentSession }) => agentSession === 's4')!.title], [4_500, [['s4', 'maybe']], 'words 4']);
  // It was 2,000 when each chat went through all sessions, and is 60. Time of the processor, so others at work beside it do not count.
  assert.ok((user + system) / 1_000 < 600, `${(user + system) / 1_000} ms`);
});

test('what stands behind an undone turn is never taken for it, for each row has its name from its own place', async (t) => {
  const { session, message, db, read } = world(t);
  const turnsOf = async () => ofType(await read('s'), 'turn-began').map(({ turnId }) => turnId);
  session('s');
  message('s', 'user', 'one');
  message('s', 'user', 'two');
  const [one, two] = await turnsOf();
  db.exec("UPDATE messages SET active = 0 WHERE content = 'two'");
  message('s', 'user', 'three');
  const after = await turnsOf();
  assert.deepEqual([after.length, after[0], after[1] === two], [2, one, false]);
});

test('one chat is found by its id, and what was said there since has a later place', async (t) => {
  const { session, message, environment, read } = world(t);
  session('s');
  message('s', 'user', 'one');
  const first = (await adapter.outsideChat!('s', environment))!;
  message('s', 'user', 'two');
  const second = (await adapter.outsideChat!('s', environment))!;
  assert.ok(second.size > first.size);
  const [, two] = (await read('s')).filter(({ event }) => event.type === 'turn-began');
  assert.ok(two!.place >= first.size && two!.place < second.size);
  const page = await adapter.outsidePage!(second, two!.place);
  assert.deepEqual([people(page.events), page.from], [['one'], 0]);
  assert.equal(await adapter.outsideChat!('nobody', environment), null);
});

test('the tokens of a chat are counted over all its parts', (t) => {
  const { session, environment } = world(t);
  session('root', { end_reason: 'compression', input_tokens: 10, output_tokens: 1, cache_read_tokens: 100, cache_write_tokens: 5 });
  session('next', { parent_session_id: 'root', input_tokens: 20, output_tokens: 2 });
  assert.deepEqual(usedSoFar('root', environment), { input: 30, output: 3, cacheRead: 100, cacheWritten: 5 });
});

test('the tokens of Hermes\' own helpers count for the chat, each once, and those of a branch do not', (t) => {
  const { session, environment } = world(t);
  const from = (parent: string, mark = '_delegate_from', named = parent) => ({ parent_session_id: parent, model_config: JSON.stringify({ [mark]: named }) });
  session('chat', { input_tokens: 1, end_reason: 'compression' });
  session('chat 2', { parent_session_id: 'chat', input_tokens: 10 });
  session('helper', { ...from('chat'), input_tokens: 100, end_reason: 'compression' });
  // What goes on with a helper has its mark from there, and it names the chat.
  session('helper 2', { ...from('helper', '_delegate_from', 'chat'), input_tokens: 1_000 });
  session('its helper', { ...from('helper 2'), input_tokens: 10_000 });
  session('branch', { ...from('chat', '_branched_from'), input_tokens: 100_000 });
  assert.equal(usedSoFar('chat', environment)!.input, 11_111);
});

test('a model has one name, whether Hermes listed it or has worked with it', (t) => {
  const { session, environment } = world(t);
  writeFileSync(path.join(environment.HERMES_HOME, 'provider_models_cache.json'), JSON.stringify({ ollama: { models: ['small'] } }));
  session('a', { model: 'small', billing_provider: 'ollama' });
  session('b', { model: 'other', billing_provider: 'ollama' });
  assert.deepEqual(modelsIn(environment).map(({ provider, model }) => `${provider}:${model}`), ['custom:ollama:small', 'custom:ollama:other']);
});

test('no store is no chats, and one of a form nobody knows is refused in words', async (t) => {
  const { db, environment, session, read, list } = world(t);
  session('s');
  await assert.rejects(read('nobody'), (error: Error & { code?: string }) => error.code === 'gone');
  db.exec('ALTER TABLE messages DROP COLUMN message_uid');
  await assert.rejects(read('s'), /does not know/);
  db.exec('ALTER TABLE sessions DROP COLUMN title');
  await assert.rejects(list(), /does not know/);
  assert.deepEqual(await all(adapter.outsideChats!(0, { ...environment, HERMES_HOME: path.join(environment.HOME, 'other') })), []);
});
