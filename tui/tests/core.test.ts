// `ct` with the real core and the scripted agent: it starts the core itself, and a whole turn, a permission, Stop and a core that goes away are lived through.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { endRunners } from '../../core/chats/tests/world.ts';
import type { Script } from '../../adapters/testkit/scripted.ts';
import { keys, openScreen, program } from './screen.ts';

const root = path.join(import.meta.dirname, '../..');
const skip = program ? false : 'ct is not built: cargo build in tui/';

const turn = (...steps: object[]) => [{ type: 'turn-began', turnId: 'turn-{n}' }, { step: 'person' }, ...steps, { type: 'turn-over', turnId: 'turn-{n}', how: 'done' }];
const command = { kind: 'run', command: 'rm -r build' };
const script = {
  'ask me first': turn(
    { type: 'act', itemId: 'act-{n}', act: command, state: 'running' },
    { type: 'ask', askId: 'ask-{n}', actId: 'act-{n}', ask: { kind: 'permission', act: command, fields: [], choices: [{ id: 'yes', allows: true, lasts: 'once' }, { id: 'no', allows: false, lasts: 'once' }] } },
    { step: 'await', command: 'answer' },
    { type: 'act', itemId: 'act-{n}', act: command, state: 'ok', output: { text: 'gone' } },
    { type: 'words', itemId: 'words-{n}', who: 'agent', full: 'The folder is **gone**.' },
  ),
  'work for long': turn({ type: 'words', itemId: 'words-{n}', who: 'agent', full: 'I begin.' }, { type: 'act', itemId: 'act-{n}', act: { kind: 'run', command: 'sleep 999' }, state: 'running' }, { step: 'await', command: 'fold' }),
} as unknown as Script;

const freePort = () => new Promise<number>((done) => {
  const server = createServer().listen(0, '127.0.0.1', () => {
    const { port } = server.address() as AddressInfo;
    server.close(() => done(port));
  });
});

test('from the first word in an empty home to a core that went away and came back', { skip, timeout: 90_000 }, async (t) => {
  const top = realpathSync(mkdtempSync(path.join(tmpdir(), 'ct-core-')));
  const [home, work] = [path.join(top, 'home'), path.join(top, 'work')];
  for (const folder of [home, work]) mkdirSync(folder);
  writeFileSync(path.join(top, 'script.json'), JSON.stringify(script));
  const env = {
    PATH: `${path.dirname(process.execPath)}:/usr/bin:/bin`, HOME: top, SHELL: '/bin/sh', LANG: 'en_US.UTF-8', TMPDIR: tmpdir(),
    CINDERTRACK_HOME: home, CINDERTRACK_PORT: String(await freePort()), CINDERTRACK_TEST_ADAPTERS: '1', CINDERTRACK_TEST_SCRIPT: path.join(top, 'script.json'), CINDERTRACK_PROGRAM: path.join(root, 'cindertrack.mjs'), CINDERTRACK_NODE: process.execPath,
  };
  const ct = (...words: string[]) => new Promise<{ code: number; out: string; error: string }>((done) => {
    const its = execFile(program!, words, { cwd: work, env }, (error, out, said) => done({ code: Number(error?.code ?? 0), out, error: said }));
    its.stdin!.end();
  });
  t.after(async () => {
    await ct('stop');
    await endRunners(home);
    rmSync(top, { recursive: true, force: true });
  });

  // Nothing runs yet, the folder is no project, and nobody was let in.
  assert.deepEqual(await ct('-p', 'say this back'), { code: 0, out: 'say this back\n', error: '' });
  const asking = await ct('-p', 'ask me first');
  assert.equal(asking.code, 2);
  assert.match(asking.error, /It asks something: rm -r build/);

  const screen = openScreen(home, { cwd: work, env, args: ['ask', 'me', 'first'] });
  t.after(() => screen.close());
  await screen.sees('wants to run a command');
  // A press in the moment the card came is not for it, so it is pressed until it counts.
  await screen.sees(() => { if (screen.text().includes('wants to run a command')) screen.press(keys.enter); return screen.text().includes('The folder is gone.'); });
  await screen.sees('Message Scripted');

  screen.press('work for long', keys.enter);
  await screen.sees('I begin.');
  await screen.sees('sleep 999');
  screen.press(keys.esc);
  await screen.sees(/[Ss]topped/);

  // The core goes, what is written stays, and the next core takes it.
  screen.press('are you there');
  await screen.sees('are you there');
  const { pid } = JSON.parse(readFileSync(path.join(home, 'door.json'), 'utf8')) as { pid?: number };
  assert.equal((await ct('stop')).code, 0, `the core ${pid ?? ''} ends`);
  await screen.sees('No connection');
  assert.ok(screen.text().includes('are you there'));
  // It is said that none runs any more, and one key starts it.
  await screen.sees('^R starts it');
  screen.press('\x12');
  await screen.sees(() => !/No connection|does not run|tarting/.test(screen.text()));
  screen.resize(80, 24);
  screen.press(keys.enter);
  await screen.sees(/are you there[\s\S]*are you there/);

  screen.press(keys.leave);
  await screen.sees('Press ^C once more to leave');
  screen.press(keys.leave);
  await screen.sees(() => screen.ended() !== null);
  assert.equal(screen.ended()!.exitCode, 0);

  // And the last chat of the folder goes on.
  assert.deepEqual(await ct('-c', '-p', 'and once more'), { code: 0, out: 'and once more\n', error: '' });
});

test('a start that takes long says what it waits for, and leaves it in the log', { skip: skip || process.platform === 'win32', timeout: 90_000 }, async (t) => {
  const home = realpathSync(mkdtempSync(path.join(tmpdir(), 'ct-slow-')));
  const go = path.join(home, 'go');
  // In the place of the core: it does nothing until this file is there, and ends then.
  writeFileSync(path.join(home, 'slow.sh'), `while [ ! -e '${go}' ]; do sleep 0.1; done; exit 3`);
  const screen = openScreen(home, { env: { CINDERTRACK_NODE: '/bin/sh', CINDERTRACK_PROGRAM: path.join(home, 'slow.sh') } });
  t.after(() => { writeFileSync(go, ''); screen.close(); rmSync(home, { recursive: true, force: true }); });
  // Folders for a while have long names, which are broken anywhere.
  const seen = () => screen.text().replace(/\s+/g, '');
  await screen.sees(() => /stillstarting\.ctwaitsfor[^ ]+core\.lock\.Whatitsaysstandsin[^ ]+ct-start\.log/.test(seen()));
  writeFileSync(go, '');
  await screen.sees(() => seen().includes('itendedafter'));
  assert.match(readFileSync(path.join(home, 'ct-start.log'), 'utf8'), /^ct: \/bin\/sh .*slow\.sh start, at \d+\nct: after 5 s ct still waits for .*core\.lock\nct: it ended after .*: exit status: 3\n/);
});
