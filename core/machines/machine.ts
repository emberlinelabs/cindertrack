import { appendFileSync, readFileSync, rmSync } from 'node:fs';
import { Agent, type IncomingMessage } from 'node:http';
import { connect as dial } from 'node:net';
import path from 'node:path';
import type { Readable } from 'node:stream';
import { WebSocket } from 'ws';
import { z } from 'zod';
import type { Machine, MachineState } from '../../protocol/machines.ts';
import type { Topic } from '../../protocol/wire.ts';
import type { Which } from '../live/ports.ts';
import { writePrivate } from '../private-file.ts';
import { Refusal } from '../refusal.ts';
import { askOver, type Way } from './ask.ts';
import { createFarLists, nothing, readFrame } from './far-lists.ts';
import { targetOf } from './hosts.ts';
import { Trouble, type HostKey, type Master, type Ssh } from './ssh.ts';
import { codeFrom, lookThere, putThere, startThere, stopThere, type Pack, type There } from './there.ts';

/** What is known of a machine for good. The token is that of a device over there, as every browser has one. */
export const KeptSchema = z.object({
  id: z.string(), host: z.string(), name: z.string(),
  seenAt: z.number().nullable(),
  token: z.string().nullable(),
  device: z.string().nullable(),
  /** Which core it is: the same one can have two names. */
  core: z.string().nullable(),
});
export type Kept = z.infer<typeof KeptSchema>;

/** `GET /api/self`: what one core has to know of another. */
export const SelfSchema = z.object({ id: z.string().max(100), version: z.string().max(100), protocol: z.number() });
export type Self = z.infer<typeof SelfSchema>;
const PairedSchema = z.object({ token: z.string().regex(/^[\w-]{20,200}$/), device: z.object({ id: z.string().regex(/^[\w-]{1,64}$/) }) });

export interface MachinePorts {
  ssh: Ssh;
  /** For what is kept of it: what it said last, and its key. */
  folder: string;
  self(): Self;
  /** How this computer is called over there. */
  name: string;
  /** Null: there is nothing to send. */
  pack(): Pack | null;
  /** `kept` is another one now. */
  keep(): void;
  /** Its line (`Machine`) is another one now. */
  told(): void;
  /** It can be reached now, or cannot any more. */
  turned(): void;
  changed(which: Which): void;
  news(topics: Topic[]): void;
  /** The name of what is this same core, null when nothing is. */
  sameAs(core: string): string | null;
}

const waits = [1, 2, 5, 10, 30, 60, 120, 300].map((seconds) => seconds * 1000);
/** Gone by itself, so it may come back by itself. All others wait for the person. */
const comesBack = new Set<MachineState>(['away', 'stopped', 'failed']);
const linesWithin = 30_000;
const mostAnswer = 8 * 1024 * 1024;
export const mostFrame = 16 * 1024 * 1024;
const quietFor = 45_000;
const saveEvery = 30_000;

export type FarMachine = ReturnType<typeof createMachine>;

