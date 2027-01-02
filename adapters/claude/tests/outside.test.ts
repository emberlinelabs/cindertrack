import assert from 'node:assert/strict';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { appendFileSync, chmodSync, mkdirSync, statSync, truncateSync, utimesSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import type { OutsideChat } from '../../contract.ts';
import { all, freshHome, listed, ofType, paged, seen, writeLines } from '../../tests/outside-help.ts';
import { claude } from '../index.ts';

const cwd = '/work/app';
let clock = Date.parse('2026-12-01T08:00:00Z');

/** Writes lines as Claude does: each knows the one before it. */
function writer(sessionId = 's1') {
  const lines: Record<string, any>[] = [];
  let parentUuid: string | null = null;
  let count = 0;
  const line = (type: string, more: Record<string, any>) => {
    const uuid = more.uuid ?? `${type[0]}${++count}`;
    lines.push({ parentUuid, isSidechain: false, type, uuid, timestamp: new Date((clock += 1000)).toISOString(), cwd, sessionId, entrypoint: 'cli', version: '2.1.358', ...more });
    parentUuid = uuid;
    return uuid as string;
  };
  return {
    lines, line,
    bare: (value: object) => void lines.push(value as Record<string, any>),
    goTo: (uuid: string | null) => void (parentUuid = uuid),
    person: (text: string, more = {}) => line('user', { message: { role: 'user', content: text }, ...more }),
    says: (text: string, more: Record<string, any> = {}) =>
      line('assistant', { message: { id: `m${count}`, role: 'assistant', model: 'claude-x', content: [{ type: 'text', text }], usage: { input_tokens: 3, output_tokens: 5 } }, ...more }),
    calls: (id: string, name: string, input: object, message = `m${count}`) =>
      line('assistant', { message: { id: message, role: 'assistant', model: 'claude-x', content: [{ type: 'tool_use', id, name, input }], usage: { input_tokens: 3, output_tokens: 7 } } }),
    result: (id: string, content: string, more: Record<string, any> = {}) =>
      line('user', { message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content }] }, ...more }),
  };
}

const fileOf = (home: string, id = 's1') => path.join(home, '.claude', 'projects', '-work-app', `${id}.jsonl`);
async function only(home: string): Promise<OutsideChat> {
  const chats = await listed(claude, home);
  assert.equal(chats.length, 1);
  return chats[0]!;
}
async function chatOf(t: TestContext, lines: object[]) {
  const home = freshHome(t);
  writeLines(fileOf(home), lines);
  return only(home);
}

test('a chat is found with its folder, its name and the time of its last message', async (t) => {
  const home = freshHome(t);
  const w = writer();
  w.bare({ type: 'session-owner', sessionId: 's1' });
  w.person('<system-reminder>be kind</system-reminder>\n  Sort <pasted_content id="1">the shelf</pasted_content>');
  w.says('Sorted.');
  const saidAt = clock;
  const file = writeLines(fileOf(home), w.lines);
  assert.deepEqual(await only(home), {
    agentSession: 's1', folder: cwd, title: 'Sort the shelf', named: false, file, size: statSync(file).size, createdAt: Date.parse(w.lines[1]!.timestamp), changedAt: saidAt,
  });

  // Claude names it, then the person does; Claude writes both again when it ends.
  for (const line of [{ type: 'ai-title', aiTitle: 'Shelf work' }, { type: 'custom-title', customTitle: 'My shelf' }, { type: 'ai-title', aiTitle: 'Shelf work 2' }, { type: 'last-prompt', leafUuid: 'a2' }]) {
    appendFileSync(file, `${JSON.stringify({ ...line, sessionId: 's1' })}\n`);
  }
  const named = await only(home);
  assert.deepEqual([named.title, named.named, named.changedAt], ['My shelf', true, saidAt]);
});

