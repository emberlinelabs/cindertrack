import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import type { ListSessionsResponse, NewSessionResponse, SessionUpdate } from '@agentclientprotocol/sdk';

import type { Outgoing } from '../../protocol/commands.ts';
import type { AgentCommand } from '../../protocol/services.ts';
import { isRecent } from '../chat-files.ts';
import type { Abilities, Adapter, Found, ModelChoice, OutsideChat, OutsideEvent } from '../contract.ts';
import { inline } from '../pictures.ts';
import { endWithAllBelow } from '../processes.ts';
import { follow, newCourse, type Happening } from './events.ts';
import { choicesOf, modelsIn, settingsOf } from './models.ts';
import { aboutOf, fieldsOf, trouble, type Ask, type Profile } from './profile.ts';
import { howToGet, lookFor } from './programs.ts';
import { learn, meaningOf, setterFor, signIn } from './session.ts';
import { limits, openWire, type Hearing, type Wire } from './wire.ts';

/** Everything that is asked of an agent without a chat. */

/** The environment of this process, with what comes after it laid over; `undefined` takes a name out. */
export function environmentFor(...layers: (Record<string, string | undefined> | undefined)[]): NodeJS.ProcessEnv {
  const all = Object.assign({}, process.env, ...layers);
  for (const name of Object.keys(all)) if (all[name] === undefined) delete all[name];
  return all;
}

/** The program with its words. */
export function programOf(profile: Profile, environment: NodeJS.ProcessEnv): [string, ...string[]] {
  for (const [program, ...words] of profile.commands) {
    const place = lookFor(program, environment);
    if (place) return [place, ...words];
  }
  throw trouble('not-installed', profile.home ? `${profile.label} is not installed. It is at ${profile.home}.` : `${profile.label} is not installed.`);
}

const ownStore: readonly string[] = [];
/** What its program has to be started with for this session. */
export const storeWords = ({ otherStore }: Profile, session: string | undefined, environment: NodeJS.ProcessEnv): readonly string[] =>
  otherStore && session !== undefined && otherStore.holds(session, environment) ? otherStore.words : ownStore;

const findProgram = (profile: Profile, environment: NodeJS.ProcessEnv): string | null =>
  profile.commands.map(([program]) => lookFor(program, environment)).find((place) => place !== null) ?? null;

/** What a short command says. It is read to its end: a list that was cut looks like a whole one. */
async function hearFrom(program: string, words: readonly string[], environment: NodeJS.ProcessEnv, limitMs = 60_000, folder?: string): Promise<{ code: number | null; said: string }> {
  const child = spawn(program, words, { env: environment, stdio: ['ignore', 'pipe', 'ignore'], cwd: folder });
  let said = '';
  child.stdout.setEncoding('utf8').on('data', (text: string) => (said += text));
  const timer = setTimeout(() => void endWithAllBelow(child), limitMs);
  const code = await new Promise<number | null>((resolve) => child.once('close', resolve).once('error', () => resolve(null)));
  clearTimeout(timer);
  return { code, said };
}

/** `who` left out: the agent does not say as whom. */
async function accountIn(signedIn: NonNullable<Profile['signedIn']>, program: string, environment: NodeJS.ProcessEnv, limitMs?: number): Promise<{ how: boolean | 'free' | null; who?: string | null }> {
  if ('ask' in signedIn) return signedIn.ask(environment);
  const { code, said } = await hearFrom(program, signedIn.words, environment, limitMs);
  return { how: code === null ? null : signedIn.read(code, said), ...(signedIn.who && { who: signedIn.who(said) }) };
}

const isOlder = (version: string, than: string) => version.localeCompare(than, 'en', { numeric: true }) < 0;

