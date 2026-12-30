// A machine that is played: ssh to it, and everything behind that is a server that answers as a test likes.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { createServer, type RequestListener } from 'node:http';
import path from 'node:path';
import type { TestContext } from 'node:test';
import { WebSocketServer, type WebSocket } from 'ws';
import { createMachine, type Kept, type MachinePorts, type Self } from '../machine.ts';
import { NoShell, Trouble, type Master, type Ssh } from '../ssh.ts';

export const id = 'machinemachi';
export const token = 'a'.repeat(43);
export const self: Self = { id: 'ours', version: '2.1.0', protocol: 1 };
export const lists = (more: object = {}) => ({ type: 'lists', whole: true, projects: [], chats: [], goals: [], gone: [], ...more });
export const json = (value: unknown): RequestListener => (_, response) => void response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(value));

export interface Plays {
  http?: Record<string, RequestListener>;
  line?(socket: WebSocket, said: any): void;
  status?: string;
  start?(): void;
  /** In place of all it says to a script. */
  run?: Master['run'];
  /** Whether it can be reached now. */
  isAway?(): boolean;
  /** It is a Windows: its Linux systems, or why it names none. What a test changes in it counts from then on. */
  windows?: { all: string[]; said?: string; /** Those that do not begin. */ broken?: string[] };
  /** What it says when it lets nobody run anything. */
  refuses?: string;
  ports?: Partial<MachinePorts>;
  kept?: Partial<Kept>;
}

export async function strangeMachine(t: TestContext, plays: Plays = {}) {
  const folder = realpathSync(mkdtempSync('/tmp/ct-odd-'));
  const socketPath = path.join(folder, 's');
  const http = createServer((request, response) => {
    const answers = { '/api/self': json({ id: 'theirs', version: '2.0.0', protocol: 1 }), ...plays.http };
    const where = request.url!.split('?')[0]!;
    (answers[where as keyof typeof answers] ?? ((_, no) => void no.writeHead(404, { 'content-type': 'application/json' }).end('{}')))(request, response);
  }).listen(socketPath);
  await once(http, 'listening');
  const door = new WebSocketServer({ server: http });
  const heard: any[] = [];
  door.on('connection', (socket) => {
    socket.on('error', () => {});
    socket.on('message', (data) => {
      const said = JSON.parse(data.toString());
      heard.push(said);
      if (plays.line) return plays.line(socket, said);
      if (said.type === 'hello') socket.send(JSON.stringify(lists()));
    });
  });
  const forwarded: number[] = [];
  const opened: (string | null)[] = [];
  let end = (_: string) => {};
  const master = (): Master => ({
    run: plays.run ?? (async (script) => (script.includes('nohup') && plays.start?.(), `ct-runs yes\nct-node 26.0.0\nct-own ${plays.status ?? '{"running":true,"version":"2.0.0","address":"http://127.0.0.1:3010"}'}\n`)),
    start: () => assert.fail('Nothing was to be heard while it runs'),
    forward: async (port) => (forwarded.push(port), socketPath),
    tunnel: async (port) => (forwarded.push(port), { socketPath, async end() {} }),
    ended: new Promise((resolve) => (end = resolve)),
    end() {},
  });
  const ssh = {
    async open(_: unknown, __: unknown, distro: string | null = null) {
      if (plays.isAway?.()) throw new Trouble('away', 'No route to host');
      opened.push(distro);
      if (plays.refuses) throw new NoShell(plays.refuses);
      if (plays.windows && (distro === null || !plays.windows.all.includes(distro) || plays.windows.broken?.includes(distro))) throw new NoShell(distro === null ? 'exec is not recognized' : `${distro} did not begin`);
      return master();
    },
    async distros() {
      if (!plays.windows) throw new NoShell('wsl.exe: command not found');
      return { all: plays.windows.all, said: plays.windows.said ?? '' };
    },
  } as unknown as Ssh;
  const kept: Kept = { id, host: 'odd', name: 'odd', seenAt: null, token, device: null, core: null, puts: null, distro: null, way: 'app', ...plays.kept };
  const machine = createMachine(kept, {
    ssh, folder, self: () => self, name: 'here', pack: () => ({ version: '2.1.0', file: async () => assert.fail('It was packed') }), nodes: { version: 'v24.1.0', sums: {}, bytes: {} }, bringNode: async () => assert.fail('A Node was fetched'), keep() {}, told() {}, turned() {}, changed() {}, news() {}, sameAs: (core) => (core === self.id ? 'here' : null), ...plays.ports,
  });
  t.after(() => {
    machine.close();
    http.closeAllConnections();
    http.close();
    rmSync(folder, { recursive: true, force: true });
  });
  await machine.connect();
  return { machine, heard, forwarded, opened, folder, kept, /** The connection ends, as when the network goes. */ cut: () => end('Connection reset by peer') };
}