test('what is no chat is not listed: commands alone, helpers, runs of a program; a skill that was answered is one', async (t) => {
  const home = freshHome(t);
  const command = (name: string) => `<command-name>/${name}</command-name>\n<command-message>${name}</command-message>\n<command-args></command-args>`;
  const commands = writer('commands');
  commands.person('Caveat: these came from commands', { isMeta: true });
  commands.person(command('model'));
  commands.person('<local-command-stdout>Set</local-command-stdout>');
  const file = writeLines(fileOf(home, 'commands'), commands.lines);
  const helper = writer('helper');
  helper.person('Look into it', { isSidechain: true });
  writeLines(fileOf(home, 'agent-1'), helper.lines);
  writeLines(path.join(home, '.claude/projects/-work-app/s9/subagents/agent-2.jsonl'), writer().lines);
  const once = writer('once');
  once.person('A title, please', { entrypoint: 'sdk-cli' });
  writeLines(fileOf(home, 'once'), once.lines);
  assert.deepEqual(await listed(claude, home), []);

  const skill = writer('skill');
  skill.person('<command-message>tidy</command-message>\n<command-name>/tidy</command-name>\n<command-args>src</command-args>');
  skill.person('Base directory for this skill: /x', { isMeta: true });
  skill.says('Tidied.');
  writeLines(fileOf(home, 'skill'), skill.lines);
  const picture = writer('picture');
  picture.line('user', { message: { role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } }] } });
  writeLines(fileOf(home, 'picture'), picture.lines);
  commands.person('Now really');
  writeLines(file, commands.lines);
  const chats = await listed(claude, home);
  assert.deepEqual(chats.map(({ agentSession, title }) => [agentSession, title]).sort(), [['commands', 'Now really'], ['picture', null], ['skill', '/tidy src']]);
  const chat = chats.find((one) => one.agentSession === 'skill')!;
  assert.deepEqual(seen(await all(claude.readOutside!(chat))), ['person: /tidy src', 'agent: Tidied.', 'done']);
});

test('only what changed since then is read again; no folder is no error, one that cannot be read is', async (t) => {
  const home = freshHome(t);
  assert.deepEqual(await listed(claude, home), []);
  const w = writer();
  w.person('Hello');
  const file = writeLines(fileOf(home), w.lines);
  assert.equal((await listed(claude, home, Date.now() + 60_000)).length, 0);
  // Copied from another computer: changed long ago, and new here.
  utimesSync(file, 1, 1);
  assert.equal((await listed(claude, home, Date.now() - 60_000)).length, 1);
  if (process.getuid?.() === 0) return;
  chmodSync(path.dirname(file), 0);
  try {
    await assert.rejects(listed(claude, home), { code: 'EACCES' });
  } finally {
    chmodSync(path.dirname(file), 0o700);
  }
});

test('a chat tells the same as a living one: words, acts with their results, how each turn ended', async (t) => {
  const w = writer();
  w.person('Do it');
  w.line('assistant', { message: { id: 'r1', model: 'claude-x', content: [{ type: 'thinking', thinking: 'Hm' }], usage: { input_tokens: 3, output_tokens: 1 } } });
  // Two calls of one answer: the results hang beside the chain.
  const one = w.calls('c1', 'Bash', { command: 'ls' }, 'r1');
  const two = w.calls('c2', 'Read', { file_path: '/work/app/a' }, 'r1');
  w.goTo(one);
  w.result('c1', 'a\nb', { toolUseResult: { stdout: 'a\nb', stderr: '' }, sourceToolAssistantUUID: one });
  w.goTo(two);
  w.result('c2', 'text of a', { sourceToolAssistantUUID: two });
  w.line('attachment', { attachment: { type: 'queued_command', commandMode: 'prompt', prompt: 'and quickly', source_uuid: 'q1', origin: { kind: 'human' } } });
  w.line('attachment', { attachment: { type: 'queued_command', commandMode: 'task-notification', prompt: 'a helper is done' } });
  w.says('Did it.');
  w.person('More');
  w.calls('c3', 'Bash', { command: 'rm x' });
  w.result('c3', 'no', { permissionDecision: { decision: 'reject', source: 'user_reject' } });
  w.person('[Request interrupted by user for tool use]');
  w.person('<task-notification>done</task-notification>', { origin: { kind: 'task-notification' } });
  w.says('I see it ended.');
  w.person('Again');
  w.calls('c4', 'Bash', { command: 'sleep 9' });
  w.person('Still there?');
  w.line('assistant', { isApiErrorMessage: true, error: 'server_error', message: { id: 'e', model: '<synthetic>', content: [{ type: 'text', text: 'API Error: 500' }] } });
  const events = await all(claude.readOutside!(await chatOf(t, w.lines)));
  assert.deepEqual(seen(events), [
    'person: Do it', 'thought', 'run ok', 'read ok', 'person: and quickly', 'agent: Did it.', 'done',
    'person: More', 'run refused', 'stopped', 'agent: I see it ended.', 'done',
    'person: Again', 'run failed', 'lost', 'person: Still there?', 'failed',
  ]);
  const acts = ofType(events, 'act').filter((act) => act.state !== 'running');
  assert.deepEqual([acts[0]!.act, acts[0]!.output], [{ kind: 'run', command: 'ls' }, { text: 'a\nb', exitCode: 0 }]);
  assert.deepEqual(ofType(events, 'turn-began').map((turn) => turn.woken ?? false), [false, false, true, false, false]);
  assert.deepEqual(ofType(events, 'turn-over').at(-1)!.error, { code: 'server_error', text: 'API Error: 500' });
  // The three lines of one answer say three times what it used.
  const used = ofType(events, 'used');
  assert.deepEqual([used.length, used[0]!.output, used[0]!.model], [5, 7, 'claude-x']);
  assert.ok(events.every(({ at }, index) => index === 0 || at >= events[index - 1]!.at));
  // A turn ends with its own last line, not with the message that came days later.
  assert.equal(events.find(({ event }) => event.type === 'turn-over')!.at, events.find(({ event }) => event.type === 'words' && event.full === 'Did it.')!.at);
});

