import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

import { Chat, overIn, wordsIn } from '../../acp/tests/help.ts';
import { signal } from '../../processes.ts';
import { cardOf, newFolder, programFor, standIn } from './help.ts';

const says = 'Crêpes, 🌧️ then crème';
const rows = (chat: Chat) => chat.of('act').filter((act) => act.state !== 'running').map(({ act, state }) => [act.kind === 'other' ? act.name : act.kind, state]);

test('two events in a line, colours, words between the lines, a line nobody knows, half a line: nothing is lost', async () => {
  const { adapter, start } = standIn('amp');
  const chat = await Chat.open(adapter, start());
  const events = await chat.turn('odd');
  assert.equal(overIn(events).how, 'done', overIn(events).error?.text);
  assert.equal(chat.of('words').filter(({ who }) => who === 'agent').length, 2, 'two whole texts are two rows');
  assert.equal(wordsIn(events), 'OneTwo');
  assert.deepEqual(rows(chat), [['text', 'ok'], ['weather', 'ok'], ['hologram', 'ok'], ['plan', 'ok'], ['text', 'ok']]);
  const [stray, weather, , , half] = chat.of('act').map(({ act }) => act);
  assert.deepEqual(stray, { kind: 'other', name: 'text', input: { text: 'warning: something about {braces}\nand more' } });
  assert.deepEqual(weather, { kind: 'other', name: 'weather', input: { type: 'weather', sky: 'grey' } });
  assert.ok(JSON.stringify(half).includes('assistant'));
  assert.deepEqual(await chat.end(), []);
});

test('what a program has written before it ended is read, however busy this process is', async () => {
  const { adapter, start, home } = standIn('amp');
  // Written in two pieces, the second with the end of the program.
  writeFileSync(path.join(home, 'program'), `#!${process.execPath}
    const say = (text) => JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text }] } }) + '\\n';
    process.stdout.write(say('One'));
    process.stdin.resume().on('end', () => setTimeout(() => process.stdout.write(say('Two'.padEnd(60_000, '.')) + say('Three')), 50));
  `, { mode: 0o755 });
  const chat = new Chat();
  const busy = new Int32Array(new SharedArrayBuffer(4));
  chat.agent = await adapter.open(start(), (event) => {
    chat.tell(event);
    if (event.type === 'words' && event.who === 'agent') Atomics.wait(busy, 0, 0, 700);
  });
  const events = await chat.turn('talk');
  assert.equal(overIn(events).how, 'done');
  assert.ok(wordsIn(events).endsWith('Three'), wordsIn(events).slice(0, 80));
  assert.deepEqual(await chat.end(), []);
});

test('lines of 10 MB: the turn goes on, and what is shown of them is short', async () => {
  const { adapter, start } = standIn('amp');
  const chat = await Chat.open(adapter, start());
  const events = await chat.turn('huge');
  assert.equal(wordsIn(events), 'Read.');
  assert.deepEqual(rows(chat), [['run', 'ok'], ['strange', 'ok']]);
  assert.ok(chat.of('act').every((act) => JSON.stringify(act).length < 100_000));
  assert.ok(chat.of('act').find((act) => act.output)!.output!.cut! > 10_000_000);
  assert.deepEqual(await chat.end(), []);
});

test('acts have their meaning by the table of the card, and what a turn used is told', async () => {
  const { adapter, start } = standIn('amp');
  const chat = await Chat.open(adapter, start());
  assert.deepEqual(overIn(await chat.turn('act')).error, undefined);
  assert.deepEqual(chat.of('act').at(-1), { type: 'act', itemId: chat.of('act')[0]!.itemId, act: { kind: 'run', command: 'ls' }, state: 'ok', output: { text: 'a.txt' } });
  assert.deepEqual(chat.of('used')[0], { type: 'used', model: 'house/small', input: 10, cacheRead: 20, cacheWritten: 5, output: 3 });
  assert.deepEqual(chat.of('identity').map(({ model }) => model), ['house/small']);
  assert.deepEqual(await chat.end(), []);
});

test('a question on a terminal nobody sees ends the turn, with the question', async () => {
  const { adapter, start } = standIn('aider');
  const chat = await Chat.open(adapter, start());
  const over = overIn(await chat.turn('asks'));
  assert.equal(over.how, 'failed');
  assert.equal(over.error!.code, 'asked-in-terminal');
  assert.match(over.error!.text, /Aider asked something .* \(Y\)es\/\(N\)o/);
  assert.equal(overIn(await chat.turn('talk')).how, 'done');
  assert.deepEqual(await chat.end(), []);
});

