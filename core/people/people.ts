import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import type { IncomingMessage, OutgoingHttpHeaders, ServerResponse } from 'node:http';
import { connect as dial } from 'node:net';
import path from 'node:path';
import { pipeline, type Duplex } from 'node:stream';
import { renderSVG } from 'uqr';
import { z } from 'zod';
import { faultsIn } from '../../protocol/fault.ts';
import { newId } from '../../protocol/ids.ts';
import { InviteWishSchema, PersonWishSchema, type Invite, type People, type Person } from '../../protocol/people.ts';
import type { ProjectLine, Topic } from '../../protocol/wire.ts';
import { bearerOf, cookieOf, notOverheard } from '../auth/gate.ts';
import { createPairing, nameOf } from '../auth/pairing.ts';
import { check, type Answered, type Asked, type Route } from '../http.ts';
import { systemClock } from '../chats/clock.ts';
import { askOver } from '../machines/ask.ts';
import { plain } from '../plain.ts';
import { writePrivate } from '../private-file.ts';
import { Refusal } from '../refusal.ts';
import { retryOn } from '../retry.ts';
import { sizeOf } from '../space.ts';
import { turnAway } from '../ws.ts';
import { createPerson, KeptSchema, type Kept, type PersonCore, type PersonPorts } from './person.ts';

/** A person's id is short, because the path of a socket may have 103 bytes. */
const idForm = '[a-z0-9]{8}';
/** What a token of theirs begins with, and a key of theirs for programs. */
const markForm = new RegExp(`^(?:ct_)?(${idForm})\\.`);
/** What comes without a device: the tools of agents in terminals, and calls that begin a schedule. Each proves itself over there. */
const wayForm = new RegExp(`^/to/(${idForm})(/mcp|/api/rounds/[^/]+/call)$`);
export const markOf = (id: string) => `${id}.`;
export const wayOf = (id: string) => `/to/${id}`;

const onlyHere = new Set(['connection', 'keep-alive', 'transfer-encoding', 'upgrade', 'expect', 'proxy-connection']);
const passed = (headers: IncomingMessage['headers']): OutgoingHttpHeaders => Object.fromEntries(Object.entries(headers).filter(([name]) => !onlyHere.has(name)));

export interface PeoplePorts extends Pick<PersonPorts, 'environment' | 'restMs' | 'of' | 'port' | 'addresses'> {
  home: string;
  news(...topics: Topic[]): void;
  /** Of the owner, those that are shown. */
  projects(): ProjectLine[];
  system?: NodeJS.Platform;
}
export type AllPeople = ReturnType<typeof createPeople>;
/** What the door does with them. */
export type PassPeople = Pick<AllPeople, 'answer' | 'line' | 'pair' | 'phoneIs' | 'routes'>;

/**
 * The people the owner has invited, each with a whole CinderTrack of their own that runs as a child of this one. What comes from their devices goes
 * there as it is and is looked at there; here nobody knows more of them than how many devices they have and whether something works.
 */