test('of a chat with several ends the one is shown with which Claude would go on; what was folded stays', async (t) => {
  const w = writer();
  w.person('One');
  const answer = w.says('First.');
  w.person('Left behind');
  w.says('Left too.');
  w.goTo(answer);
  w.person('Two');
  const before = w.says('Second.');
  w.line('system', { subtype: 'compact_boundary', parentUuid: null, logicalParentUuid: before, compactMetadata: { trigger: 'manual', postTokens: 9 } });
  w.person('A summary', { isCompactSummary: true });
  w.person('Three');
  const kept = w.says('Third.');
  // At the same time a second Claude wrote behind an older line.
  w.goTo(answer);
  w.person('From elsewhere');
  w.says('Elsewhere.');
  const expected = ['person: One', 'agent: First.', 'done', 'person: Two', 'agent: Second.', 'folded', 'folded', 'done', 'person: Three', 'agent: Third.', 'done'];
  w.bare({ type: 'last-prompt', leafUuid: kept, sessionId: 's1' });
  const events = await all(claude.readOutside!(await chatOf(t, w.lines)));
  assert.deepEqual(seen(events), expected);
  assert.deepEqual(ofType(events, 'folded').map(({ summary }) => summary), [undefined, 'A summary']);

  // A line that leans on one that is not in the file loses nothing of what stands before it.
  const lines = w.lines.map((line) => (line.subtype === 'compact_boundary' ? { ...line, logicalParentUuid: 'gone' } : line));
  assert.deepEqual(seen(await all(claude.readOutside!(await chatOf(t, lines)))), expected);
});

test('what was written once more behind a compaction is shown once, and in a branch that begins with it all of it', async (t) => {
  const w = writer();
  w.person('One');
  w.says('First.');
  const two = w.person('Two');
  const call = w.calls('t1', 'Bash', { command: 'ls' });
  const result = w.result('t1', 'a.txt');
  w.line('system', { subtype: 'compact_boundary', parentUuid: null, logicalParentUuid: result, compactMetadata: { trigger: 'auto', postTokens: 9 } });
  const start = w.lines.length - 1;
  w.person('A summary', { isCompactSummary: true });
  w.person('Two', { copyOf: two });
  w.calls('t1', 'Bash', { command: 'ls' }, 'm-copy');
  Object.assign(w.lines.at(-1)!, { copyOf: call });
  w.result('t1', 'a.txt', { copyOf: result });
  w.says('Second.');
  const told = async (lines: Record<string, any>[]) => {
    const chat = await chatOf(t, lines);
    const events = await all(claude.readOutside!(chat));
    assert.deepEqual(seen((await claude.outsidePage!(chat, null)).events), seen(events), 'a page says the same');
    return { said: seen(events).filter((one) => /^(person|agent)/.test(one)), acts: new Set(ofType(events, 'act').map(({ itemId }) => itemId)).size };
  };
  assert.deepEqual(await told(w.lines), { said: ['person: One', 'agent: First.', 'person: Two', 'agent: Second.'], acts: 1 });
  assert.deepEqual(await told(w.lines.slice(start)), { said: ['person: Two', 'agent: Second.'], acts: 1 });
});