test('a program that fails says why; one that says nothing has failed too', async () => {
  const { adapter, start } = standIn('gemini', { exit: { fine: [0], means: { 1: 'the provider refused' } } });
  const chat = await Chat.open(adapter, start());
  assert.deepEqual(overIn(await chat.turn('fails')).error, { code: 'agent-error', text: 'Gemini CLI: the provider refused. The model is not there' });
  assert.deepEqual(overIn(await chat.turn('signed-out')).error, { code: 'signed-out', text: 'Gemini CLI: the provider refused. You are not logged in.. Sign in with `gemini`' });
  assert.deepEqual(await chat.end(), []);
  const silent = standIn('continue');
  const other = await Chat.open(silent.adapter, silent.start());
  assert.deepEqual(overIn(await other.turn('says-nothing')).error, { code: 'agent-error', text: 'Continue: it ended without a word' });
  assert.deepEqual(await other.end(), []);
});

test('of what a program wrote about its end, the line that names the error is told', async () => {
  const { adapter, start, home } = standIn('amp');
  writeFileSync(path.join(home, 'program'), '#!/bin/sh\nprintf "  at main.js:1\\nError: the disk is full\\n  at x.js:2\\n\\nNode.js v26\\n" >&2\nexit 7\n', { mode: 0o755 });
  const chat = await Chat.open(adapter, start());
  assert.equal(overIn(await chat.turn('talk')).error!.text, 'Amp: it ended with code 7. Error: the disk is full');
  assert.deepEqual(await chat.end(), []);
});

test('a program that stays after its last line is ended, and the turn is done', async () => {
  const { adapter, start } = standIn('qwen');
  const chat = await Chat.open(adapter, start());
  const events = await chat.turn('stays');
  assert.equal(overIn(events).how, 'done');
  assert.equal(wordsIn(events), says);
  assert.deepEqual(await chat.end(), []);
});

test('plain text: a bar is one line, colours and empty lines at the ends are gone, and so is what the card drops', async () => {
  const { adapter, start } = standIn('aider');
  const chat = await Chat.open(adapter, start());
  assert.equal(wordsIn(await chat.turn('bar')), '100%\nReady\n\n\nBye');
  assert.deepEqual(await chat.end(), []);
});

test('a program that remembers nothing is told each time what was said', async () => {
  const { adapter, start, noted } = standIn('continue');
  const chat = await Chat.open(adapter, start({ preface: 'Be kind.' }));
  await chat.turn('talk');
  await chat.turn('and now?');
  const [first, second] = noted();
  assert.equal(first!.whole, 'Be kind.\n\ntalk');
  assert.ok(second!.whole.startsWith('Be kind.\n\nThis conversation has begun already'));
  assert.ok(second!.whole.endsWith(`The person:\ntalk\n\nYou:\n${says}\n\nand now?`));
  assert.deepEqual(chat.of('identity'), []);
  assert.deepEqual(await chat.end(), []);
});

test('what was said is cut so that it goes on a command line, in letters of several bytes too', async () => {
  const { adapter, start, noted } = standIn('continue');
  const chat = await Chat.open(adapter, start());
  await chat.turn('€'.repeat(39_900));
  assert.equal(overIn(await chat.turn('and now?')).how, 'done');
  const { whole } = noted().at(-1)!;
  assert.ok(Buffer.byteLength(whole) < 101_000 && whole.includes('so far:\n\n€€') && whole.endsWith('and now?'));
  await chat.end();
});

test('one that remembers is told the preface once, and goes on by its id with what was changed', async () => {
  const { adapter, start, noted } = standIn('gemini');
  const chat = await Chat.open(adapter, start({ preface: 'Be kind.', moreFolders: ['/x', '/y'] }));
  await chat.turn('talk');
  await chat.agent.change!({ permission: 'free', model: 'big' });
  await chat.turn('more', { files: [{ name: 'a.txt', mime: 'text/plain', path: '/tmp/a.txt', bytes: 1 }] });
  const { agentSession } = chat.of('identity')[0]!;
  assert.deepEqual(noted().map(({ words, whole }) => [words, whole]), [
    [['--output-format', 'stream-json', '--approval-mode', 'plan', '--include-directories', '/x', '--include-directories', '/y'], 'Be kind.\n\ntalk'],
    [['--resume', agentSession, '--output-format', 'stream-json', '--approval-mode', 'yolo', '--model', 'big', '--include-directories', '/x', '--include-directories', '/y'], 'more\n\nFiles that go with this message:\n- /tmp/a.txt'],
  ]);
  await assert.rejects(chat.agent.change!({ permission: 'ask' }), { code: 'no-permission' });
  assert.deepEqual(await chat.end(), []);
});

