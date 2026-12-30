// A door on a store of its own, and a client of the live line that behaves as the web app has to.
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, request, type IncomingHttpHeaders } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { WebSocket, type ClientOptions } from 'ws';
import { adapterOf } from '../../adapters/index.ts';
import type { AgentEvent } from '../../protocol/events.ts';
import type { Cursor, Item } from '../../protocol/items.ts';
import type { ChatLine, ClientFrame, ServerFrame } from '../../protocol/wire.ts';
import type { Run } from '../auth/reach.ts';
import { createDoor, type More } from '../door.ts';
import type { AskOnce } from '../chats/ask-once.ts';
import { groundsOfOwner } from '../files/grounds.ts';
import { folderOf, portsOf } from '../live/from-store.ts';
import type { Lists, Ports } from '../live/ports.ts';
import { keysIn } from '../push/keys.ts';
import type { Post } from '../push/send.ts';
import { createServices, type ServicesPorts } from '../services.ts';
import { settingsOn } from '../settings.ts';
import { ourSkills } from '../skills/shelf.ts';
import { createShells } from '../shells/shells.ts';
import { openStore, type Store } from '../store/open.ts';
import { trustOn } from '../trust.ts';

/** No test ever speaks to a real push service. */
const noPost: Post = async () => assert.fail('A ring was sent');

export interface Reply {
  status: number;
  headers: IncomingHttpHeaders;
  body: any;
}
export interface Ask {
  method?: string;
  headers?: Record<string, string>;
  body?: unknown;
  token?: string;
}

/** Taken before any test has a clock of its own: on a mocked one a wait would never end. */
const later = setTimeout;

/** Waits for a condition, never for a time. */
export async function until(holds: () => boolean, what = holds.toString()): Promise<void> {
  const giveUp = performance.now() + 20_000;
  while (!holds()) {
    if (performance.now() > giveUp) assert.fail(`This never came: ${what}`);
    await new Promise((resolve) => later(resolve, 5));
  }
}

export async function openHouse(options: { mostUpload?: number; askOnce?: AskOnce; act?: Ports['act']; run?: Run; networkNow?: Parameters<typeof createDoor>[0]['networkNow']; goalLines?: (ids?: string[]) => Lists['goals']; surfaces?: (store: Store) => Ports['surfaces']; ports?: (ports: Ports) => Ports; post?: Post; openIn?: (real: string, line: number, isShown: boolean, program?: string) => Promise<void>; addresses?: string[]; services?: Partial<ServicesPorts>; more?: (store: Store) => More; /** The built web app, where a test opens it. */ webFolder?: string } = {}) {
  const folder = mkdtempSync(path.join(tmpdir(), 'cindertrack-door-'));
  const webFolder = options.webFolder ?? path.join(folder, 'web');
  mkdirSync(path.join(folder, 'home'));
  if (!options.webFolder) {
    mkdirSync(path.join(webFolder, 'assets'), { recursive: true });
    writeFileSync(path.join(webFolder, 'index.html'), '<title>The page</title>');
    writeFileSync(path.join(webFolder, 'assets/app-1a2b.js'), 'export {}');
  }

  const store = openStore(path.join(folder, 'store.db'));
  store.projects.add({ id: 'p', name: 'Project', path: folder, missing: false });
  const http = createServer();
  http.listen(0, '127.0.0.1');
  await once(http, 'listening');
  const { port } = http.address() as AddressInfo;
  const services = createServices({ store, settings: settingsOn(store.settings), shelf: { ours: ourSkills, own: path.join(folder, 'home/skills/own') }, home: path.join(folder, 'home'), now: Date.now, environment: () => process.env, adapters: { ids: () => [], of: adapterOf }, ...options.services });
  const fromStore = portsOf(store, { act: options.act ?? (async () => {}), goalLines: options.goalLines ?? (() => []), onNews: services.onNews, surfaces: options.surfaces?.(store) });
  const ports = options.ports?.(fromStore) ?? fromStore;
  const trust = trustOn({ store, grounds: groundsOfOwner(path.join(folder, 'home')), environment: () => process.env, ownPlaces: () => [], news: services.news });
  const shells = createShells({ home: folder, folderOf: folderOf(store), insistLine: trust.insistLine, agentsMayRead: () => store.settings.get('all', 'agents-read-shells') === true });
  const more = options.more?.(store);
  const door = createDoor({ http, ports, webFolder, keys: keysIn(folder), shells, services, news: services.news, home: path.join(folder, 'home'), systemBin: async () => false, openIn: options.openIn, mostUpload: options.mostUpload, askOnce: options.askOnce, trust, addresses: options.addresses, run: options.run ?? (async () => null), networkNow: options.networkNow, post: options.post ?? noPost, more: { ...more, routes: [...(more?.routes ?? []), ...trust.routes] } });
  const address = `http://127.0.0.1:${port}`;

  /** Without `origin` it speaks as a program does. */
  function ask(where: string, { method = 'GET', headers = {}, body, token }: Ask = {}): Promise<Reply> {
    return new Promise((resolve, reject) => {
      const sent = request({ port, host: '127.0.0.1', path: where, method, headers: { ...headers, ...(token && { authorization: `Bearer ${token}` }) } });
      sent.on('error', reject);
      sent.on('response', (response) => {
        let text = '';
        // A letter may stand in two pieces.
        response.setEncoding('utf8');
        response.on('data', (piece) => (text += piece));
        response.on('error', reject);
        response.on('end', () => {
          const isJson = response.headers['content-type'] === 'application/json';
          resolve({ status: response.statusCode!, headers: response.headers, body: isJson ? JSON.parse(text) : text });
        });
      });
      sent.end(body === undefined ? undefined : JSON.stringify(body));
    });
  }

  const seqs = new Map<string, number>();
  return {
    folder,
    store,
    trust,
    shells,
    services,
    ports,
    http,
    door,
    port,
    address,
    ask,
    /** A device of its own, let in the way every device is. */
    async pair(name = 'A device'): Promise<{ id: string; token: string }> {
      const code = door.linkIn().split('#in=')[1];
      const { body } = await ask('/api/pair', { method: 'POST', body: { code, name } });
      return { id: body.device.id, token: body.token };
    },
    addChat(id: string, more: Partial<ChatLine> = {}): void {
      const { queue, draft, cursor, ...rest } = more;
      const chat = { id, projectId: 'p', title: `Chat ${id}`, adapter: 'scripted', folder, createdAt: 1 };
      store.chats.add({ ...chat, options: { model: null, effort: null, permission: 'ask', fast: false }, ...rest });
    },
    /** Events of its runner, numbered as they come. */
    tell(chatId: string, ...events: AgentEvent[]): void {
      const numbered = events.map((event) => {
        const seq = (seqs.get(chatId) ?? 0) + 1;
        seqs.set(chatId, seq);
        return { seq, at: Date.now(), event };
      });
      store.foldEvents(chatId, store.chats.get(chatId)!.epoch, numbered);
    },
    /** Signs a browser in. `cookie` is what it sends to every port of this computer, `proof` what only the page has. */
    async page(headers: Record<string, string> = {}) {
      const answer = await ask('/api/pair', { method: 'POST', headers: { origin: address, ...headers }, body: { code: door.linkIn() } });
      assert.equal(answer.status, 200);
      const cookie = answer.headers['set-cookie']![0]!.split(';')[0]!;
      return { cookie, key: answer.body.key as string, id: answer.body.device.id as string, answer };
    },
    /** What the page has to say to this core. */
    async proof(key: string): Promise<string> {
      return createHmac('sha256', key).update(`door ${(await ask('/api/door', { method: 'POST' })).body.door}`).digest('hex');
    },
    live: (options?: ClientOptions) => new WebSocket(`ws://127.0.0.1:${port}/live`, options),
    connect: (token: string, chatId: string, after: Cursor | null = null) => new Reader(port, token, chatId, after),
    close(): void {
      door.close();
      http.closeAllConnections();
      void services.close();
      store.close();
      // What keeps the shells may still write there while it ends.
      rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
    },
  };
}
export type House = Awaited<ReturnType<typeof openHouse>>;