test('an older mark of where Claude goes on takes nothing away, nor does one that names a result beside the others', async (t) => {
  for (const isAtEnd of [false, true]) {
    const w = writer();
    w.person('Merge it');
    const one = w.calls('c1', 'Bash', { command: 'a' }, 'r1');
    const two = w.calls('c2', 'Bash', { command: 'b' }, 'r1');
    w.goTo(one);
    const beside = w.result('c1', 'a', { sourceToolAssistantUUID: one });
    const mark = { type: 'last-prompt', leafUuid: beside, sessionId: 's1' };
    w.bare(mark);
    w.goTo(two);
    w.result('c2', 'b', { sourceToolAssistantUUID: two });
    w.calls('c3', 'Bash', { command: 'merge' });
    w.result('c3', 'merged');
    const last = w.says('Merged.');
    w.bare(isAtEnd ? mark : { ...mark, leafUuid: last });
    const chat = await chatOf(t, w.lines);
    assert.deepEqual(seen(await all(claude.readOutside!(chat))), ['person: Merge it', 'run ok', 'run ok', 'run ok', 'agent: Merged.', 'done']);

    // Without a newer mark, as after a crash.
    const crashed = await chatOf(t, w.lines.slice(0, -1));
    assert.deepEqual(seen(await all(claude.readOutside!(crashed))).slice(-2), ['agent: Merged.', 'done']);
  }
});

test('what stands before a line that Claude hung on an older one is shown; only where the person wrote something else is a branch left out', async (t) => {
  const w = writer();
  w.person('One');
  const early = w.says('First.');
  for (let turn = 0; turn < 80; turn++) {
    w.person(`In the hole ${turn}`);
    w.says(`Answer ${turn}`);
  }
  // The person went back here: both messages hang on the same line.
  const fork = w.says('Asked anew after this.');
  w.person('Taken back');
  w.says('Left out.');
  w.goTo(fork);
  w.person('Said instead');
  w.says('Kept.');
  w.goTo(early);
  w.line('system', { subtype: 'turn_duration', durationMs: 9 });
  w.person('After the hole');
  w.says('Last.');
  const chat = await chatOf(t, w.lines);
  const whole = await all(claude.readOutside!(chat));
  const words = seen(whole).filter((one) => one !== 'done');
  assert.deepEqual([words.length, words[2], words.slice(-6)], [
    167, 'person: In the hole 0', ['agent: Answer 79', 'agent: Asked anew after this.', 'person: Said instead', 'agent: Kept.', 'person: After the hole', 'agent: Last.'],
  ]);
  assert.deepEqual((await paged(claude, chat)).flat(), whole);
});

test('what two programs wrote at once is told turn by turn, and it is known what Claude does not go on with', async (t) => {
  const w = writer();
  w.person('One');
  const here = w.person('Long work here');
  // Another Claude goes on behind our message, while ours still answers it.
  w.says('No response requested.', { message: { id: 'n', model: '<synthetic>', content: [{ type: 'text', text: 'No response requested.' }] } });
  const there = w.person('Meanwhile there');
  w.goTo(here);
  const mine = w.says('Half');
  w.goTo(there);
  w.says('Done there.');
  w.goTo(mine);
  w.says('and whole.');
  const chat = await chatOf(t, w.lines);
  const { events, apart } = await claude.outsidePage!(chat, null);
  assert.deepEqual(seen(events), ['person: One', 'lost', 'person: Long work here', 'agent: Half', 'agent: and whole.', 'done', 'person: Meanwhile there', 'agent: Done there.', 'done']);
  assert.deepEqual(apart!.map(({ text, place }) => [text, events.some(({ event, place: at }) => event.type === 'turn-began' && at === place)]), [['Meanwhile there', true]]);
});

