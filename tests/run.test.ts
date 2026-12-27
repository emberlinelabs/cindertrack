import assert from 'node:assert/strict';
import { once } from 'node:events';
import net, { type AddressInfo, type Server } from 'node:net';
import path from 'node:path';
import { test } from 'node:test';
import { byKind, myTurn, reaching } from './run.mjs';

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
