import { WebSocket, WebSocketServer, type RawData } from 'ws';
import { z } from 'zod';
import { ShellAskSchema, type Listening, type ShellTell } from '../../protocol/shells.ts';
import type { Pipe } from '../../shells/socket.ts';
import type { Devices } from '../auth/devices.ts';
import { stranger } from '../auth/far.ts';
import { isOverheard, type Gate } from '../auth/gate.ts';
import type { Rooms } from '../files/rooms.ts';
import { check, type Route } from '../http.ts';
import type { Device, Ports } from '../live/ports.ts';
import { Refusal } from '../refusal.ts';
import { shellsWay, turnAway, type LinesIn } from '../ws.ts';
import { commandsIn, listenersIn } from './around.ts';
import type { Shells } from './shells.ts';
import { endable, ofProject, stopPort } from './stop.ts';

const joinWithin = 5_000;
const pingEvery = 30_000;
/** A paste comes in pieces. */
const longestFrame = 1024 * 1024;

const OpenSchema = z.object({
  projectId: z.string().nullable(),
  goalId: z.string().optional(),
  chatId: z.string().optional(),
  line: z.string().optional(),
  name: z.string().optional(),
});
const StopSchema = z.object({ port: z.number().int().min(1).max(65_535), pid: z.number().int().min(2) });
const NameSchema = z.object({ name: z.string() });

/** `home`: our own data. `agreed`: what the person agreed to for a project (`trust.ts`). `mayOpen` false: no shell is opened, but those that sign an agent in are shown as ever. */
export function shellRoutes(shells: Shells, rooms: Rooms, home: string, mayOpen = true, agreed: (projectId: string) => string[] = () => []): Route[] {
  const orNot = () => {
    if (!mayOpen) throw new Refusal(403, 'no-terminal', 'Whoever let you in here did so without a terminal.');
  };
  return [
    {
      method: 'GET',
      path: '/api/projects/:id/ports',
      for: 'device',
      async run({ params, query }) {
        const folder = await rooms.of(params.id!, query.get('chat'));
        const listening = await listenersIn(folder);
        const its = await ofProject(home, new Map(listening.map(({ pid }) => [pid, folder])));
        const all = listening.filter(({ pid }) => its.has(pid));
        const may = await endable(folder, home, all.map(({ pid }) => pid));
        return { body: all.map(({ pid, ...one }): Listening => (may.has(pid) ? { ...one, pid } : one)) };
      },
    },
    {
      method: 'POST',
      path: '/api/projects/:id/ports/stop',
      for: 'device',
      async run({ params, query, body }) {
        orNot();
        await stopPort(await rooms.of(params.id!, query.get('chat')), home, check(StopSchema, body));
        return {};
      },
    },
    { method: 'GET', path: '/api/projects/:id/commands', for: 'device', run: async ({ params, query }) => ({ body: await commandsIn(await rooms.of(params.id!, query.get('chat')), home, agreed(params.id!)) }) },
    { method: 'GET', path: '/api/shells', for: 'device', run: async () => ({ body: await shells.list() }) },
    { method: 'POST', path: '/api/shells', for: 'device', run: async ({ body }) => (orNot(), { body: await shells.open(check(OpenSchema, body)) }) },
    {
      method: 'POST',
      path: '/api/shells/:id',
      for: 'device',
      async run({ params, body }) {
        await shells.name(params.id!, check(NameSchema, body).name);
        return {};
      },
    },
    { method: 'POST', path: '/api/shells/:id/again', for: 'device', run: async ({ params }) => (orNot(), { body: await shells.again(params.id!) }) },
    {
      // Refused with `busy` and the program's name while something runs; `?force=1` ends it all the same.
      method: 'DELETE',
      path: '/api/shells/:id',
      for: 'device',
      async run({ params, query }) {
        await shells.close(params.id!, query.get('force') === '1');
        return {};
      },
    },
  ];
}