test('a hole too long to be held at once is shown too, in parts, and no result is torn from its call', async (t) => {
  const w = writer();
  w.person('One');
  const early = w.says('First.');
  w.person('In the hole');
  for (let step = 0; step < 40; step++) {
    w.calls(`c${step}`, 'Bash', { command: 'long' });
    w.result(`c${step}`, 'y'.repeat(1024 * 1024));
  }
  w.says('Done.');
  w.goTo(early);
  w.line('system', { subtype: 'turn_duration', durationMs: 9 });
  w.person('After the hole');
  w.says('Last.');
  const pages = await paged(claude, await chatOf(t, w.lines));
  assert.ok(pages.length > 1);
  const over = pages.flatMap((page) => ofType(page, 'act')).filter((act) => act.state !== 'running');
  assert.deepEqual([over.length, over.every((act) => act.state === 'ok' && act.output!.text!.length > 1000)], [40, true]);
  assert.deepEqual(pages.flatMap(seen).filter((one) => /^(person|agent)/.test(one)), [
    'person: One', 'agent: First.', 'person: In the hole', 'agent: Done.', 'person: After the hole', 'agent: Last.',
  ]);
});

test('a line that is damaged is said at its place; half a line at the end is only being written', async (t) => {
  const home = freshHome(t);
  const w = writer();
  w.person('One');
  w.says('First.');
  const whole = w.lines.map((line) => JSON.stringify(line));
  w.person('Two');
  const [, , two] = w.lines.map((line) => JSON.stringify(line));
  // The computer went down in the middle of a line, and Claude went on right behind it.
  mkdirSync(path.dirname(fileOf(home)), { recursive: true });
  writeFileSync(fileOf(home), [...whole, `{"type":"assistant","mess${two}`, two, '{"type":"assis'].join('\n'));
  const chat = await only(home);
  const events = await all(claude.readOutside!(chat));
  assert.deepEqual(events.flatMap(({ event }) => (event.type === 'words' ? [event.full] : event.type === 'said' ? [event.level] : [])), ['One', 'First.', 'warning', 'Two']);
  assert.deepEqual((await paged(claude, chat)).flat().filter(({ event }) => event.type === 'said').length, 1);
});

test('a chain that begins anew in the middle hides nothing, but a first message that was written anew does', async (t) => {
  const w = writer();
  w.person('One');
  w.says('First.');
  w.goTo(null);
  w.line('system', { subtype: 'informational', level: 'info', content: 'Back again' });
  w.person('Two');
  w.says('Second.');
  assert.deepEqual(seen(await all(claude.readOutside!(await chatOf(t, w.lines)))), ['person: One', 'agent: First.', 'done', 'person: Two', 'agent: Second.', 'done']);

  const again = writer();
  again.person('Wrnog');
  again.says('What?');
  again.goTo(null);
  again.person('Right');
  again.says('Yes.');
  assert.deepEqual(seen(await all(claude.readOutside!(await chatOf(t, again.lines)))), ['person: Right', 'agent: Yes.', 'done']);
});

test('pictures of the person come with their words, and a chat of ours is found by its id also where the list leaves it out', async (t) => {
  const home = freshHome(t);
  const w = writer();
  const picture = { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } };
  const message = (...content: object[]) => ({ message: { role: 'user', content } });
  w.line('user', { ...message(picture, { type: 'text', text: 'Look' }, { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: 'AAAA' } }), entrypoint: 'sdk-cli' });
  w.calls('c1', 'Bash', { command: 'ls' });
  w.result('c1', 'a');
  w.line('attachment', { attachment: { type: 'queued_command', commandMode: 'prompt', prompt: [picture], source_uuid: 'q1' } });
  w.says('Seen.');
  w.line('user', message(picture));
  writeLines(fileOf(home), w.lines);
  assert.deepEqual(await listed(claude, home), []);
  const chat = await claude.outsideChat!('s1', { HOME: home });
  const events = await all(claude.readOutside!(chat!));
  assert.deepEqual(seen(events), ['person: Look\n[application/pdf]\n[image/png]', 'run ok', 'person: [image/png]', 'agent: Seen.', 'done', 'person: [image/png]', 'lost']);
  assert.equal(ofType(events, 'words')[0]!.files![0]!.path, 'data:image/png;base64,AAAA');
  for (const id of ['s2', '../-work-app/s1']) assert.equal(await claude.outsideChat!(id, { HOME: home }), null);
});

