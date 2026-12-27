import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { TestContext } from 'node:test';
import { WebSocketServer } from 'ws';

import type { Attachment } from '../../../protocol/events.ts';
import { openStore } from '../../store/open.ts';
import { createBrowser, type Ports } from '../browser.ts';

type Page = string | ((request: IncomingMessage, response: ServerResponse) => void);

/** Small pages on the loopback. What was asked for is written down. */
export async function pages(t: TestContext, all: Record<string, Page>) {
  const asked: string[] = [];
  const http = createServer((request, response) => {
    asked.push(request.url!);
    const page = all[request.url!.split('?')[0]!];
    if (page === undefined) return void response.writeHead(404).end();
    if (typeof page === 'function') return page(request, response);
    const type = request.url!.endsWith('.js') ? 'text/javascript' : 'text/html; charset=utf-8';
    response.writeHead(200, { 'content-type': type }).end(page);
  });
  const lines = new WebSocketServer({ server: http });
  lines.on('connection', (socket, request) => {
    asked.push(`line ${request.url}`);
    socket.send('hello');
  });
  await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    http.close();
    http.closeAllConnections();
  });
  const { port } = http.address() as AddressInfo;
  return { port, at: `http://127.0.0.1:${port}`, asked };
}

/** A browser over a store of its own, with two chats of project `p` and one of `other`. Its Chrome ends with the test. */
export function browserWorld(t: TestContext, options: Partial<Ports> & { open?: number[] } = {}) {
  const folder = mkdtempSync(path.join(tmpdir(), 'browser-'));
  const home = path.join(folder, 'home');
  const work = path.join(folder, 'work');
  mkdirSync(home);
  mkdirSync(work);
  const store = openStore(path.join(home, 'store.db'));
  store.projects.add({ id: 'p', name: 'p', path: work, missing: false });
  store.projects.add({ id: 'other', name: 'other', path: path.join(folder, 'other'), missing: false });
  const chat = (id: string, projectId: string) =>
    store.chats.add({ id, projectId, title: id, adapter: 'claude', folder: work, createdAt: 0, options: { model: null, effort: null, permission: 'free', fast: false } });
  chat('a', 'p');
  chat('b', 'p');
  chat('c', 'other');
  const kept: Attachment[] = [];
  const browser = createBrowser({
    store,
    home,
    corePorts: () => [],
    projectPorts: async () => options.open ?? [],
    async keep(chatId, { name, mime, data }) {
      const file = path.join(folder, `${kept.length}-${chatId}-${name}`);
      writeFileSync(file, data);
      kept.push({ name, mime, path: file, bytes: data.length });
      return kept.at(-1)!;
    },
    ...options,
  });
  const said: string[] = [];
  for (const id of ['a', 'b', 'c']) browser.on(id, (told) => told.type === 'said' && said.push(told.text));
  t.after(async () => {
    await browser.end();
    store.close();
    rmSync(folder, { recursive: true, force: true });
  });
  return { browser, store, folder, home, work, said, kept };
}