/** `leave`: takes its models, which the same session tells after what it can do. */
export async function findAcp(profile: Profile, abilities: Abilities, given: NodeJS.ProcessEnv, isBrief = false, leave: (models: Promise<ModelChoice[]>) => void = () => {}): Promise<Found> {
  const environment = environmentFor(given);
  let program: string;
  try {
    [program] = programOf(profile, environment);
  } catch {
    return { installed: false, version: null, path: null, signedIn: null, toDo: howToGet(aboutOf(profile).install, environment) };
  }
  const found: Found = { installed: true, version: null, path: program, signedIn: null, toDo: null };
  // Not the full stop of a sentence behind it.
  found.version = /\d+\.\d+(?:[\w.+-]*\w)?/.exec((await hearFrom(program, ['--version'], environment, 10_000)).said)?.[0] ?? null;
  if (profile.oldest && found.version && isOlder(found.version, profile.oldest)) return { ...found, toDo: { address: profile.home } };
  if (isBrief) return found;
  if (profile.signedIn) {
    const { how, who } = await accountIn(profile.signedIn, program, environment);
    found.signedIn = how === 'free' || how;
    if (found.signedIn === true && who !== undefined) found.account = who;
    if (how === 'free') found.isFree = true;
    if ((how === false || how === 'free') && profile.signIn) found.toDo = { command: profile.signIn };
  }
  // What it can do is asked of the program that is here, not of the one this file was written for.
  if (profile.mayProbe) {
    const learned = Promise.withResolvers<void>();
    const models = modelsOf(profile, abilities, environment, learned.resolve);
    leave(models);
    // Its models may take a while, and are not waited for here.
    await Promise.race([learned.promise, models.catch(() => {})]);
  }
  return found;
}

/** The folders it is started in beside all chats. */
const besideAll = 'cindertrack-ask-';

const deaf: Hearing = { asked: async () => { throw trouble('cannot', 'Nobody is here to answer'); }, told: () => {} };