test('what was said before it came is told with the first message; to one that remembers nothing each time', async () => {
  const [forgets, remembers] = [standIn('continue'), standIn('gemini')];
  for (const { adapter, start } of [forgets, remembers]) {
    const chat = await Chat.open(adapter, start({ told: 'Said before.' }));
    await chat.turn('talk');
    await chat.turn('more');
    assert.deepEqual(await chat.end(), []);
  }
  assert.deepEqual(forgets.noted().map(({ whole }) => whole.startsWith('Said before.\n\n')), [true, true]);
  assert.deepEqual(remembers.noted().map(({ whole }) => whole), ['Said before.\n\ntalk', 'more']);
});

test('a session that goes on with other words than it began with is told them once', async () => {
  const { adapter, start, noted } = standIn('gemini');
  const first = await Chat.open(adapter, start());
  await first.turn('talk');
  const { agentSession } = first.of('identity')[0]!;
  await first.end();
  const chat = await Chat.open(adapter, start({ preface: 'Be kind.', prefaceTold: false, resume: { agentSession, asNew: false } }));
  await chat.turn('go on');
  await chat.turn('more');
  assert.deepEqual(noted().map(({ whole }) => whole), ['talk', 'Be kind.\n\ngo on', 'more']);
  assert.deepEqual(await chat.end(), []);
});

test('a model the program keeps in a chat is not changed without a word', async () => {
  const { adapter, start, noted } = standIn('amp');
  const chat = await Chat.open(adapter, start());
  await chat.turn('talk');
  await chat.agent.change!({ model: 'other/one' });
  assert.match(chat.of('said')[0]!.text, /Amp keeps the model/);
  await chat.turn('talk');
  assert.ok(!noted()[1]!.words.includes('other/one'));
  assert.deepEqual(await chat.end(), []);
});

test('a session the program has forgotten: it is said, and the next message begins a new one', async () => {
  const { adapter, start } = standIn('amp', { forgotten: ['no conversation found'] });
  const chat = await Chat.open(adapter, start({ resume: { agentSession: 'long-gone', asNew: false } }));
  assert.equal(overIn(await chat.turn('talk')).error!.code, 'session-forgotten');
  assert.equal(overIn(await chat.turn('talk')).how, 'done');
  assert.notEqual(chat.of('identity').at(-1)!.agentSession, 'long-gone');
  assert.deepEqual(await chat.end(), []);
});

test('a branch is begun from the old session and is a new one', async () => {
  const { adapter, start, noted } = standIn('droid');
  const first = await Chat.open(adapter, start());
  await first.turn('talk');
  const { agentSession } = first.of('identity')[0]!;
  assert.deepEqual(await first.end(), []);
  const branch = await Chat.open(adapter, start({ resume: { agentSession, asNew: true } }));
  await branch.turn('talk');
  await branch.turn('talk');
  assert.deepEqual(noted()[1]!.words.slice(0, 3), ['exec', '--fork', agentSession]);
  const { agentSession: fresh } = branch.of('identity')[0]!;
  assert.notEqual(fresh, agentSession);
  assert.deepEqual(noted()[2]!.words.slice(0, 3), ['exec', '--session-id', fresh]);
  assert.deepEqual(await branch.end(), []);
});

