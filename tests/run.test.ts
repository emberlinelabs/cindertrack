import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import net, { type AddressInfo, type Server } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { byKind, count, myTurn, reaching, run } from './run.mjs';

async function freePort(): Promise<number> {
  const server = net.createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  await new Promise((done) => server.close(done));
  return port;
}

test('one run at a time: the second waits, says so once, and begins when the first is over', async () => {
  const port = await freePort();
  const lines = new Set<net.Socket>();
  const first = await myTurn(port) as Server;
  first.on('connection', (line) => lines.add(line));
  const said: string[] = [];
  let isSecond = false;
  const second = myTurn(port, (text: string) => void said.push(text)).then((server) => { isSecond = true; return server!; });
  while (said.length === 0) await new Promise((next) => setTimeout(next, 5));
  assert.equal(isSecond, false);
  // As when its process ends.
  first.close();
  for (const line of lines) line.destroy();
  (await second).close();
  assert.equal(said.length, 1);
});

test('another program on that port keeps nobody waiting', async (t) => {
  const other = net.createServer((line) => line.end('HTTP/1.1 400\r\n')).listen(0, '127.0.0.1');
  t.after(() => other.close());
  await once(other, 'listening');
  assert.equal(await myTurn((other.address() as AddressInfo).port), null);
});

test('a change leads to the tests that import it, also over others and in a circle', () => {
  const at = (name: string) => path.resolve('/r', name);
  const texts: Record<string, string> = {
    'a.test.ts': "import { b } from './b.ts';", 'b.ts': "import c from '../r/c.json';\nimport './d.ts';", 'd.ts': "export * from './b.ts';",
    'e.test.ts': "const later = () => import('./f.ts');", 'f.ts': '', 'g.test.ts': "import 'node:path';",
  };
  const read = (file: string) => texts[path.basename(file)]!;
  const tests = ['a.test.ts', 'e.test.ts', 'g.test.ts'].map(at);
  const names = (...changed: string[]) => reaching(changed.map(at), tests, read).map((file: string) => path.basename(file));
  assert.deepEqual([names('c.json'), names('d.ts'), names('f.ts'), names('g.test.ts'), names('x.ts')], [['a.test.ts'], ['a.test.ts'], ['e.test.ts'], ['g.test.ts'], []]);
});

test('a test that starts a core, a runner or an agent, also by its path, is no unit test; one that only names a type of it or reads its file is', () => {
  const kinds = byKind();
  const kindOf = (file: string) => Object.entries(kinds).find(([, files]) => files!.includes(file))?.[0];
  const some = {
    'core/chats/tests/chats.test.ts': 'integration', 'core/tests/main.test.ts': 'integration', 'core/chats/tests/recover.test.ts': 'integration', 'runner/tests/runner.test.ts': 'integration',
    'adapters/acp/tests/suite.test.ts': 'integration', 'tests/browser.test.ts': 'e2e', 'tests/borders.test.ts': 'unit', 'core/goals/tests/states.test.ts': 'unit',
  };
  assert.deepEqual(Object.fromEntries(Object.keys(some).map((file) => [file, kindOf(file)])), some);
});

test('a log hears of each test file that is over, whatever came of it', async (t) => {
  const folder = mkdtempSync(path.join(os.tmpdir(), 'cindertrack-each-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const files = Object.entries({ right: "test('a', () => {}); test('b', () => {});", wrong: "test('a', () => { throw new Error('no'); });", broken: "throw new Error('no');" }).map(([name, text]) => {
    const file = path.join(folder, `${name}.test.mjs`);
    writeFileSync(file, `import { test } from 'node:test';\n${text}\n`);
    return file;
  });
  const said: string[] = [];
  // A test in a test tells nobody but its parent, and that one is ours.
  const { NODE_TEST_CONTEXT: _, ...env } = process.env;
  Object.assign(count, { over: 0, of: 3 });
  const isRight = await run(['--test', '--test-reporter=./tests/each-file.mjs', '--test-reporter-destination=stdout', ...files], 3, env, (line: string) => void said.push(line));
  assert.equal(isRight, false);
  assert.deepEqual(said, ['[1/3]', '[2/3]', '[3/3]']);
});

test('Vitest says itself how many files there are, and one that does not begin has none that are over', async () => {
  const vitest = 'node_modules/vitest/vitest.mjs';
  const said: string[] = [];
  Object.assign(count, { over: 10, of: 19 });
  assert.equal(await run([vitest, 'run', 'parts/tests/asked-text'], 9, process.env, (line: string) => void said.push(line)), true);
  assert.deepEqual(said, ['[11/11]']);
  assert.equal(await run([vitest, 'run', '--no-such-option'], 9, process.env, (line: string) => void said.push(line)), false);
  assert.equal(said.length, 1);
});
