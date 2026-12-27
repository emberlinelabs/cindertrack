import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openHome as openWorld } from './home.ts';

test('quick commands of the project are added, changed and removed, and the rest of the file stays', async (t) => {
  const { write, read, get, post } = openWorld(t);
  const send = (was: unknown, command: unknown) => post('commands', { project: 'shop', was, command });
  assert.deepEqual(await get('commands?project=shop'), []);
  await send(null, { name: 'Test', command: 'npm test', shortcut: 'mod+t' });
  assert.deepEqual(JSON.parse(read('shop/.cindertrack/commands.json')), { commands: [{ name: 'Test', command: 'npm test', shortcut: 'mod+t' }] });

  const text = '{\n  // ours\n  "commands": [\n    { "name": "Test", "command": "npm test", "icon": "x" }, // often\n    { "name": 5 }\n  ],\n  "more": 1\n}\n';
  write('shop/.cindertrack/commands.json', text);
  const [first, ...others] = await get('commands?project=shop');
  assert.deepEqual([first.name, first.command, others], ['Test', 'npm test', []]);
  assert.equal((await send({ name: 'Test', version: 'old' }, null)).refused, 'changed');
  await send(first, { name: 'Test', command: 'npm run all', shortcut: 'mod+shift+t' });
  assert.equal(read('shop/.cindertrack/commands.json'), text.replace('npm test', 'npm run all').replace('"icon": "x"', '"icon": "x", "shortcut": "mod+shift+t"'));
  assert.equal((await send(null, { name: 'Test', command: 'x' })).refused, 'exists');
  assert.equal((await send(null, { name: 'Other', command: 'x', shortcut: 'mod+shift+t' })).refused, 'exists');
  for (const command of [{ name: '', command: 'x' }, { name: 'a', command: ' ' }, { name: 'a', command: 'x', shortcut: 't' }]) assert.equal((await send(null, command)).refused, 'not-understood');
  const [again] = await get('commands?project=shop');
  await send(again, null);
  assert.equal(read('shop/.cindertrack/commands.json'), text.replace('    { "name": "Test", "command": "npm test", "icon": "x" }, // often\n', ''));
});

test('the person has a list of their own, beside those of the projects and with the same rules', async (t) => {
  const { read, get, post } = openWorld(t);
  const send = (was: unknown, command: unknown) => post('commands', { was, command });
  assert.deepEqual(await get('commands'), []);
  await send(null, { name: 'Up', command: 'git pull' });
  assert.deepEqual(JSON.parse(read('data/commands.json')), { commands: [{ name: 'Up', command: 'git pull' }] });
  assert.deepEqual(await get('commands?project=shop'), []);
  const [seen] = await get('commands');
  await send(seen, { name: 'Up', command: 'git pull --rebase' });
  assert.equal((await send(seen, { name: 'Up', command: 'git fetch' })).refused, 'changed');
  for (let n = 1; n < 100; n++) await send(null, { name: `c${n}`, command: 'x' });
  assert.equal((await send(null, { name: 'one more', command: 'x' })).refused, 'too-many');
});

test('words for the chat stand beside the commands in the same file, and a version that knows only commands still reads it', async (t) => {
  const { write, read, get, post } = openWorld(t);
  const send = (was: unknown, prompt: unknown) => post('prompts', { project: 'shop', was, prompt });
  await send(null, { name: 'Review', prompt: 'Read this diff.\nBe strict.', send: true });
  const file = () => JSON.parse(read('shop/.cindertrack/commands.json'));
  assert.deepEqual(file(), { commands: [], prompts: [{ name: 'Review', prompt: 'Read this diff.\nBe strict.', send: true }] });
  assert.deepEqual(await get('commands?project=shop'), []);
  const [seen] = await get('prompts?project=shop');
  await send(seen, { name: 'Review', prompt: 'Read it', shortcut: 'mod+shift+y' });
  assert.deepEqual(file().prompts, [{ name: 'Review', prompt: 'Read it', shortcut: 'mod+shift+y' }]);
  // One key does one thing, whichever list it stands in.
  assert.equal((await post('commands', { project: 'shop', was: null, command: { name: 'Test', command: 'x', shortcut: 'mod+shift+y' } })).refused, 'exists');
  for (const prompt of [{ name: 'a', prompt: ' ' }, { name: 'a', prompt: 'b\u202ec' }, { name: 'a', prompt: 'x', send: false }]) assert.equal((await send(null, prompt)).refused, 'not-understood');
  write('shop/.cindertrack/commands.json', '{ "commands": [{ "name": "Test", "command": "npm test" }] }\n');
  await send(null, { name: 'Family', prompt: '👨‍👩‍👧 hello' });
  assert.deepEqual(file(), { commands: [{ name: 'Test', command: 'npm test' }], prompts: [{ name: 'Family', prompt: '👨‍👩‍👧 hello' }] });
});
