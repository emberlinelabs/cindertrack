import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocket, WebSocketServer, type RawData } from 'ws';
import { ClientFrameSchema, type ClientFrame, type ServerFrame } from '../protocol/wire.ts';
import type { Devices } from './auth/devices.ts';
import { stranger } from './auth/far.ts';
import { isOverheard, type Gate } from './auth/gate.ts';
import type { Looks } from './files/looks.ts';
import { createLine, type Listener } from './live/line.ts';
import type { Device, Ports } from './live/ports.ts';
import { Refusal } from './refusal.ts';
import { refusalFor } from './retry.ts';

/** A page that is open somewhere, for who asks whether a person is there. */
export interface Screen {
  deviceId: string;
  visible: boolean;
  chatId: string | null;
  /** The last time a hand was there. Each `visible: true` says so: a page sends it when it opens, comes back or shows another chat, and once a minute while it is used. */
  touchedAt: number;
}

interface Client extends Listener {
  socket: WebSocket;
  device: Device;
  screen: Screen;
  answers: boolean;
  /** `ct` has the chat before a person too, and no place for what a `show` names. */
  opens: boolean;
  /** Chats it wants to watch that are still getting their rows. */
  waits: Set<string>;
}

const helloWithin = 5_000;
const pingEvery = 30_000;
const mostWaiting = 4 * 1024 * 1024;
const longestFrame = 4 * 1024 * 1024;
const largeFrame = 8 * 1024;

/** The lines to the shells, which have a door of their own. */
export const shellsWay = /^\/shells(?:\/([a-z0-9]{12}))?$/;

/**
 * A line beside `/live` for what does not fit in there, such as the pictures of the browser. Only a device that is known as the line is opened
 * gets one (`auth/gate.ts`): there is no `hello` on it. It is closed with the device's sign-in, and when nobody answers at its other end.
 */
export type SideLine = (socket: WebSocket, query: URLSearchParams, device: Device) => void;

/** Takes what a page says of things on other machines (`machines/through.ts`). */
export interface Elsewhere {
  /** Whether it was, and is dealt with. */
  hear(page: Listener, frame: ClientFrame): boolean;
  leave(page: Listener): void;
}

/** Where lines come in: a server, or what passes on those that are meant for here. */
export interface LinesIn {
  on(event: 'upgrade', listener: (request: IncomingMessage, socket: Duplex, head: Buffer) => void): unknown;
}

export type Live = ReturnType<typeof createLive>;

