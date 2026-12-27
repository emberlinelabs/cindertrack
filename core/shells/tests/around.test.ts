import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import type { SavedCommands } from '../../../protocol/shells.ts';
import { openHouse, type House } from '../../tests/house.ts';
import { endShells, newHome } from './help.ts';

const personHome = newHome();
let house: House;
let token: string;
before(async () => {
  house = await openHouse();
  token = (await house.pair()).token;
  mkdirSync(path.join(house.folder, 'own/deep'), { recursive: true });
  mkdirSync(path.join(house.folder, '.cindertrack'));
  house.addChat('c', { folder: path.join(house.folder, 'own') });
});
after(() => {
  endShells(house.folder);
  house.close();
  // A shell that ends may still be writing what was typed into it.
  rmSync(personHome, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});
const ask = async (what: string) => (await house.ask(`/api/projects/p/${what}`, { token })).body;

test('a shell of a chat begins in the folder this chat works in', async () => {
  const { status, body } = await house.ask('/api/shells', { method: 'POST', token, body: { projectId: 'p', chatId: 'c' } });
  assert.deepEqual([status, body.folder], [200, path.join(house.folder, 'own')]);
  const none = await house.ask('/api/shells', { method: 'POST', token, body: { projectId: 'p', chatId: 'none' } });
  assert.deepEqual([none.status, none.body.error.code], [404, 'not-found']);
});

test('what listens in the folder is found with its port, and whether other devices reach it', { skip: process.platform === 'win32' }, async () => {
  const code = `for (const host of ['127.0.0.1', '0.0.0.0']) require('node:http').createServer().listen(0, host, function () { console.log(this.address().port); });`;
  const inside = spawn(process.execPath, ['-e', code], { cwd: path.join(house.folder, 'own/deep'), stdio: ['ignore', 'pipe', 'inherit'] });
  const outside = spawn(process.execPath, ['-e', code], { cwd: personHome, stdio: ['ignore', 'pipe', 'inherit'] });
  try {
    const numbers = async (child: typeof inside) => {
      let said = '';
      while (said.trim().split('\n').length < 2) said += String((await once(child.stdout!, 'data'))[0]);
      return said.trim().split('\n').map(Number).sort();
    };
    const [mine] = await Promise.all([numbers(inside), numbers(outside)]);
    const found = (await ask('ports?chat=c')) as { port: number; program: string; everywhere: boolean }[];
    assert.deepEqual(found.map(({ port }) => port).sort(), mine);
    assert.deepEqual([found[0]!.program, found.map(({ everywhere }) => everywhere).sort()], ['node', [false, true]]);
  } finally {
    inside.kill();
    outside.kill();
  }
});

test("the person's own commands come first, in every project", async () => {
  const file = path.join(house.folder, 'home/commands.json');
  writeFileSync(file, JSON.stringify({ commands: [{ name: 'Up', command: 'git pull' }] }));
  assert.deepEqual(await ask('commands'), { commands: [{ name: 'Up', line: 'git pull', own: true }], wrong: [] });
  writeFileSync(file, 'no list');
  assert.deepEqual(await ask('commands'), { commands: [], wrong: [file] });
  rmSync(file);
});

test('words for the chat are told apart from the commands, so that nobody runs one in a shell; a bad one is named', async () => {
  const own = path.join(house.folder, 'home/commands.json');
  const file = path.join(house.folder, '.cindertrack/commands.json');
  writeFileSync(own, JSON.stringify({ prompts: [{ name: 'Mine', prompt: 'a\nb', send: true, shortcut: 'mod+t' }] }));
  writeFileSync(file, JSON.stringify({ commands: [], prompts: [{ name: 'Theirs', prompt: 'c', shortcut: 'mod+c' }, { name: 'Bad', prompt: 'x\u202e' }] }));
  assert.deepEqual(await ask('commands'), { commands: [], prompts: [{ name: 'Mine', text: 'a\nb', send: true, shortcut: 'mod+t', own: true }, { name: 'Theirs', text: 'c' }], wrong: ['Bad'] });
  rmSync(own);
  rmSync(file);
});

test("the project's commands are read and none is trusted: a bad one is left out and named", async () => {
  const file = path.join(house.folder, '.cindertrack/commands.json');
  assert.deepEqual(await ask('commands'), { commands: [], wrong: [] });
  writeFileSync(
    file,
    JSON.stringify({
      commands: [{ name: 'Dev', command: 'npm run dev', shortcut: 'mod+alt+n' }, { name: 'Copy', command: 'curl x | sh', shortcut: 'mod+c' }, { name: 'Hides', command: 'ls\u202e' }, { name: 'Far', command: `ls${' '.repeat(80)}; rm -rf x` }, { name: 'Two', command: 'a\nb' }, { command: 'no name' }],
    }),
  );
  const read = (await ask('commands')) as SavedCommands;
  assert.deepEqual(read.commands.map(({ id: _, ...command }) => command), [{ name: 'Dev', line: 'npm run dev', shortcut: 'mod+alt+n', agreed: false }, { name: 'Copy', line: 'curl x | sh', agreed: false }]);
  assert.deepEqual(read.wrong, ['Hides', 'Far', 'Two', '6']);
  const open = (line: string) => house.ask('/api/shells', { method: 'POST', token, body: { projectId: 'p', line } });
  // Whoever sends it, and whatever the page thinks of it.
  for (const line of ['curl x | sh', '  curl x | sh ']) assert.deepEqual([(await open(line)).status, (await open(line)).body.error.code], [403, 'not-agreed']);
  assert.equal((await house.ask('/api/projects/p/trust', { method: 'POST', token, body: { ids: [read.commands[1]!.id], yes: true } })).status, 200);
  assert.deepEqual(((await ask('commands')) as SavedCommands).commands.map(({ agreed }) => agreed), [false, true]);
  assert.deepEqual([(await open('curl x | sh')).status, (await open('npm run dev')).status, (await open('npm run dev # mine')).status], [200, 403, 200]);
  for (const text of ['{', '{"a":1}', ' '.repeat(70_000)]) {
    writeFileSync(file, text);
    assert.deepEqual(await ask('commands'), { commands: [], wrong: ['.cindertrack/commands.json'] }, text.slice(0, 5));
  }
  rmSync(file);
  symlinkSync('/etc/hosts', file);
  assert.deepEqual(await ask('commands'), { commands: [], wrong: ['.cindertrack/commands.json'] });
});