export function createPeople({ home, news, projects, system = process.platform, ...ports }: PeoplePorts) {
  const folder = path.join(home, 'people');
  const file = path.join(folder, 'list.json');
  // Elsewhere the store for passwords belongs to the whole account, and sockets are no files with rights.
  const can = system === 'darwin' || system === 'linux';
  const all = new Map<string, PersonCore>();
  const codes = new Map<string, { id: string; until: number }>();
  const invites = createPairing<{ name: string; terminal: boolean; asks: boolean } | string>({ minutes: 15 });
  let phone: string | null = null;

  const keep = () => writePrivate(file, [...all.values()].map(({ kept }) => kept));
  let isClosed = false;
  const retry = retryOn({ clock: systemClock, isOver: () => isClosed });
  let trying: Promise<unknown> | null = null;
  /** Gives back why it could not be written down now. It never throws: a guest's core brings most of this about, and with nobody to catch it the owner's would end. */
  function keepOrTry(): Error | null {
    try {
      keep();
      return null;
    } catch (error) {
      trying ??= retry('What is known of the people here could not be written down.', keep).finally(() => (trying = null));
      return error as Error;
    } finally {
      news('people');
    }
  }
  const personIn = (id: string) => path.join(folder, id);
  const personPorts: PersonPorts = {
    ...ports,
    phone: () => phone,
    changed: () => void keepOrTry(),
    code(id, name, until) {
      for (const [one, its] of codes) if (its.until <= Date.now()) codes.delete(one);
      codes.set(name, { id, until });
    },
  };
  const add = (kept: Kept) => {
    const person = createPerson(kept, personIn(kept.id), personPorts);
    all.set(kept.id, person);
    return person;
  };
  if (existsSync(file)) for (const kept of read(file)) add(kept).begin();

  const theOne = (id: string): PersonCore => all.get(id) ?? (() => { throw new Refusal(404, 'not-found', 'There is no such person.'); })();
  const here = (id: string | undefined): PersonCore | null => {
    const person = id === undefined ? undefined : all.get(id);
    return person && person.kept.offAt === null ? person : null;
  };

  /** Whose this is, and what it is called there. Null: the owner's, or a stranger's. */
  function whose(request: IncomingMessage, cookie: string): { person: PersonCore; url: string } | null {
    const url = request.url ?? '/';
    const [where = ''] = url.split('?');
    // A code says itself where it leads: whoever has one may have been here as somebody else before.
    if (where === '/api/pair') return null;
    const [, byWay, rest] = wayForm.exec(where) ?? [];
    if (byWay) {
      const person = here(byWay);
      return person && { person, url: rest! };
    }
    const person = here(markForm.exec(bearerOf(request) ?? cookieOf(request, cookie) ?? '')?.[1]);
    return person && { person, url };
  }

  async function pass(person: PersonCore, url: string, request: IncomingMessage, response: ServerResponse): Promise<void> {
    const letGo = person.hold(response);
    const gone = new AbortController();
    response.on('close', () => (letGo(), gone.abort()));
    try {
      const answer = await askOver(await person.up(), { method: request.method!, path: url, headers: passed(request.headers), body: request, signal: gone.signal }, () => away(person));
      response.writeHead(answer.statusCode!, passed(answer.headers));
      pipeline(answer, response, () => {});
    } catch (error) {
      if (response.destroyed || response.headersSent) return void response.destroy();
      const { status, code, text } = error instanceof Refusal ? error : away(person);
      response.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify({ error: { code, text } }));
    }
  }

  async function passLine(person: PersonCore, url: string, request: IncomingMessage, socket: Duplex, head: Buffer): Promise<void> {
    // Held first: whoever is taken off while their core still starts is cut off too.
    const letGo = person.hold(socket);
    socket.on('close', letGo);
    socket.on('error', () => socket.destroy());
    try {
      const { socketPath } = await person.up();
      if (socket.destroyed) return;
      const far = dial(socketPath);
      const lines = request.rawHeaders.flatMap((name, at) => (at % 2 === 0 ? [`${name}: ${request.rawHeaders[at + 1]}`] : []));
      far.write(`${request.method} ${url} HTTP/1.1\r\n${lines.join('\r\n')}\r\n\r\n`);
      far.write(head);
      // Both ends as they come, with the closing words of either.
      pipeline(socket, far, socket, () => (far.destroy(), socket.destroy()));
    } catch {
      turnAway(socket, 503);
    }
  }

  async function letIn(person: PersonCore, asked: Asked, code: string): Promise<Answered> {
    const body = Buffer.from(JSON.stringify({ ...(asked.body as object), code }));
    const way = await person.up();
    const answer = await askOver(way, { method: 'POST', path: '/api/pair', headers: { ...passed(asked.headers), 'content-length': body.length }, body, signal: asked.gone }, () => away(person));
    if (answer.statusCode === 200) person.look();
    const { 'set-cookie': cookie, 'content-type': type } = answer.headers;
    return { status: answer.statusCode!, headers: { ...(type && { 'content-type': type }), ...(cookie && { 'set-cookie': cookie }) }, body: answer };
  }

  function make({ name, terminal, asks }: { name: string; terminal: boolean; asks: boolean }): PersonCore {
    let id = newId().slice(0, 8);
    while (all.has(id) || existsSync(personIn(id))) id = newId().slice(0, 8);
    mkdirSync(personIn(id), { recursive: true, mode: 0o700 });
    const person = add({ id, name, since: Date.now(), terminal, asks, shared: [], devices: 0, wakeAt: null, offAt: null });
    try {
      keep();
    } catch (error) {
      // Nobody has come in then, and nobody stands in the list.
      all.delete(id);
      rmSync(personIn(id), { recursive: true, force: true });
      throw error;
    }
    news('people');
    return person;
  }

  function invite(what: Parameters<typeof make>[0] | string, { address, isOverheard }: Asked): Invite {
    if (isOverheard) throw notOverheard();
    if (!can) throw new Refusal(501, 'cannot', 'On this system the sign-ins of several people cannot be kept apart, so nobody can be invited.');
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    const { code, until } = invites.make(null, what);
    const link = `${phone ?? address}/#in=${code}`;
    return { code, until, link, picture: renderSVG(link, { border: 4 }) };
  }

  const line = ({ kept, working }: PersonCore): Person => ({
    id: kept.id, name: kept.name, since: kept.since, state: kept.offAt === null ? 'here' : 'off', devices: kept.devices, working: working(), terminal: kept.terminal, asks: kept.asks,
    shared: kept.shared.map((one) => ({ path: one, name: path.basename(one) })),
  });

  const routes: Route[] = [
    { method: 'GET', path: '/api/people', for: 'device', run: () => ({ body: { can, people: [...all.values()].map(line) } satisfies People }) },
    {
      method: 'POST', path: '/api/people', for: 'device',
      run(asked) {
        const { name, ...how } = check(InviteWishSchema, asked.body);
        return { body: invite({ name: plain(name, 60) || 'Guest', ...how }, asked) };
      },
    },
    {
      method: 'POST', path: '/api/people/:id', for: 'device',
      run(asked) {
        const person = theOne(asked.params.id!);
        const wish = check(PersonWishSchema, asked.body);
        if (person.kept.offAt !== null) throw new Refusal(409, 'off', `${person.kept.name} was taken off.`);
        if (wish.do === 'code') return { body: invite(person.kept.id, asked) };
        if (wish.do === 'name') person.change({ name: plain(wish.name, 60) || person.kept.name });
        else if (wish.do === 'unshare') {
          person.change({ shared: person.kept.shared.filter((one) => one !== wish.path) });
          const why = keepOrTry();
          if (why) throw new Refusal(507, 'not-written', `${person.kept.name} no longer has this project, but that could not be written down. It is tried until it can be. If CinderTrack starts again before that, they have it back: ${why.message}`);
        } else {
          const project = projects().find(({ id }) => id === wish.project);
          if (!project) throw new Refusal(404, 'not-found', 'There is no such project.');
          person.change({ shared: [...new Set([...person.kept.shared, project.path])] });
        }
        return { body: { person: line(person) } };
      },
    },
    {
      method: 'DELETE', path: '/api/people/:id', for: 'device',
      async run({ params }) {
        const person = theOne(params.id!);
        const { name } = person.kept;
        const left = await person.takeOff();
        const why = keepOrTry();
        if (why) throw new Refusal(507, 'not-written', `${name} is out for now, but that could not be written down. It is tried until it can be. If CinderTrack starts again before that, they are in again: ${why.message}`);
        if (left) throw new Refusal(500, 'not-ended', `${name} is out, but agents or terminals of theirs may still run, for they could not be looked for: ${left.message}`);
        return {};
      },
    },
    {
      method: 'GET', path: '/api/people/:id/space', for: 'device',
      async run({ params }) {
        const { kept } = theOne(params.id!);
        let soFar = 0;
        const bytes = await sizeOf(personIn(kept.id), AbortSignal.timeout(20_000), (now) => (soFar = now)).catch(() => null);
        return { body: { bytes: bytes ?? soFar, isAll: bytes !== null } };
      },
    },
    {
      // For good, and only of one who was taken off before.
      method: 'DELETE', path: '/api/people/:id/folder', for: 'device',
      async run({ params }) {
        const { kept } = theOne(params.id!);
        if (kept.offAt === null) throw new Refusal(409, 'here', `Take ${kept.name} off first.`);
        await rm(personIn(kept.id), { recursive: true, force: true, maxRetries: 5 });
        all.delete(kept.id);
        keepOrTry();
        return {};
      },
    },
  ];

  return {
    routes,
    /** Whether this came from one of them, and is dealt with. */
    answer(request: IncomingMessage, response: ServerResponse, cookie: string): boolean {
      const its = whose(request, cookie);
      if (its) void pass(its.person, its.url, request, response);
      return its !== null;
    },
    line(request: IncomingMessage, socket: Duplex, head: Buffer, cookie: string): boolean {
      const its = whose(request, cookie);
      if (its) void passLine(its.person, its.url, request, socket, head);
      return its !== null;
    },
    /** For a code: somebody new, one of them who has no device any more, or one more device of theirs. */
    async pair(code: string, asked: Asked): Promise<Answered | null> {
      const invited = invites.spend(code, (what) => (typeof what === 'string' ? here(what) : make(what)));
      if (invited) return letIn(invited, asked, await invited.code());
      const its = codes.get(nameOf(code));
      const person = its && its.until > Date.now() ? here(its.id) : null;
      return person && letIn(person, asked, code);
    },
    /** The door's address for phones, which is in their links too. */
    phoneIs(address: string | null): void {
      if (address === phone) return;
      phone = address;
      for (const person of all.values()) person.tellNow();
    },
    working: (): { name: string; working: number }[] => [...all.values()].map((person) => ({ name: person.kept.name, working: person.working() })).filter(({ working }) => working > 0),
    holds: (): number => [...all.values()].reduce((sum, person) => sum + person.holds(), 0),
    /** Their cores end, their agents go on. */
    async close(): Promise<void> {
      isClosed = true;
      await Promise.all([...all.values()].map((person) => person.close()));
    },
  };
}

const away = ({ kept }: PersonCore) => new Refusal(503, 'person-away', `The CinderTrack of ${kept.name} does not answer just now. It is started again by itself.`);

function read(file: string): Kept[] {
  const kept = z.array(KeptSchema).safeParse(JSON.parse(readFileSync(file, 'utf8')));
  if (kept.success) return kept.data;
  throw new Error(`${file} cannot be read: ${faultsIn(kept.error)[0]}`);
}