export function createLive(parts: { http: LinesIn; gate: Gate; devices: Devices; ports: Ports; looks: Looks; beside?: Record<string, SideLine>; elsewhere?: Elsewhere }) {
  const { http, gate, devices, ports, looks, beside = {}, elsewhere } = parts;
  const line = createLine(ports);
  const clients = new Map<WebSocket, Client>();
  const others = new Map<WebSocket, { device: Device; answers: boolean }>();
  // Large frames go packed: the first lists of 1,200 chats are 70 KB, half a second of a phone's line. What an agent writes is small and never waits for it.
  const door = new WebSocketServer({ noServer: true, maxPayload: longestFrame, perMessageDeflate: { threshold: largeFrame, serverNoContextTakeover: true, clientNoContextTakeover: true } });

  http.on('upgrade', (request, socket, head) => {
    const way = request.url?.split('?')[0] ?? '';
    if (shellsWay.test(way)) return;
    try {
      const { isFar } = gate.letNear(request);
      const [where = '', query] = request.url?.split('?') ?? [];
      const other = Object.hasOwn(beside, where) ? beside[where] : undefined;
      const device = gate.deviceOf(request);
      // A page learns on this line that it is not signed in, so it is opened for that and no word is waited for.
      if (isFar && !device && where === '/live') return door.handleUpgrade(request, socket, head, (opened) => (opened.on('error', () => {}), bye(opened, 4401, 'signed-out', stranger().text)));
      if (isFar && !device) throw stranger();
      if (where !== '/live' && !other) throw new Refusal(404, 'not-found', 'The live line is at /live.');
      if (!other) return door.handleUpgrade(request, socket, head, (opened) => meet(opened, device, isFar || isOverheard(request)));
      if (!device) throw new Refusal(401, 'signed-out', 'This device is not signed in.');
      door.handleUpgrade(request, socket, head, (opened) => {
        const its = { device, answers: true };
        others.set(opened, its);
        opened.on('error', () => {});
        opened.on('pong', () => (its.answers = true));
        opened.on('close', () => others.delete(opened));
        other(opened, new URLSearchParams(query), device);
      });
    } catch (error) {
      if (!(error instanceof Refusal)) console.error('A live line could not be opened:', error);
      turnAway(socket, error instanceof Refusal ? error.status : 500);
    }
  });

  /** Hears `hello` and nothing else. A page is known as the line is opened; a program puts its token into `hello`, where one may come in. */
  function meet(socket: WebSocket, known: Device | null, isPageOnly: boolean): void {
    // An error is always followed by a close.
    socket.on('error', () => {});
    const tooLong = setTimeout(() => bye(socket, 4408, 'no-hello', 'This line was opened and nobody said hello.'), helloWithin);
    socket.once('close', () => clearTimeout(tooLong));
    socket.once('message', (data) => {
      clearTimeout(tooLong);
      const frame = read(data);
      if (frame?.type !== 'hello') return bye(socket, 4400, 'not-understood', 'The first word on this line has to be hello.');
      let device;
      try {
        // Asked again also when it was known: it may have been taken off since.
        device = frame.token && !isPageOnly ? devices.byToken(frame.token) : known && ports.devices.byTokenHash(known.tokenHash);
      } catch (error) {
        console.error('A device could not be looked up:', error);
        return bye(socket, 1011, 'failed', 'CinderTrack could not look this device up. Its own window says why.');
      }
      if (!device) return bye(socket, 4401, 'signed-out', 'This device is not signed in.');
      greet(socket, device, frame);
    });
  }

  function greet(socket: WebSocket, device: Device, { visible, known, opens = false }: Extract<ClientFrame, { type: 'hello' }>): void {
    const sizes: number[] = [];
    const client: Client = {
      socket,
      device,
      screen: { deviceId: device.id, visible, chatId: null, touchedAt: visible ? Date.now() : 0 },
      opens,
      answers: true,
      waits: new Set(),
      send(frame) {
        if (socket.readyState !== WebSocket.OPEN) return;
        // One large frame on a slow line is no falling behind; what gathers beside it is.
        if (socket.bufferedAmount > mostWaiting && socket.bufferedAmount - Math.max(...sizes) > mostWaiting) return bye(socket, 4408, 'too-slow', 'This device fell too far behind. It has to connect again.');
        const hasWaited = socket.bufferedAmount > 0;
        sizes.push(Buffer.byteLength(frame));
        socket.send(frame, () => {
          sizes.shift();
          // It went only because the other end took what stood before it: a ping behind a large frame is answered late.
          if (hasWaited) client.answers = true;
        });
      },
    };
    clients.set(socket, client);
    socket.on('pong', () => (client.answers = true));
    socket.on('close', () => {
      clients.delete(socket);
      line.leave(client);
      looks.leave(client);
      ports.surfaces?.leave(client);
      ports.shows?.leave(client);
      elsewhere?.leave(client);
    });
    socket.on('message', (data) => hear(client, data));
    line.join(client, known ?? null);
    // Last: what that brings about is told to this page too.
    if (visible) ports.isThere?.();
  }

  function hear(client: Client, data: RawData): void {
    // Words still come in while a line is being closed, also from a device that was taken off.
    if (client.socket.readyState !== WebSocket.OPEN) return;
    const frame = read(data);
    // A newer page may know words this core does not; only an act waits for an answer.
    if (!frame) return refuseAct(client, data);
    if (elsewhere?.hear(client, frame)) return;
    switch (frame.type) {
      case 'visible':
        client.screen = { ...client.screen, visible: frame.visible, chatId: frame.chatId, ...(frame.visible && { touchedAt: Date.now() }) };
        if (frame.visible) ports.isThere?.();
        if (client.opens) ports.shows?.look(client);
        return ports.surfaces?.look(client);
      case 'shown':
        return ports.shows?.heard(client, frame.id, frame.how);
      case 'watch':
        return watch(client, frame.chatId, frame.after);
      case 'unwatch':
        client.waits.delete(frame.chatId);
        return line.unwatch(client, frame.chatId);
      case 'older':
        return line.older(client, { of: frame.of, projectId: frame.projectId }, frame.after);
      case 'lines':
        return line.lines(client, frame.chats, frame.goals, frame.surfaces ?? []);
      case 'row':
        return line.row(client, frame.chatId, frame.itemId);
      case 'look':
        looks
          .look(client, frame, (paths) => client.send(write({ type: 'files-changed', projectId: frame.projectId, paths })))
          .catch((error) => console.error('What a page looks at could not be watched:', error));
        return;
      case 'watch-surface':
        return ports.surfaces?.watch(client, frame.surfaceId, frame.on);
      case 'do':
        return void act(client, frame);
    }
  }

  /** Only then, so that nobody is shown an empty chat that is not. */
  function watch(client: Client, chatId: string, after: Extract<ClientFrame, { type: 'watch' }>['after']): void {
    if (!ports.bring) return line.watch(client, chatId, after);
    client.waits.add(chatId);
    void ports.bring(chatId).then(() => {
      if (client.waits.delete(chatId) && clients.has(client.socket)) line.watch(client, chatId, after);
    });
  }

  async function act(client: Client, { id, action }: Extract<ClientFrame, { type: 'do' }>): Promise<void> {
    let error;
    try {
      // Lines stay open for days, and the device may have another name by now.
      const name = ports.devices.byTokenHash(client.device.tokenHash)?.name ?? client.device.name;
      await ports.act(action, { deviceId: client.device.id, name }, id);
    } catch (thrown) {
      error = inWords(thrown);
      if (error.code === 'failed' || error.code === 'disk-full') console.error(`"${action.type}" failed:`, thrown);
    }
    client.send(write({ type: 'did', id, error }));
  }

  devices.onGone((id) => {
    for (const [socket, { device }] of [...clients, ...others]) if (device.id === id) bye(socket, 4401, 'signed-out', 'This device was signed out.');
  });

  const deaf = ports.onNews?.((topics) => {
    const frame = write({ type: 'changed', topics });
    for (const client of clients.values()) client.send(frame);
  });

  // A phone that sleeps or loses its network does not say goodbye.
  const pulse = setInterval(() => {
    for (const [socket, client] of [...clients, ...others]) {
      if (!client.answers) {
        socket.terminate();
        continue;
      }
      client.answers = false;
      socket.ping();
      devices.here(client.device);
    }
  }, pingEvery);

  return {
    screens: (): Screen[] => [...clients.values()].filter(({ socket }) => socket.readyState === WebSocket.OPEN).map(({ screen }) => screen),
    close(): void {
      clearInterval(pulse);
      line.close();
      looks.close();
      deaf?.();
      for (const socket of door.clients) bye(socket, 1012, 'restarting', 'CinderTrack is stopping or starting anew.');
    },
  };
}