test('skills, tools and pictures are handed over as files; the token stands in no word', async () => {
  const skill = newFolder();
  writeFileSync(path.join(skill, 'SKILL.md'), 'x');
  const begin = [...cardOf('kimi').begin, { put: 'pictures' as const, as: ['--image', '{}'] }];
  const { adapter, start, noted } = standIn('kimi', { begin, goOn: begin });
  assert.deepEqual([adapter.abilities.skills, adapter.abilities.tools, adapter.abilities.images], ['per-chat', 'mcp', true]);
  const scratch = newFolder();
  const chat = await Chat.open(adapter, start({ scratch, skills: [{ id: 'lean', folder: skill }], tools: { address: 'http://127.0.0.1:1/mcp', token: 'secret-token', names: [] } }));
  const picture = path.join(newFolder(), 'a.png');
  writeFileSync(picture, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'));
  await chat.turn('talk', { files: [{ name: 'a.png', mime: 'image/png', path: picture, bytes: 70 }] });
  const { words, whole } = noted()[0]!;
  const behind = (word: string) => words[words.indexOf(word) + 1]!;
  assert.equal(readFileSync(path.join(behind('--skills-dir'), 'lean', 'SKILL.md'), 'utf8'), 'x');
  assert.deepEqual(JSON.parse(readFileSync(behind('--mcp-config-file'), 'utf8')), { mcpServers: { cindertrack: { url: 'http://127.0.0.1:1/mcp', headers: { Authorization: 'Bearer secret-token' } } } });
  assert.equal(behind('--image'), picture);
  assert.equal(whole, 'talk');
  assert.ok(!words.join(' ').includes('secret-token'));
  assert.equal(chat.of('identity')[0]!.agentSession, behind('--session'));
  assert.deepEqual(await chat.end(), []);
});

test('the program gets no key of another provider, but its own and everything else', async () => {
  const { adapter, start, noted } = standIn('amp');
  const keys = { ANTHROPIC_API_KEY: 'a', OPENAI_API_KEY: 'b', CLAUDE_CODE_OAUTH_TOKEN: 'c', GEMINI_API_KEY: 'd', AMP_API_KEY: 'own', GITHUB_TOKEN: 'g', DATABASE_URL: 'x' };
  const chat = await Chat.open(adapter, start({ environment: keys }));
  await chat.turn('talk');
  const { environment } = noted()[0]!;
  assert.deepEqual(Object.keys(keys).filter((name) => name in environment), ['AMP_API_KEY', 'GITHUB_TOKEN', 'DATABASE_URL']);
  assert.equal(environment.AMP_SKIP_UPDATE_CHECK, '1');
  assert.deepEqual(await chat.end(), []);
});

test('no shell reads a message, and one that would be an option is refused', async () => {
  const { adapter, start, noted, home } = standIn('continue');
  const chat = await Chat.open(adapter, start());
  const evil = `--allow $(touch ${home}/was-run) ; touch ${home}/was-run`;
  await chat.turn(evil);
  assert.equal(noted()[0]!.words.at(-1), evil);
  assert.ok(!existsSync(path.join(home, 'was-run')));
  assert.deepEqual(await chat.end(), []);
  const bare = standIn('continue', { begin: ['-p', { put: 'permission' as const, as: ['{}'] }, { put: 'message' as const, as: ['{}'] }] });
  const other = await Chat.open(bare.adapter, bare.start());
  assert.equal(overIn(await other.turn(evil)).error!.code, 'looks-like-option');
  assert.deepEqual(bare.noted(), []);
  assert.deepEqual(await other.end(), []);
});

test('a stop that is not heard ends the program with all it has started', async () => {
  const { adapter, start, home } = standIn('amp', {}, { stopMs: 50 });
  const program = path.join(home, 'program');
  writeFileSync(program, `#!/bin/sh\ntrap '' INT TERM\nsleep 1000 &\necho $! > ${home}/below\necho '{"type":"system","subtype":"init","session_id":"s"}'\nwhile true; do sleep 1000; done\n`, { mode: 0o755 });
  const chat = await Chat.open(adapter, start());
  await chat.agent.send(chat.message('hang'));
  await chat.until(() => chat.of('identity').length > 0);
  await chat.agent.stop();
  await chat.until(() => chat.of('turn-over').length > 0);
  assert.equal(chat.of('turn-over')[0]!.how, 'stopped');
  const below = Number(readFileSync(path.join(home, 'below'), 'utf8'));
  for (; signal(below, 0); ) await new Promise((resolve) => setTimeout(resolve, 5));
  assert.deepEqual(await chat.end(), []);
});

test('found: version, signed in by a word of its own or by its key, its models, and how to get it', async () => {
  const signIn = { command: 'house login', check: ['--signed-in'], keys: ['HOUSE_API_KEY'], says: [] };
  const { adapter, environment, home } = standIn('gemini', { signIn, models: { list: [{ id: 'auto', efforts: [], defaultEffort: null, context: null }], ask: ['--models'] } });
  assert.deepEqual(await adapter.find(environment), { installed: true, version: '1.2.3', path: path.join(home, 'program'), signedIn: true, toDo: null });
  writeFileSync(path.join(home, 'signed-out'), '');
  assert.deepEqual(await adapter.find(environment).then(({ signedIn, toDo }) => [signedIn, toDo]), [false, { command: 'house login' }]);
  assert.equal((await adapter.find({ ...environment, HOUSE_API_KEY: 'x' })).signedIn, true);
  assert.deepEqual((await adapter.models(environment)).map(({ id, rank }) => [id, rank]), [['auto', 0], ['house/small', 1], ['house/big', 2]]);
  const nowhere = standIn('amp', { program: ['no-such-program'] });
  assert.deepEqual(await nowhere.adapter.find(nowhere.environment), { installed: false, version: null, path: null, signedIn: null, toDo: { command: 'curl -fsSL https://ampcode.com/install.sh | bash', address: 'https://ampcode.com/docs/cli' } });
  await assert.rejects(Chat.open(nowhere.adapter, nowhere.start()), { code: 'not-installed' });
});

test('a program that is there and cannot be started fails the turn and leaves nothing hanging', async () => {
  const { adapter, start, home } = standIn('amp');
  writeFileSync(programFor('amp', home), '#!/no/such/interpreter\n');
  const chat = await Chat.open(adapter, start());
  assert.match(overIn(await chat.turn('talk')).error!.text, /could not be started/);
  assert.deepEqual(await chat.end(), []);
});