/** One other machine: a whole CinderTrack of its own, which this one only reaches. When the line breaks nothing over there takes notice. */
export function createMachine(kept: Kept, ports: MachinePorts) {
  const { ssh, folder } = ports;
  const known = path.join(folder, `${kept.id}.known`);
  const said = path.join(folder, `${kept.id}.json`);
  const lists = createFarLists(kept.id);
  try {
    lists.bringBack(JSON.parse(readFileSync(said, 'utf8')));
  } catch {
    // It was never reached, or the file is gone: it says everything anew.
  }

  let state: MachineState = 'connecting';
  let words = '';
  let there: Pick<There, 'node' | 'program' | 'version'> | null = null;
  let key: HostKey | null = null;
  let master: Master | null = null;
  let way: (Way & { port: number }) | null = null;
  let line: WebSocket | null = null;
  let isBusy = false;
  let isClosed = false;
  /** Whether its CinderTrack may be started from here. Not when it was ended over there while we looked on. */
  let mayStart = true;
  let tries = 0;
  let triedAt = 0;
  let heardAt = 0;
  let savedAt = 0;
  let isStale = false;
  let timer: NodeJS.Timeout | undefined;
  const listeners = new Set<() => void>();

  function become(next: MachineState, why = ''): void {
    if (state === 'on' && next !== 'on') {
      kept.seenAt = Date.now();
      ports.keep();
      save();
    }
    const isNews = next !== state || why !== words;
    const hasTurned = (next === 'on') !== (state === 'on');
    [state, words] = [next, why];
    if (!isNews) return;
    ports.told();
    if (hasTurned) ports.turned();
    for (const listener of [...listeners]) listener();
  }

  function save(): void {
    [savedAt, isStale] = [Date.now(), false];
    try {
      writePrivate(said, lists.lists());
    } catch (error) {
      console.error(`What ${kept.name} said last could not be written down:`, error);
    }
  }

  function letGo(): void {
    way?.agent.destroy();
    line?.terminate();
    master?.end();
    master = way = line = null;
  }

  /** The end of what stood, or of a try. */
  function fall(error: unknown): void {
    letGo();
    if (isClosed) return;
    const trouble = error instanceof Trouble ? error : new Trouble(error instanceof Refusal && error.code === 'machine-away' ? 'away' : 'failed', (error as Error).message);
    if (trouble !== error && !(error instanceof Refusal)) console.error(`${kept.name} could not be reached:`, error);
    become(trouble.state, trouble.message);
    clearTimeout(timer);
    if (!comesBack.has(state)) return;
    // Nonsense does not become sense within seconds.
    const wait = waits[Math.min(tries++ + (state === 'failed' ? 5 : 0), waits.length - 1)]!;
    timer = setTimeout(() => void connect(), wait);
    timer.unref();
  }

  /** One thing at a time; what comes meanwhile is told so. */
  async function busy(work: () => Promise<void>): Promise<void> {
    if (isBusy || isClosed) return;
    isBusy = true;
    triedAt = Date.now();
    clearTimeout(timer);
    try {
      await work();
    } catch (error) {
      fall(error);
    } finally {
      isBusy = false;
    }
  }

  async function open(): Promise<Master> {
    letGo();
    const target = targetOf(kept.host);
    if (!target) throw new Trouble('failed', 'This names no machine.');
    try {
      const mine = await ssh.open(target, known);
      if (isClosed) mine.end();
      void mine.ended.then((why) => {
        if (mine !== master) return;
        mayStart = true;
        fall(new Trouble('away', why));
      });
      return (master = mine);
    } catch (error) {
      if (!(error instanceof Trouble) || error.state !== 'unknown-key') throw error;
      key = await ssh.keyOf(target).catch(() => {
        // Then it is the one of a machine on the way there, which only the person's own ssh can ask about.
        throw new Trouble('failed', error.message);
      });
      throw error;
    }
  }

  const connect = () =>
    busy(async () => {
      if (state !== 'away' && state !== 'stopped') become('connecting');
      const mine = await open();
      let found = await lookThere(mine);
      there = found;
      if (!found.node || Number.parseInt(found.node, 10) < 24) throw new Trouble('no-node', found.node ?? '');
      if (!found.program) throw new Trouble('no-app', '');
      if (found.port === null) {
        if (!mayStart) throw new Trouble('stopped', '');
        await startThere(mine, found.program);
        there = found = await lookThere(mine);
      }
      if (found.port === null || !found.program) throw new Trouble('failed', 'CinderTrack there does not say where it is.');
      way = { socketPath: await mine.forward(found.port), port: found.port, agent: new Agent({ keepAlive: true, maxSockets: 64 }) };
      if (kept.token === null) {
        const { token, device } = await askSelf(PairedSchema, 'POST', '/api/pair', { code: await codeFrom(mine, found.program), name: ports.name });
        Object.assign(kept, { token, device: device.id });
        ports.keep();
      }
      const self = await askSelf(SelfSchema, 'GET', '/api/self').catch((error) => {
        // A CinderTrack from before there were machines does not know who it is.
        if (error instanceof Refusal && error.status === 404) return null;
        throw error;
      });
      if (self) there = { ...found, version: self.version };
      if (self?.protocol !== ports.self().protocol) throw new Trouble('other-protocol', '');
      const same = ports.sameAs(self.id);
      if (same !== null) throw new Trouble('twice', same);
      if (kept.core !== self.id) {
        kept.core = self.id;
        ports.keep();
      }
      await openLine();
      tries = 0;
      kept.seenAt = Date.now();
      become('on');
    });

  /** Something it has to answer, or it is of no use. */
  async function askSelf<T extends z.ZodType>(shape: T, method: string, where: string, body?: unknown): Promise<z.infer<T>> {
    const sent = body === undefined ? undefined : Buffer.from(JSON.stringify(body));
    const answer = await send(method, where, { headers: { ...(sent && { 'content-type': 'application/json', 'content-length': sent.length }) }, body: sent });
    const said = await jsonOf(answer);
    if (answer.statusCode === 401) throw new Trouble('signed-out', '');
    if (answer.statusCode !== 200) throw new Refusal(answer.statusCode!, 'refused', `It answered ${answer.statusCode} to ${where}.`);
    const read = shape.safeParse(said);
    if (!read.success) throw new Trouble('failed', `Its answer to ${where} is none this CinderTrack understands.`);
    return read.data;
  }

  function send(method: string, where: string, { headers = {}, body, signal }: { headers?: Record<string, string | number>; body?: Readable | Buffer; signal?: AbortSignal } = {}): Promise<IncomingMessage> {
    if (!way) throw new Refusal(502, 'machine-away', `${kept.name} is out of reach.`);
    const all = { ...headers, host: `127.0.0.1:${way.port}`, ...(kept.token !== null && { authorization: `Bearer ${kept.token}` }) };
    return askOver(way, { method, path: where, headers: all, body, signal, timeout: 120_000 }, () => new Refusal(502, 'machine-away', `${kept.name} did not answer.`));
  }

  const lineTo = (where: string, most: number): WebSocket => {
    if (!way) throw new Refusal(502, 'machine-away', `${kept.name} is out of reach.`);
    const { socketPath, port } = way;
    return new WebSocket(`ws://127.0.0.1:${port}${where}`, { createConnection: () => dial(socketPath), maxPayload: most, handshakeTimeout: 20_000, perMessageDeflate: false });
  };

  /** The line that tells of its lists. Comes back once it has told what they begin with; the older parts are asked for one after the other. */
  function openLine(): Promise<void> {
    return new Promise((resolve, reject) => {
      const mine = (line = lineTo('/live', mostFrame));
      const late = setTimeout(() => mine.terminate(), linesWithin);
      let why = new Trouble('away', 'Its line has ended.');
      let isThere = false;
      let older = nothing();
      const end = (trouble: Trouble) => {
        why = trouble;
        mine.terminate();
      };
      mine.on('open', () => mine.send(JSON.stringify({ type: 'hello', token: kept.token, visible: false, known: lists.known() })));
      mine.on('ping', () => (heardAt = Date.now()));
      mine.on('message', (data) => {
        heardAt = Date.now();
        const frame = readFrame(data.toString());
        if (frame === 'unknown') return;
        if (!frame) return end(new Trouble('failed', 'It speaks in a way this CinderTrack does not understand.'));
        // It has its own reason to go: our tunnel still stands.
        if (frame.type === 'bye') why = frame.error.code === 'signed-out' ? new Trouble('signed-out', '') : new Trouble('stopped', '');
        if (frame.type === 'changed') ports.news(frame.topics.filter((topic) => topic !== 'machines' && topic !== 'people'));
        if (frame.type !== 'lists') return;
        const changed = lists.take(frame);
        if (!changed) return end(new Trouble('failed', 'It has more chats than this CinderTrack can show.'));
        const next = frame.whole || frame.older ? lists.wants() : null;
        if (next) mine.send(JSON.stringify(next));
        // Older ones are no news: they are told of together, once all are here.
        const isMore = frame.older && next;
        const news = frame.older ? joinedIds(older, changed) : changed;
        if (frame.older) older = isMore ? news : nothing();
        if (Object.values(changed).some((ids) => ids.length > 0)) isStale = true;
        if (!isMore && Object.values(news).some((ids) => ids.length > 0)) ports.changed(news);
        if (isThere) return;
        isThere = true;
        clearTimeout(late);
        resolve();
      });
      mine.on('error', (error: Error & { code?: string }) => {
        if (error.code === 'WS_ERR_UNSUPPORTED_MESSAGE_LENGTH') why = new Trouble('failed', 'It said more at once than this CinderTrack takes.');
      });
      mine.on('close', () => {
        clearTimeout(late);
        if (!isThere) return reject(why);
        if (mine !== line) return;
        // Without a goodbye nobody ended it: the power went, or it crashed.
        mayStart = why.state !== 'stopped';
        fall(why);
      });
    });
  }

  async function jsonOf(answer: IncomingMessage): Promise<unknown> {
    const pieces: Buffer[] = [];
    let bytes = 0;
    const broken = (why: string) => new Refusal(502, 'machine-nonsense', `${kept.name} ${why}`);
    try {
      for await (const piece of answer) {
        bytes += piece.length;
        if (bytes > mostAnswer) throw broken('said more at once than this CinderTrack takes.');
        pieces.push(piece);
      }
      return JSON.parse(Buffer.concat(pieces).toString('utf8'));
    } catch (error) {
      if (error instanceof Refusal) throw error;
      throw error instanceof SyntaxError ? broken('gave an answer this CinderTrack does not understand.') : new Refusal(502, 'machine-away', `${kept.name} broke off in the middle.`);
    }
  }

  const offers = (): string | null => {
    const pack = ports.pack();
    if (!pack || !['no-app', 'other-protocol', 'on', 'stopped', 'failed'].includes(state)) return null;
    return there?.version == null ? (state === 'no-app' ? pack.version : null) : isNewer(pack.version, there.version) ? pack.version : null;
  };

  return {
    id: kept.id,
    kept,
    lists,
    isOn: () => state === 'on',
    line: (): Machine => ({
      id: kept.id, name: kept.name, host: kept.host, state, seenAt: kept.seenAt, words, offers: offers(),
      fingerprint: state === 'unknown-key' ? (key?.fingerprint ?? null) : null,
      there: there && { version: there.version, node: there.node },
    }),
    /** Called when its state is another one. Gives back what takes the listener off again. */
    onState(listener: () => void): () => void {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    connect,
    /** The person asks for it: what was ended may be started, and who was taken off may come in anew. */
    again(): void {
      if (state === 'on' || isBusy) return;
      if (state === 'signed-out') Object.assign(kept, { token: null, device: null });
      mayStart = true;
      tries = 0;
      become('connecting');
      void connect();
    },
    /** Somebody looks, or the computer woke: no reason to wait any longer. */
    nudge(): void {
      if (isBusy || !comesBack.has(state) || Date.now() - triedAt < 5_000) return;
      tries = 0;
      void connect();
    },
    /** Every few seconds, for all machines on one clock. `woke`: this computer slept meanwhile, and nobody told the line. */
    tick(woke: boolean): void {
      if (isStale && Date.now() - savedAt > saveEvery) save();
      const mine = line;
      if (state !== 'on' || !mine || (!woke && Date.now() - heardAt < quietFor)) return;
      const silent = setTimeout(() => mine === line && fall(new Trouble('away', 'It does not answer any more.')), 5_000);
      mine.once('pong', () => (clearTimeout(silent), (heardAt = Date.now())));
      mine.once('close', () => clearTimeout(silent));
      mine.ping();
    },
    trust(fingerprint: string): void {
      if (state !== 'unknown-key' || key?.fingerprint !== fingerprint) throw new Refusal(409, 'another-key', 'This is not the key the machine shows now. Look at it once more.');
      appendFileSync(known, `${key.line}\n`, { mode: 0o600 });
      key = null;
      this.again();
    },
    /** Sends our version there and starts it. Agents at work over there go on: they are no children of what is ended. */
    put(): void {
      const pack = ports.pack();
      if (!pack || offers() === null) throw new Refusal(409, 'nothing-to-put', 'There is no newer CinderTrack to send there.');
      if (isBusy) throw new Refusal(409, 'busy', 'Something is being done there already.');
      become('putting');
      void busy(async () => {
        const mine = await open();
        const found = await lookThere(mine);
        await putThere(mine, pack);
        if (found.port !== null && found.program) await stopThere(mine, found.program);
        mayStart = true;
      }).then(() => (state === 'putting' ? connect() : undefined));
    },
    rename(name: string): void {
      kept.name = name;
      ports.keep();
      ports.told();
    },
    send,
    jsonOf,
    lineTo,
    close(): void {
      if (isClosed) return;
      if (state === 'on') {
        kept.seenAt = Date.now();
        ports.keep();
        save();
      }
      isClosed = true;
      clearTimeout(timer);
      letGo();
    },
    /** Takes the link off, on both sides where that can be done now. No chat, file or agent over there is touched. */
    async takeOff(): Promise<void> {
      if (way && kept.device) await send('DELETE', `/api/devices/${kept.device}`, { signal: AbortSignal.timeout(3_000) }).then((answer) => answer.resume(), () => {});
      isClosed = true;
      clearTimeout(timer);
      letGo();
      for (const file of [known, said]) rmSync(file, { force: true });
      for (const listener of [...listeners]) listener();
    },
  };
}

/** `2.0.0-dev` comes before `2.0.0`. */
export function isNewer(one: string, other: string): boolean {
  const parts = (version: string) => {
    const [numbers = '', beta] = version.split(/-(.*)/s);
    return { numbers: numbers.split('.').map(Number), beta: beta ?? null };
  };
  const [a, b] = [parts(one), parts(other)];
  for (let at = 0; at < 3; at++) {
    const difference = (a.numbers[at] || 0) - (b.numbers[at] || 0);
    if (difference !== 0) return difference > 0;
  }
  if (a.beta === null || b.beta === null) return a.beta === null && b.beta !== null;
  return a.beta.localeCompare(b.beta, 'en', { numeric: true }) > 0;
}

const joinedIds = (a: Which, b: Which): Which => ({ projects: [...a.projects, ...b.projects], chats: [...a.chats, ...b.chats], goals: [...a.goals, ...b.goals], surfaces: [...a.surfaces, ...b.surfaces] });