function read(data: RawData): ClientFrame | null {
  const frame = ClientFrameSchema.safeParse(parse(data));
  return frame.success ? frame.data : null;
}

function refuseAct(client: Client, data: RawData): void {
  const frame = parse(data);
  if (frame?.type !== 'do' || typeof frame.id !== 'string') return;
  client.send(write({ type: 'did', id: frame.id, error: { code: 'not-understood', text: 'This CinderTrack does not know how to do that. Load the page again.' } }));
}

function parse(data: RawData): Record<string, unknown> | null {
  try {
    return JSON.parse(data.toString());
  } catch {
    return null;
  }
}

function inWords(thrown: unknown): { code: string; text: string } {
  if (thrown instanceof Error && 'code' in thrown && 'text' in thrown) return { code: String(thrown.code), text: String(thrown.text) };
  const known = refusalFor(thrown);
  if (known) return { code: known.code, text: known.text };
  return { code: 'failed', text: 'CinderTrack could not do this. Its own window says why.' };
}

function bye(socket: WebSocket, closeCode: number, code: string, text: string): void {
  if (socket.readyState !== WebSocket.OPEN) return;
  socket.send(write({ type: 'bye', error: { code, text } }));
  socket.close(closeCode, code);
}

export function turnAway(socket: Duplex, status: number): void {
  socket.on('error', () => {});
  socket.end(`HTTP/1.1 ${status} ${status === 403 ? 'Forbidden' : 'Refused'}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
}

const write = (frame: ServerFrame) => JSON.stringify(frame);