/** The lines at `/shells` (the list) and `/shells/<id>` (one window on one shell). */
export function createShellLines(parts: { http: LinesIn; gate: Gate; devices: Devices; ports: Ports; shells: Shells }) {
  const { http, gate, devices, ports, shells } = parts;
  const door = new WebSocketServer({ noServer: true, maxPayload: longestFrame });
  const open = new Map<WebSocket, { device: Device; answers: boolean }>();

  http.on('upgrade', (request, socket, head) => {
    const way = request.url?.split('?')[0]?.match(shellsWay);
    if (!way) return;
    try {
      const { isFar } = gate.letNear(request);
      const device = gate.deviceOf(request);
      if (isFar && !device) throw stranger();
      door.handleUpgrade(request, socket, head, (opened) => meet(opened, device, way[1], isFar || isOverheard(request)));
    } catch (error) {
      if (!(error instanceof Refusal)) console.error('A line to a shell could not be opened:', error);
      turnAway(socket, error instanceof Refusal ? error.status : 500);
    }
  });

  function meet(socket: WebSocket, known: Device | null, id: string | undefined, isPageOnly: boolean): void {
    // An error is always followed by a close.
    socket.on('error', () => {});
    const tooLong = setTimeout(() => bye(socket, 4401, 'signed-out', 'This line was opened and nobody joined.'), joinWithin);
    socket.once('close', () => clearTimeout(tooLong));
    socket.once('message', async (data, isBinary) => {
      clearTimeout(tooLong);
      const word = isBinary ? null : read(data);
      if (word?.type !== 'join') return bye(socket, 4400, 'not-understood', 'The first word on this line has to be join.');
      // What follows waits until there is somebody to hear it; some of it may be here already.
      const early: [RawData, boolean][] = [];
      const keep = (...said: [RawData, boolean]) => void early.push(said);
      socket.on('message', keep);
      socket.pause();
      try {
        // Asked again also when it was known: it may have been taken off since.
        const device = word.token && !isPageOnly ? devices.byToken(word.token) : known && ports.devices.byTokenHash(known.tokenHash);
        if (!device) return bye(socket, 4401, 'signed-out', 'This device is not signed in.');
        open.set(socket, { device, answers: true });
        socket.on('close', () => open.delete(socket));
        socket.on('pong', () => void (open.has(socket) && (open.get(socket)!.answers = true)));
        if (!id) {
          // It only hears.
          socket.off('message', keep);
          return await tellList(socket);
        }
        const pipe = await shells.window(id, word.after, word.led);
        socket.off('message', keep);
        carry(socket, pipe);
        for (const said of early) socket.emit('message', ...said);
      } catch (error) {
        if (!(error instanceof Refusal)) console.error('A shell could not be joined:', error);
        const { code, text } = error instanceof Refusal ? error : { code: 'failed', text: 'CinderTrack could not do this. Its own window says why.' };
        bye(socket, 1011, code, text);
      } finally {
        socket.resume();
      }
    });
  }

  /** What a window and its shell say to each other goes through as it is; only words are looked at. */
  function carry(socket: WebSocket, pipe: Pipe): void {
    pipe.take = (bytes) => void (socket.readyState === WebSocket.OPEN && socket.send(bytes));
    pipe.hear = (tell: ShellTell) => {
      if (tell.type === 'bye') return bye(socket, tell.error.code === 'too-slow' ? 4408 : 4404, tell.error.code, tell.error.text);
      if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(tell));
    };
    pipe.gone = () => bye(socket, 1012, 'restarting', 'The process that keeps the shells has stopped.');
    if (socket.readyState !== WebSocket.OPEN) return pipe.end();
    socket.on('close', () => pipe.end());
    socket.on('message', (data, isBinary) => {
      if (socket.readyState !== WebSocket.OPEN) return;
      if (isBinary) return pipe.give(data as Buffer);
      const word = read(data);
      // A newer page may know words this core does not.
      if (word && word.type !== 'join') pipe.tell(word);
    });
  }

  async function tellList(socket: WebSocket): Promise<void> {
    const tell = (list: Awaited<ReturnType<Shells['list']>>) => {
      if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: 'shells', shells: list } satisfies ShellTell));
    };
    const list = await shells.list();
    tell(list);
    const off = shells.onList(tell);
    socket.on('close', off);
    if (socket.readyState !== WebSocket.OPEN) off();
  }

  devices.onGone((id) => {
    for (const [socket, { device }] of open) if (device.id === id) bye(socket, 4401, 'signed-out', 'This device was signed out.');
  });

  // A phone that sleeps or loses its network does not say goodbye.
  const pulse = setInterval(() => {
    for (const [socket, one] of open) {
      if (!one.answers) {
        socket.terminate();
        continue;
      }
      one.answers = false;
      socket.ping();
      devices.here(one.device);
    }
  }, pingEvery);

  return {
    close(): void {
      clearInterval(pulse);
      for (const socket of door.clients) bye(socket, 1012, 'restarting', 'CinderTrack is stopping or starting anew.');
      shells.leave();
    },
  };
}

function read(data: RawData) {
  try {
    const word = ShellAskSchema.safeParse(JSON.parse(data.toString()));
    return word.success ? word.data : null;
  } catch {
    return null;
  }
}

function bye(socket: WebSocket, closeCode: number, code: string, text: string): void {
  if (socket.readyState !== WebSocket.OPEN) return;
  socket.send(JSON.stringify({ type: 'bye', error: { code, text } } satisfies ShellTell));
  socket.close(closeCode, code);
}