export const says = (itemId: string, add: string): AgentEvent => ({ type: 'words', itemId, who: 'agent', add });

/** Watches one chat and keeps its rows, as a page does. */
export class Reader {
  rows = new Map<string, Item>();
  chats = new Map<string, ChatLine>();
  cursor: Cursor | null;
  frames: ServerFrame[] = [];
  frameTimes: number[] = [];
  closed: { code: number } | null = null;
  asked = 0;
  socket: WebSocket;
  chatId: string;

  constructor(port: number, token: string, chatId: string, after: Cursor | null, options: ClientOptions = {}) {
    this.cursor = after;
    this.chatId = chatId;
    this.socket = new WebSocket(`ws://127.0.0.1:${port}/live`, options);
    this.socket.on('open', () => {
      this.send({ type: 'hello', token, visible: true });
      this.send({ type: 'watch', chatId, after });
    });
    this.socket.on('message', (data) => this.hear(JSON.parse(data.toString())));
    this.socket.on('error', () => {});
    this.socket.on('close', (code) => (this.closed = { code }));
  }

  send(frame: ClientFrame): void {
    this.socket.send(JSON.stringify(frame));
  }

  hear(frame: ServerFrame): void {
    this.frames.push(frame);
    this.frameTimes.push(performance.now());
    if (frame.type === 'lists') for (const line of frame.chats) this.chats.set(line.id, line);
    if (frame.type === 'rows') {
      if (frame.reset) this.rows.clear();
      for (const item of frame.items) this.rows.set(item.itemId, item);
      this.cursor = frame.cursor;
    }
    if (frame.type === 'grow') {
      const row = this.rows.get(frame.itemId);
      if (row && 'text' in row.body && row.body.text.length === frame.at) {
        this.rows.set(frame.itemId, { ...row, body: { ...row.body, text: row.body.text + frame.add } } as Item);
      } else {
        this.asked++;
        this.send({ type: 'row', chatId: this.chatId, itemId: frame.itemId });
      }
      this.cursor = frame.cursor;
    }
  }

  of<Type extends ServerFrame['type']>(type: Type): Extract<ServerFrame, { type: Type }>[] {
    return this.frames.filter((frame): frame is Extract<ServerFrame, { type: Type }> => frame.type === type);
  }

  /** What a person sees, in order. `lastSeq` of a row that only grew is not sent, and nobody needs it. */
  seen(): unknown[] {
    return [...this.rows.values()].sort((a, b) => a.firstSeq - b.firstSeq).map(({ lastSeq, ...row }) => row);
  }
}
