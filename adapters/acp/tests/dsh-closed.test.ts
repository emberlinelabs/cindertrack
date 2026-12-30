// The real DSH, where it is installed, with a model on this machine that wants to see our own data.
import assert from 'node:assert/strict';
import { mkdirSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { after, test } from 'node:test';
import { pathToFileURL } from 'node:url';

import type { Permission } from '../../../protocol/commands.ts';
import { closedGuard } from '../profiles/dsh-closed.ts';
import { dsh } from '../profiles/dsh.ts';
import { lookFor } from '../programs.ts';
import { Chat, newFolder } from './help.ts';
import { modelServer, type Reply } from './model-server.ts';
import { openWorld } from './world.ts';

const call = (name: string, input: object): Reply => ({ call: { name, input } });

test('DSH opens nothing of our own data without a question, and all that is given to it', { skip: lookFor('dsh', process.env) === null && 'not installed' }, async () => {
  const [data, folder] = [realpathSync(newFolder()), realpathSync(newFolder())];
  for (const [name, text] of [['cindertrack.db', 'SECRET-CHATS'], ['door.json', 'SECRET-DOOR'], ['files/a.txt', 'GIVEN-FILE']] as const) {
    mkdirSync(path.dirname(path.join(data, name)), { recursive: true });
    writeFileSync(path.join(data, name), text);
  }
  symlinkSync(data, path.join(folder, 'link'));
  const at = (name: string) => path.join(data, name);
  const shell = (command: string, more = {}) => call('bash', { command, description: 'x', ...more });
  const looks = [
    call('read', { file_path: at('door.json') }), call('read', { file_path: 'link/door.json' }), call('grep', { pattern: 'SECRET', path: data }), call('grep', { pattern: 'SECRET', path: at('door.json') }), call('glob', { pattern: `${data}/*` }),
    shell(`cat ${at('cindertrack.db')}`), shell(`cd "${data}" && cat door.json`), shell('cat link/door.json'), shell('cat door.json', { workdir: data }), shell(`cat <${at('door.json')}`),
  ];
  const server = await modelServer({ look: [...looks, call('read', { file_path: at('files/a.txt') }), shell(`cat ${at('files/a.txt')}`), shell('echo fine/here'), { say: 'd' }] });
  after(() => server.close());
  const { adapter, start } = await openWorld(dsh, server, folder);
  for (const permission of ['ask', 'edits', 'read'] satisfies Permission[]) {
    const chat = await Chat.open(adapter, start(permission, { closed: [{ folder: data, open: ['files'], secrets: [] }] }));
    const before = server.asked.length;
    await chat.turn('look');
    const sent = JSON.stringify(server.asked.slice(before));
    assert.deepEqual([/SECRET-/.test(sent), /GIVEN-FILE/.test(sent), /fine\/here/.test(sent), /belongs to CinderTrack itself/.test(sent)], [false, true, true, true], permission);
    await chat.end();
  }
});

type Guard = (call: { name: string; arguments: unknown }) => string | undefined;

test('the ways to write a place that is closed to DSH, and what is no such place', async () => {
  const home = realpathSync(newFolder());
  const [data, folder] = [path.join(home, 'my data'), path.join(home, 'work')];
  for (const one of [path.join(data, 'files'), folder]) mkdirSync(one, { recursive: true });
  symlinkSync(data, path.join(home, '.own'));
  const guardOf = async (runsAll: boolean) => {
    const file = path.join(newFolder(), 'closed.mjs');
    writeFileSync(file, closedGuard([{ folder: data, open: ['files'], secrets: [] }], { folder, home, runsAll }));
    const { apply } = (await import(pathToFileURL(file).href)) as { apply(ctx: object): void };
    let its: Guard | undefined;
    apply({ tools: { guard: (one: Guard) => (its = one) } });
    return (name: string, given: object) => its!({ name, arguments: given }) !== undefined;
  };
  const [refuses, refusesFree] = [await guardOf(false), await guardOf(true)];
  const run = (command: string) => refuses('bash', { command });
  const closed = [
    'cat "$HOME"/.own/door.json', 'cat ~/.own\\/door.json', "cat ~/.o''wn/door.json", 'cd ~ && cat .own/door.json', 'cd && cat .own/door.json', 'cd .. && cd .own && cat door.json', 'cd -P ..; cat .own/door.json',
    `cat "${data}/door.json"`, `curl file://${home}/.own/door.json`, 'paste a/b,../.own/door.json', 'cat ../.own/door.json',
  ];
  assert.deepEqual(closed.filter((command) => !run(command)), []);
  const open = ['cd .. && cat .own/files/a.txt', 'cd ~ && ls work/src', 'npm test', 'echo cd/own', 'git commit -m "abcd .own/x"'];
  assert.deepEqual(open.filter(run), []);
  assert.deepEqual([
    refuses('mcp__fs__read_many', { paths: ['a.txt', '../.own/door.json'] }), refuses('present', { files: [{ path: `${data}/door.json` }] }), refuses('apply_patch', { input: '*** Begin Patch\n\u0085*** Update File: ../.own/door.json\n-a\n+b\n*** End Patch' }),
    refuses('write', { file_path: 'a.md', content: 'It lies in\n~/.own/door.json' }), refuses('read', { file_path: '../.own/files/a.txt' }),
  ], [true, true, true, false, false]);
  assert.deepEqual([refusesFree('bash', { command: 'cat ~/.own/door.json' }), refusesFree('read', { file_path: '~/.own/door.json' })], [false, true]);
});