test('what helpers did stands under the line that began them, also what their own helpers did, and each has an end', async (t) => {
  const home = freshHome(t);
  const w = writer();
  const task = (title: string) => ({ description: title, prompt: `Please ${title}`, subagent_type: 'Explore' });
  /** The file of a helper, with what it did. */
  const helper = (agentId: string, meta: object | null, work: (w: ReturnType<typeof writer>) => void) => {
    const own = writer();
    own.person('Please look');
    work(own);
    const folder = path.join(home, '.claude/projects/-work-app/s1/subagents');
    writeLines(path.join(folder, `agent-${agentId}.jsonl`), own.lines.map((line) => ({ ...line, uuid: `${agentId}-${line.uuid}`, isSidechain: true, agentId })));
    if (meta) writeFileSync(path.join(folder, `agent-${agentId}.meta.json`), JSON.stringify(meta));
  };
  w.person('Go');
  w.calls('h1', 'Agent', task('look'));
  helper('one', { agentType: 'Explore', toolUseId: 'h1' }, (own) => {
    own.calls('x1', 'Bash', { command: 'ls' });
    own.result('x1', 'a');
    own.calls('h2', 'Agent', task('look deeper'));
    own.result('h2', 'Deep.', { toolUseResult: { status: 'completed', agentId: 'two' } });
    own.says('Found.');
  });
  helper('two', { toolUseId: 'h2' }, (own) => own.says('Deep.'));
  w.result('h1', 'Found.', { toolUseResult: { status: 'completed', agentId: 'one' } });
  // An older Claude names only the helper, in the result. This one goes on in the background.
  w.calls('h3', 'Task', task('wait'));
  w.result('h3', 'Async agent launched', { toolUseResult: { status: 'async_launched', isAsync: true, agentId: 'three' } });
  helper('three', null, (own) => own.says('Waited.'));
  w.calls('h4', 'Agent', task('fall'));
  helper('four', { toolUseId: 'h4' }, (own) => own.calls('x4', 'Bash', { command: 'sleep 9' }));
  w.result('h4', 'Async agent launched', { toolUseResult: { status: 'async_launched', agentId: 'four' } });
  w.says('Sent off.');
  writeLines(fileOf(home), w.lines);
  const chat = await only(home);
  const events = await all(claude.readOutside!(chat));
  assert.deepEqual(events.flatMap(({ event }) =>
    event.type === 'words' ? [`${event.parent ?? '-'} ${event.full}`] : event.type === 'act' && event.state !== 'running' ? [`${event.parent ?? '-'} ${event.itemId} ${event.state} ${event.output?.text ?? ''}`.trim()] : []), [
    '- Go', 'h1 x1 ok a', 'h2 Deep.', 'h1 h2 ok Deep.', 'h1 Found.', '- h1 ok Found.',
    'h3 Waited.', '- h3 ok Waited.', 'h4 x4 failed', '- h4 failed', '- Sent off.',
  ]);
  assert.deepEqual((await paged(claude, chat)).flat(), events);
});

test('pages from the end put together are the whole chat, with the same ids, and stay in place while it grows', async (t) => {
  const w = writer();
  for (let turn = 0; turn < 60; turn++) {
    w.person(`Question ${turn}`);
    for (let step = 0; step < turn % 7; step++) {
      w.calls(`c${turn}-${step}`, 'Bash', { command: `echo ${step}` });
      w.result(`c${turn}-${step}`, 'x'.repeat(300));
    }
    w.says(`Answer ${turn}`);
  }
  const home = freshHome(t);
  const file = writeLines(fileOf(home), w.lines);
  const chat = await only(home);
  const whole = await all(claude.readOutside!(chat));
  const pages = await paged(claude, chat);
  assert.ok(pages.length > 3);
  assert.deepEqual(pages.flat(), whole);

  const { from } = await claude.outsidePage!(chat, null);
  const older = await claude.outsidePage!(chat, from);
  w.person('And now?');
  appendFileSync(file, `${JSON.stringify(w.lines.at(-1))}\n`);
  assert.deepEqual(await claude.outsidePage!(chat, from), older);
  const last = await claude.outsidePage!(chat, null);
  // Just written and not answered: it may well be at work.
  assert.deepEqual([seen(last.events).at(-1), ofType(last.events, 'turn-began').length - ofType(last.events, 'turn-over').length], ['person: And now?', 1]);
});