/** Starts the agent beside all chats, in an empty folder. `session`: the one it is started for. */
async function probe<T>(profile: Profile, abilities: Abilities, given: NodeJS.ProcessEnv, work: (wire: Wire, folder: string) => Promise<T>, hearing = deaf, session?: string): Promise<T> {
  const environment = environmentFor(given);
  const folder = mkdtempSync(path.join(os.tmpdir(), besideAll));
  try {
    const [program, ...words] = programOf(profile, environment);
    const write = (name: string, text: string) => {
      writeFileSync(path.join(folder, name), text, { mode: 0o600 });
      return path.join(folder, name);
    };
    const wire = await openWire(program, [...words, ...storeWords(profile, session, environment), ...(profile.besideWords?.(folder, write) ?? [])], { folder, environment }, hearing, profile);
    try {
      learn(abilities, wire.answer, profile);
      return await work(wire, folder);
    } finally {
      await wire.close(3_000);
    }
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

/** `learned`: it runs, and has said what it can do. */
export async function modelsOf(profile: Profile, abilities: Abilities, environment: NodeJS.ProcessEnv, learned = () => {}): Promise<ModelChoice[]> {
  if (profile.models) return profile.models(environmentFor(environment));
  if (!profile.mayProbe) {
    const all = environmentFor(environment);
    const { code, said } = await hearFrom(programOf(profile, all)[0], profile.modelWords ?? [], all);
    const models = modelsIn(said);
    if (code !== 0 || models.length === 0) throw trouble('agent-error', `${profile.label} did not tell its models.`);
    return models;
  }
  return probe(profile, abilities, environment, async (wire, folder) => {
    learned();
    await signIn(wire, profile);
    const answer = await wire.request<NewSessionResponse>('session/new', { cwd: folder, mcpServers: [] }, limits.session);
    let settings = settingsOf(answer);
    const set = setterFor(wire, answer.sessionId, () => settings);
    const choices = await choicesOf(settings, async (setting, value) => (settings = await set(setting, value)));
    await forget(wire, answer.sessionId);
    return choices;
  }).catch((error) => { throw meaningOf(error, profile); });
}

/** Nothing was said in this session: it must not stand in the agent's own list. */
async function forget(wire: Wire, sessionId: string): Promise<void> {
  const { sessionCapabilities } = wire.answer.agentCapabilities ?? {};
  const way = sessionCapabilities?.delete ? 'session/delete' : sessionCapabilities?.close ? 'session/close' : null;
  if (way) await wire.request(way, { sessionId }, 10_000).catch(() => {});
}

/** An agent tells its commands by itself, and only in a session. One that cannot forget the session is not asked: it would stand among the person's own. */
export async function commandsOf(profile: Profile, abilities: Abilities, environment: NodeJS.ProcessEnv, folder: string): Promise<AgentCommand[]> {
  if (!profile.mayProbe) return [];
  const told = Promise.withResolvers<AgentCommand[]>();
  return probe(profile, abilities, environment, async (wire) => {
    if (!wire.answer.agentCapabilities?.sessionCapabilities?.delete) return [];
    await signIn(wire, profile);
    const { sessionId } = await wire.request<NewSessionResponse>('session/new', { cwd: folder, mcpServers: [] }, limits.session);
    const timer = setTimeout(() => told.resolve([]), 5_000);
    const found = await told.promise;
    clearTimeout(timer);
    await forget(wire, sessionId);
    return found;
  }, {
    ...deaf,
    told(method, params) {
      const update = fieldsOf(params.update) as unknown as SessionUpdate;
      if (method !== 'session/update' || update.sessionUpdate !== 'available_commands_update') return;
      told.resolve(update.availableCommands.map(({ name, description, input }) => ({ name, note: description || null, hint: (input && 'hint' in input && String(input.hint)) || null })));
    },
  });
}

/** An agent that is not here, or not signed in, has none, and is not started for that. */
export async function* outsideOf(profile: Profile, abilities: Abilities, since: number, given: NodeJS.ProcessEnv): AsyncIterable<OutsideChat> {
  const environment = environmentFor(given);
  const program = findProgram(profile, environment);
  if (!program) return;
  const askIt: Ask = (words) => hearFrom(program, words, environment, 15_000);
  if (profile.signedIn && (await accountIn(profile.signedIn, program, environment, 15_000)).how === false) return;
  // First, for the list of its own store may have to wait.
  yield* profile.otherStore?.chats(since, environment) ?? [];
  const open = profile.openNow && (await profile.openNow(askIt));
  if (open === null || open?.size) throw trouble('in-use', `${profile.label} may be at work in another window, so its chats are read later.`);
  yield* await probe(profile, abilities, given, async (wire) => {
    const chats: OutsideChat[] = [];
    if (!wire.answer.agentCapabilities?.sessionCapabilities?.list) return chats;
    for (let cursor: string | null = null; ;) {
      const page: ListSessionsResponse = await wire.request('session/list', cursor === null ? {} : { cursor }, limits.session);
      for (const { sessionId, cwd, title, updatedAt, _meta } of page.sessions) {
        // The protocol lets it leave out the time.
        const changedAt = Date.parse(updatedAt ?? '') || 0;
        if (profile.childOf?.(fieldsOf(_meta)) || changedAt < since || path.basename(cwd).startsWith(besideAll)) continue;
        // A name with only a time in it says nothing.
        const name = title && !/^New session - /.test(title) ? title : null;
        chats.push({ agentSession: sessionId, folder: cwd, title: name, named: name !== null, file: '', size: 0, createdAt: changedAt, changedAt });
      }
      if (!page.nextCursor || page.nextCursor === cursor) return chats;
      cursor = page.nextCursor;
    }
  }).catch((error) => {
    // One that has no word to ask whether it is signed in says it now.
    if (meaningOf(error, profile).code === 'signed-out') return [];
    throw error;
  });
}

/** One that does not tell which chats are open leaves only the guess: something was said a moment ago. */
export const openOf = (profile: Profile): NonNullable<Adapter['openOutside']> => async (chats, environment) => {
  const found = new Map<string, 'open' | 'maybe'>(chats.flatMap(({ agentSession, changedAt }) => (isRecent(changedAt) ? [[agentSession, 'maybe']] : [])));
  const all = environmentFor(environment);
  const program = findProgram(profile, all);
  if (chats.length === 0 || !profile.openNow || !program) return found;
  await Promise.all([...Map.groupBy(chats, ({ agentSession }) => storeWords(profile, agentSession, all))].map(async ([store, some]) => {
    const open = await profile.openNow!((words) => hearFrom(program, [...store, ...words], all, 15_000));
    // Where it did not say so, the person has to.
    for (const { agentSession } of some) if (!open) found.set(agentSession, 'maybe'); else if (open.has(agentSession)) found.set(agentSession, 'open');
  }));
  return found;
};

/** As many events as a page has at least, if there are so many. */
const enoughEvents = 200;

/** shortcut: the whole past is read for each page, for its program or its log tells it in one go. To be kept between two pages if that gets slow. */
export async function pageOf(profile: Profile, abilities: Abilities, chat: OutsideChat, before: number | null): Promise<{ events: OutsideEvent[]; from: number }> {
  const events: OutsideEvent[] = [];
  for await (const event of readAcp(profile, abilities, chat)) events.push(event);
  const end = before === null ? events.length : events.findLastIndex(({ place }) => place < before) + 1;
  let from = Math.max(0, end - enoughEvents);
  while (from > 0 && events[from]!.event.type !== 'turn-began') from -= 1;
  return { events: events.slice(from, end), from: from && events[from]!.place };
}

/** The past of a session, by the agent's own files or as `session/load` tells it. */
export async function* readAcp(profile: Profile, abilities: Abilities, chat: OutsideChat, quietly = false): AsyncIterable<OutsideEvent> {
  // The same rows get the same ids each time the past is read.
  let course = newCourse(chat.agentSession);
  let count = 0;
  let last = chat.changedAt;
  let from: number | undefined;
  const tell = function* (happening: Happening, at: number, place?: number) {
    // Where something before it can be undone, a row has its name from its own place and not from how many stand before.
    if (place !== from) course = { ...course, run: `${chat.agentSession}-${(from = place)}`, count: 0 };
    const [next, events] = follow(course, happening, profile);
    course = next;
    for (const event of events) yield { at, place: place ?? count++, event };
  };
  for await (const { at, place, happening } of pastOf(profile, abilities, chat, quietly)) yield* tell(happening, (last = at), place);
  // One that breaks off in the middle of a turn was ended from outside. Where the work goes on without us, its past ends each turn itself.
  if (!profile.turnLeft) yield* tell({ type: 'over', how: 'stopped' }, last);
}

async function* pastOf(profile: Profile, abilities: Abilities, chat: OutsideChat, quietly: boolean): AsyncGenerator<{ at: number; place?: number; happening: Happening }> {
  const environment = environmentFor();
  const folder = mkdtempSync(path.join(os.tmpdir(), besideAll));
  try {
    if (profile.past) return yield* profile.past(chat.agentSession, environment, (words) => hearFrom(programOf(profile, environment)[0], words, environment, 60_000, folder));
  } catch (error) {
    if (quietly || (error as { code?: string }).code !== 'no-export') throw error;
    // An agent opens a session only in its folder.
    if (!existsSync(chat.folder)) throw trouble('gone', 'The file of this chat is gone.');
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
  yield* loaded(profile, abilities, chat);
}

/** The protocol gives no times, and does not say where a turn ends: that is where the person speaks again. */
async function* loaded(profile: Profile, abilities: Abilities, chat: OutsideChat): AsyncGenerator<{ at: number; happening: Happening }> {
  const updates: SessionUpdate[] = [];
  await probe(profile, abilities, {}, async (wire) => {
    if (!wire.answer.agentCapabilities?.loadSession) throw trouble('cannot', `${profile.label} does not show the past of a chat.`);
    await signIn(wire, profile);
    await wire.request('session/load', { sessionId: chat.agentSession, cwd: chat.folder, mcpServers: [] }, limits.session);
  }, { ...deaf, told: (method, params) => { if (method === 'session/update') updates.push(fieldsOf(params.update) as unknown as SessionUpdate); } }, chat.agentSession)
    .catch((error) => { throw meaningOf(error, profile); });
  const at = chat.changedAt;
  let count = 0;
  let person: Outgoing | null = null;
  let isOpen = false;
  for (const told of updates) {
    const update = (profile.heard ? profile.heard(fieldsOf(told), false, true) : told) as SessionUpdate | null;
    if (!update) continue;
    if (update.sessionUpdate === 'user_message_chunk') {
      if (!person && isOpen) yield { at, happening: { type: 'over', how: 'done' } };
      isOpen = false;
      person ??= { id: `${chat.agentSession}-p${++count}`, text: '', files: [] };
      const { content } = update;
      if (content.type === 'text') person.text += content.text;
      else if (content.type === 'image') person.files.push(inline(content.mimeType, content.data));
      continue;
    }
    if (person) yield { at, happening: { type: 'begin', person } };
    person = null;
    isOpen = true;
    yield { at, happening: { type: 'update', update, at } };
  }
  if (person) yield { at, happening: { type: 'begin', person } };
  yield { at, happening: { type: 'over', how: 'done' } };
}