test('a turn without an end is read in parts, and no result is torn from its call', async (t) => {
  const w = writer();
  w.person('Go on for days');
  for (let step = 0; step < 30; step++) {
    w.calls(`c${step}`, 'Bash', { command: 'long' });
    w.result(`c${step}`, 'y'.repeat(1024 * 1024));
  }
  w.says('Done.');
  const pages = await paged(claude, await chatOf(t, w.lines));
  assert.ok(pages.length > 2);
  const over = pages.flatMap((page) => ofType(page, 'act')).filter((act) => act.state !== 'running');
  assert.deepEqual([over.length, over.every((act) => act.state === 'ok' && act.output!.text!.length > 1000)], [30, true]);
  assert.ok(pages.every((page) => ofType(page, 'turn-over')[0]!.how === 'done'));
});

test('a chat of over 512 MB is listed and opens at its end', async (t) => {
  const home = freshHome(t);
  const w = writer();
  w.person('The beginning');
  const file = writeLines(fileOf(home), w.lines);
  truncateSync(file, 600 * 1024 * 1024);
  const tail = writer();
  tail.person('The end');
  tail.says('Yes.');
  appendFileSync(file, `\n${[...tail.lines, { type: 'ai-title', aiTitle: 'A long one' }].map((line) => JSON.stringify(line)).join('\n')}\n`);
  const chat = await only(home);
  assert.deepEqual([chat.title, chat.changedAt, chat.size > 600e6], ['A long one', clock, true]);
  const { events } = await claude.outsidePage!(chat, null);
  assert.deepEqual(seen(events), ['person: The end', 'agent: Yes.', 'done']);
});

test('a chat is open while a Claude with it lives, at work or not; a leftover file and a number used again do not count', async (t) => {
  const home = freshHome(t);
  const sessions = path.join(home, '.claude', 'sessions');
  mkdirSync(sessions, { recursive: true });
  const other = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
  t.after(() => other.kill());
  await once(other, 'spawn');
  const gone = spawn(process.execPath, ['-e', ''], { stdio: 'ignore' });
  await once(gone, 'exit');
  const say = (pid: number, sessionId: string, more = {}) => writeFileSync(path.join(sessions, `${pid}.json`), JSON.stringify({ pid, sessionId, status: 'idle', ...more }));
  say(other.pid!, 'lives');
  say(gone.pid!, 'crashed');
  say(process.pid, 'again', { procStart: 'Thu Dec 24 01:02:03 2020' });
  writeFileSync(path.join(sessions, '1.key'), 'nobody reads this');
  const chats = ['lives', 'crashed', 'again', 'closed'].map((agentSession) => ({ agentSession, file: fileOf(home, agentSession), changedAt: 0 }));
  assert.deepEqual(await claude.openOutside!(chats, { HOME: home }), new Map([['lives', 'open']]));
});

test('what a call of a server gave behind the turn stands at the call, whether the news came within a turn or after it', async (t) => {
  const w = writer();
  const wait = (id: string, task: string) => {
    w.calls(id, 'mcp__cindertrack__helper_wait', {});
    w.result(id, `MCP tool "cindertrack/helper_wait" is still running after 120s. It was moved to the background as task ${task} and keeps running`);
  };
  const news = (task: string, gave: string) => `<task-notification>\n<task-id>${task}</task-id>\n<status>completed</status>\n<summary>x</summary>\n<result>\n${gave}\n</result>\n</task-notification>`;
  w.person('Wait');
  wait('c1', 'k1');
  wait('c2', 'k2');
  w.line('attachment', { attachment: { type: 'queued_command', commandMode: 'task-notification', prompt: news('k1', 'fox has ended') } });
  w.says('One is done.');
  w.person(news('k2', '&quot;owl&quot; &amp;lt; has ended'), { origin: { kind: 'task-notification' } });
  w.says('Both are.');
  const last = new Map(ofType(await all(claude.readOutside!(await chatOf(t, w.lines))), 'act').map((act) => [act.itemId, [act.state, act.output?.text]]));
  assert.deepEqual([...last.values()], [['ok', 'fox has ended'], ['ok', '"owl" &lt; has ended']]);
});
