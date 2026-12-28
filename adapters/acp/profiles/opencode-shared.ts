import { mkdtempSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { RequestError, type SessionUpdate } from '@agentclientprotocol/sdk';

import type { AgentOptions, Outgoing, Permission, StartInput } from '../../../protocol/commands.ts';
import type { AgentEvent, Answer } from '../../../protocol/events.ts';
import { newId } from '../../../protocol/ids.ts';
import { orderIn } from '../../../protocol/orders.ts';
import { bringsOf, leftOut, mayLoad } from '../../brings.ts';
import type { Beside, LiveAgent } from '../../contract.ts';
import { pictureOf } from '../../pictures.ts';
import { printedOf } from '../../printed.ts';
import { follow, newCourse, type Happening, type Used } from '../events.ts';
import { environmentFor, programOf } from '../find.ts';
import { modeNamed } from '../models.ts';
import { usual } from '../open.ts';
import { fieldsOf, trouble, type Fields, type Profile } from '../profile.ts';
import { early } from '../prompts.ts';
import { meaningOf } from '../session.ts';
import { limits } from '../wire.ts';
import { openAsks } from './opencode-asks.ts';
import { openChoices, type Choices } from './opencode-choices.ts';
import { updatesOf, type Called } from './opencode-news.ts';
import { personIn, plus } from './opencode-past.ts';
import { startServer, type News, type OpenCodeServer } from './opencode-server.ts';

/**
 * A chat whose OpenCode is a server with two clients: this one, and OpenCode's own program in the terminal beside it (`Abilities.sharesTerminal`).
 * `opencode acp` will not do for that: its server cannot be reached by others, and it tells neither what a person writes elsewhere nor when that turn ends.
 */

/** Where `opencode acp` notes the further folders of a session, whose rights it takes back by that. */
const foldersKept = 'opencode.acp.additionalDirectories';

/** Stands in the place of the id of a message: what the agent has to be told once waits for the first one, also after a stop. */
const toldOnce = 'told-once';

/** `away`: OpenCode has not said yet that it has it. `waits`: it has not read it. */
interface Sent { message: Outgoing; isNote: boolean; is: 'away' | 'waits' | 'read' | 'back'; inboxId?: string }
interface Item { type: unknown; delivery: unknown; person: Outgoing; sent?: Sent; isTold?: boolean }
interface Turn { words: { id: string; text: string }; plans: boolean; model: unknown; used: Used | null; context: number; error: Fields | null; finish: unknown; planAsk?: string }

const rowsFor = (folders: string[]) => [...new Set(folders.flatMap((folder) => [folder, ...(statSync(folder, { throwIfNoEntry: false }) ? [realpathSync(folder)] : [])]))]
  .map((folder) => ({ action: 'external_directory', resource: path.join(folder, '*'), effect: 'allow' }));

export async function openShared(profile: Profile, start: StartInput, tell: (event: AgentEvent) => void, beside: Beside): Promise<LiveAgent> {
  const { label } = profile;
  if (!statSync(start.folder, { throwIfNoEntry: false })?.isDirectory()) throw trouble('no-folder', `There is no folder ${start.folder}`);
  if (start.options.permission === 'fenced') throw trouble('no-fence', 'No fence could be put around the agent, so it was not started.');
  if (start.resume?.upTo !== undefined) throw trouble('cannot-cut', `${label} cannot go back to an earlier point of a chat.`);

  const base = environmentFor(start.environment);
  const where = { home: base.HOME ?? os.homedir(), environment: base };
  let options: AgentOptions = start.options;
  /** What to go on with when a plan is agreed to. */
  let beforePlan: Permission = options.permission === 'plan' ? 'ask' : options.permission;
  let course = newCourse(newId());
  let turn: Turn | null = null;
  let server!: OpenCodeServer;
  let sessionId = '';
  let choices!: Choices;
  let isRunning = false;
  let isStopping = false;
  let stopTimer: NodeJS.Timeout | undefined;
  let gone: Error | null = null;
  let closing: Promise<void> | null = null;
  let scratch: string | null = null;

  const calls = new Map<string, Called>();
  /** What waits in OpenCode to be read, by its id there. */
  const items = new Map<string, Item>();
  /** Messages of ours that it has not read, by our id. */
  const sent = new Map<string, Sent>();
  const flights = new Set<Promise<unknown>>();
  /** What came while the person is asked about a plan. */
  let behind: Outgoing[] = [];
  /** A command that is being given: OpenCode does not say what becomes of it. */
  let command: { from: number; until: number } | null = null;
  /** Null: another conversation, which is none of this chat's. */
  const children = new Map<string, { title: string } | null>();

  // Telling

  const turnNow = (): Turn => (turn ??= { words: { id: '', text: '' }, plans: false, model: null, used: null, context: 0, error: null, finish: null });
  const hear = (happening: Happening) => {
    if (closing) return;
    const [next, events] = follow(course, happening, profile);
    course = next;
    for (const event of events) {
      if (event.type === 'words' && event.who === 'agent' && !event.parent) {
        const { words } = turnNow();
        turnNow().words = { id: event.itemId, text: (event.itemId === words.id ? words.text : '') + (event.add ?? '') };
      }
      tell(event);
    }
  };
  const say = (key: string, level: 'info' | 'warning', text: string) => hear({ type: 'aside', aside: { type: 'said', key, level, text }, at: Date.now() });

  const asks = openAsks(profile, start, where, beside, { hear, tell, say, calls, server: () => server, course: () => course, permission: () => options.permission, isStopped: () => closing !== null });

  // What it reads

  let wakes: (() => void)[] = [];
  const wake = () => { for (const one of wakes.splice(0)) one(); };
  const until = async (ready: () => boolean) => { while (!ready() && !gone) await new Promise<void>((resolve) => wakes.push(resolve)); };
  /** Takes it out before it is read. False: it was read. */
  const takeOut = async (one: Sent): Promise<boolean> => {
    if (one.is === 'waits') {
      await server.call('DELETE', `/api/session/${sessionId}/inbox/${one.inboxId}`).catch(() => {});
      await until(() => one.is !== 'waits');
    }
    return one.is === 'back';
  };
  const takeAllOut = () => Promise.all([...sent.values()].filter((one) => closing || one.message.id !== toldOnce).map(takeOut));

  // Turns

  const finish = (how: 'done' | 'stopped' | 'failed', error?: { code: string; text: string }) => {
    isStopping = false;
    if (turn?.planAsk) tell({ type: 'ask-over', askId: turn.planAsk, answer: null });
    const { used = null, context = 0, model = null } = turn ?? {};
    const size = choices.sizeOf(model);
    if (context && size) hear({ type: 'update', update: { sessionUpdate: 'usage_update', used: context, size } as SessionUpdate, at: Date.now() });
    hear({ type: 'over', how, ...(error && { error }), ...(used && { used }) });
    turn = null;
    for (const message of behind.splice(0)) void give(message, 'steer').catch(() => {});
  };
  const over = async (type: string, error: Fields) => {
    isRunning = false;
    clearTimeout(stopTimer);
    asks.settleAll(sessionId);
    if (type !== 'session.execution.succeeded') await takeAllOut();
    if (!course.turn) {
      turn = null;
      isStopping = false;
      return;
    }
    const { planAsk, words, plans, finish: reason } = turnNow();
    const why = error.type ? error : (turnNow().error ?? {});
    if (why.type && why.type !== 'aborted' && why.type !== 'provider.content-filter') {
      const code = why.type === 'provider.auth' ? -32000 : why.type === 'provider.quota' ? -32003 : -32603;
      const { code: its, message } = meaningOf(new RequestError(code, String(why.message ?? why.type)), profile);
      return finish('failed', { code: its, text: [message, profile.afterFailure].filter(Boolean).join(' ') });
    }
    if (type === 'session.execution.interrupted') return finish(course.turn.refused && !isStopping ? 'done' : 'stopped');
    const cut = reason === 'length' ? early.max_tokens : reason === 'content-filter' ? early.refusal : undefined;
    if (cut) say('early', 'warning', cut);
    // Work behind the turn has woken it while the person reads the plan.
    if (planAsk) return;
    if (options.permission !== 'plan' || !plans || cut || course.turn.refused || !words.text.trim()) return finish('done');
    turnNow().planAsk = newId();
    tell({ type: 'ask', askId: turnNow().planAsk!, ask: { kind: 'plan', text: words.text.trim() } });
  };
  /** Something was read: words of a person begin a turn, or belong to the one that runs. */
  const read = ({ type, delivery, person, sent: ours, isTold }: Item) => {
    if (type === 'compaction' && !course.turn) return hear({ type: 'begin', folding: true });
    if (type !== 'user' || isTold) return;
    const isNext = !course.turn || turn?.planAsk !== undefined || delivery === 'queue';
    if (course.turn && isNext) finish('done');
    if (isNext) hear({ type: 'begin', ...(!ours?.isNote && { person }) });
    else if (!ours?.isNote) hear({ type: 'person', message: person });
    if (isNext) turnNow().plans = orderIn(person.text)?.key !== 'handOver';
  };

  // Hearing

  /** Whether a session is this chat's: its own, or one of its subagents. */
  const childOf = async (session: string, news?: Fields): Promise<{ title: string } | null> => {
    const known = children.get(session);
    if (known !== undefined) return known;
    const { parentID, title } = news ?? fieldsOf(await server.call('GET', `/api/session/${session}`).catch(() => null));
    const isOurs = typeof parentID === 'string' && (parentID === sessionId || (await childOf(parentID)) !== null);
    const child = isOurs ? { title: String(title ?? '') } : null;
    children.set(session, child);
    return child;
  };
  let hasSaidLeft = false;
  const elsewhere = ({ type, data }: News) => {
    if (hasSaidLeft || typeof data.parentID === 'string' || !['session.created', 'session.viewed', 'session.inbox.enqueued'].includes(type)) return;
    hasSaidLeft = true;
    say('left', 'warning', 'The terminal has gone on to another conversation. What is said there does not come into this chat. Close the terminal and open it again to have this one back.');
  };

  const chosen = (news: News) => {
    const { mode, ...change } = choices.heard(news, options.permission);
    if (mode !== undefined) say('mode', 'warning', `${label} works in its mode "${mode}" until the next message.`);
    if (!Object.keys(change).length) return;
    options = { ...options, ...change };
    if (change.permission && change.permission !== 'plan') beforePlan = change.permission;
    tell({ type: 'options', ...change });
    if (change.model) tell({ type: 'identity', agentSession: sessionId, model: change.model });
  };

  const take = async (news: News) => {
    const { type, data, created } = news;
    if (type === 'shell.exited' || type === 'shell.deleted') return hear({ type: 'ended', backgroundId: String(data.id) });
    const session = data.sessionID ?? fieldsOf(data.form).sessionID;
    if (typeof session !== 'string') return;
    const child = session === sessionId ? undefined : await childOf(session, type === 'session.created' ? data : undefined);
    if (child === null) return elsewhere(news);
    const keyOf = (id: unknown) => (child ? `${session}:${id}` : String(id));
    const meta = child ? { _meta: { 'opencode/child-session': { id: session, title: child.title } } } : {};
    const isOver = /^session\.execution\.(succeeded|failed|interrupted)$/.test(type);
    if (child && (type === 'session.created' || type === 'session.execution.started' || isOver)) {
      if (isOver) asks.settleAll(session);
      return hear({ type: 'aside', aside: { type: 'child', session, title: child.title, state: !isOver ? 'working' : type.endsWith('succeeded') ? 'ok' : 'failed' }, at: created });
    }
    switch (type) {
      case 'permission.asked': return void asks.permission(data, keyOf, meta).catch((error) => console.error('A question of OpenCode could not be put:', error));
      case 'form.created': return void asks.form(fieldsOf(data.form), keyOf).catch((error) => console.error('A question of OpenCode could not be put:', error));
      case 'permission.replied': return asks.settled(data.requestID, data.reply === 'reject');
      case 'form.replied':
      case 'form.cancelled': return asks.settled(data.id);
      default:
    }
    if (!child) {
      switch (type) {
        case 'session.agent.selected':
        case 'session.model.selected': return chosen(news);
        case 'session.inbox.enqueued': {
          const { type: kind, delivery, payload } = fieldsOf(data.item);
          const id = String(data.inboxID);
          const ours = sent.get(String(fieldsOf(fieldsOf(payload).metadata).cindertrack));
          // shortcut: what somebody writes over there in the very milliseconds in which a command is given counts as that command, until OpenCode names what became of it.
          const isTold = kind === 'user' && !ours && command !== null && created >= command.from && created <= command.until;
          if (isTold) command = null;
          return void items.set(id, { type: kind, delivery, person: ours?.message ?? personIn(id, fieldsOf(payload)), isTold, ...(ours && { sent: ours }) });
        }
        case 'session.inbox.cancelled':
        case 'session.inbox.delivered': {
          const id = String(data.inboxID);
          const item = items.get(id);
          items.delete(id);
          if (item?.sent) sent.delete(item.sent.message.id);
          return void (item && type.endsWith('delivered') && read(item));
        }
        case 'session.execution.started': return void (isRunning = true);
        case 'session.step.started': return void Object.assign(turnNow(), { model: data.model, error: null, finish: null });
        case 'session.step.ended':
        case 'session.step.failed': {
          const its = turnNow();
          its.used = plus(its.used, { tokens: data.tokens, model: its.model });
          const { input, output, reasoning, cache } = fieldsOf(data.tokens) as Record<string, number> & { cache?: { read: number; write: number } };
          if (cache) its.context = input! + output! + reasoning! + cache.read + cache.write;
          its.finish = data.finish;
          its.error = data.error ? fieldsOf(data.error) : null;
          return;
        }
        default:
      }
      if (isOver) return over(type, fieldsOf(data.error));
    }
    const asksFirst = type !== 'session.tool.progress' && options.permission !== 'free' && !type.startsWith('session.shell.');
    for (const update of updatesOf(news, calls, keyOf, start.folder)) hear({ type: 'update', update: { ...update, ...meta, ...('_meta' in update && { _meta: { ...fieldsOf(update._meta), ...meta._meta } }) } as SessionUpdate, at: created, asksFirst });
    // A line the person gave the shell over there is a turn without the agent.
    if (type === 'session.shell.ended' && !isRunning && course.turn && !turn?.planAsk) finish('done');
  };

  const line: News[] = [];
  let isReading = false;
  const readLine = async () => {
    // Its session has to be known first.
    if (isReading || !sessionId) return;
    isReading = true;
    // One odd event must not end the chat.
    for (let news = line.shift(); news && !closing; news = line.shift()) await take(news).catch((error) => console.error('Something OpenCode told could not be read:', error));
    isReading = false;
  };
  /** Whoever waits for what becomes of a message hears it at once: the line itself may be waiting for it. */
  const arrived = (news: News) => {
    const { type, data } = news;
    if (type === 'session.inbox.enqueued') {
      const one = sent.get(String(fieldsOf(fieldsOf(fieldsOf(data.item).payload).metadata).cindertrack));
      if (one) Object.assign(one, { is: 'waits', inboxId: String(data.inboxID) });
    }
    if (type === 'session.inbox.delivered' || type === 'session.inbox.cancelled') {
      for (const one of sent.values()) if (one.inboxId === data.inboxID) one.is = type.endsWith('cancelled') ? 'back' : 'read';
    }
    line.push(news);
    wake();
    void readLine();
  };

  const lost = (why: Error) => {
    if (gone) return;
    gone = why;
    wake();
    if (closing) return;
    asks.close();
    for (const item of course.background) hear({ type: 'ended', backgroundId: item.id });
    if (course.turn) finish(isStopping ? 'stopped' : 'failed', isStopping ? undefined : { code: 'agent-gone', text: why.message });
    void beside.end().catch(() => {});
  };

  // Asking it for something

  const alive = () => {
    if (closing) throw trouble('agent-gone', `${label} is closed`);
    if (gone) throw gone;
  };
  const here = `location%5Bdirectory%5D=${encodeURIComponent(start.folder)}`;
  const apply = async (wanted: AgentOptions) => {
    const before = choices.model;
    await choices.apply(wanted);
    if (choices.model !== before) tell({ type: 'identity', agentSession: sessionId, model: choices.model });
  };

  const filesOf = ({ files }: Outgoing) => files.map((file) => {
    const picture = pictureOf(file);
    return { name: file.name, uri: picture ? `data:${picture.mime};base64,${picture.bytes.toString('base64')}` : pathToFileURL(file.path).href };
  });
  /** What becomes of a command OpenCode does not say, so its words stand in the chat at once. */
  const order = async (message: Outgoing, name: string, text: string) => {
    hear(course.turn ? { type: 'person', message } : { type: 'begin', person: message });
    turnNow();
    const its = { from: Date.now(), until: Infinity };
    command = its;
    try {
      if (name === 'compact') await server.call('POST', `/api/session/${sessionId}/compact`, {});
      else await server.call('POST', `/api/session/${sessionId}/command`, { name, text, files: filesOf(message), delivery: 'steer' });
    } catch (error) {
      const { code, message: why } = error as Error & { code: string };
      if (course.turn && !isRunning) finish('failed', { code, text: why });
      return;
    } finally {
      its.until = Date.now();
    }
    // Some only set something, and nothing runs after them.
    const isAtWork = isRunning || sessionId in fieldsOf(await server.call('GET', '/api/session/active').catch(() => null));
    if (!isAtWork && course.turn) finish('done');
  };
  const post = async (message: Outgoing, delivery: 'steer' | 'queue', isNote: boolean) => {
    const [, name, rest = ''] = (!isNote && /^\/(\S+)(?:\s+([^]*))?$/.exec(message.text.trim())) || [];
    const isIn = async (list: string, by: 'name' | 'id') => (await server.call('GET', `/api/${list}?${here}`) as Record<string, unknown>[]).some((one) => one[by] === name);
    if (name && (name === 'compact' || (await isIn('command', 'name')))) return order(message, name, rest.trim());
    const isSkill = name !== undefined && (await isIn('skill', 'id'));
    const one: Sent = { message, isNote, is: 'away' };
    sent.set(message.id, one);
    try {
      await server.call('POST', `/api/session/${sessionId}/prompt`, { text: message.text, files: filesOf(message), delivery, metadata: { cindertrack: message.id }, ...(isSkill && { skills: [{ id: name }] }) });
    } catch (error) {
      sent.delete(message.id);
      throw error;
    }
    await until(() => one.is !== 'away');
  };
  const give = async (message: Outgoing, delivery: 'steer' | 'queue', isNote = false): Promise<void> => {
    alive();
    if (turn?.planAsk && !isNote) return void behind.push(message);
    const flight = apply(options).then(() => post(message, delivery, isNote));
    flights.add(flight);
    await flight.finally(() => flights.delete(flight));
  };

  const answerPlan = async (answer: Answer) => {
    if (answer.kind !== 'plan') throw trouble('bad-answer', 'A plan is agreed to or sent back');
    const note = answer.note?.trim();
    const text = [answer.agreed && 'Implement the plan.', note].filter(Boolean).join('\n\n');
    tell({ type: 'ask-over', askId: turn!.planAsk!, answer });
    delete turn!.planAsk;
    if (answer.agreed && options.permission === 'plan') {
      options = { ...options, permission: beforePlan };
      tell({ type: 'options', permission: beforePlan });
    }
    // What waited behind the question comes after the answer to it.
    const waited = behind.splice(0);
    finish('done');
    if (text) await give({ id: newId(), text, files: [] }, 'steer', true);
    for (const message of waited) await give(message, 'queue');
  };

  // Beginning

  const openSession = async () => {
    const { resume } = start;
    try {
      if (!resume) return await server.call('POST', '/api/session', { location: { directory: start.folder } });
      const at = `/api/session/${resume.agentSession}`;
      return await (resume.asNew ? server.call('POST', `${at}/fork`, {}) : server.call('GET', at));
    } catch (error) {
      if ((error as { tag?: string }).tag !== 'SessionNotFoundError') throw error;
      throw trouble('session-gone', `${label} cannot open this chat any more: ${(error as Error).message}`);
    }
  };
  /** The further folders are open to the session, and those it had before no longer. */
  const openFolders = async ({ permissions, metadata }: Fields) => {
    const before = fieldsOf(metadata)[foldersKept];
    const rows = rowsFor(start.moreFolders);
    if (!rows.length && !Array.isArray(before)) return;
    const old = new Set([...rows, ...rowsFor(Array.isArray(before) ? before : [])].map((row) => JSON.stringify(row)));
    const others = (Array.isArray(permissions) ? permissions.map(fieldsOf) : []).filter(({ action, resource, effect }) => !old.has(JSON.stringify({ action, resource, effect })));
    await server.call('PATCH', `/api/session/${sessionId}`, { permissions: [...rows, ...others], metadata: { ...fieldsOf(metadata), [foldersKept]: start.moreFolders } });
  };
  const begin = async () => {
    const [program] = programOf(profile, base);
    const brought = bringsOf(profile.places!, start.folder, where);
    const isBare = !mayLoad(brought, start.agreed);
    const write = (name: string, text: string) => {
      const file = path.join(start.scratch ?? (scratch ??= mkdtempSync(path.join(os.tmpdir(), 'cindertrack-'))), name);
      writeFileSync(file, text, { mode: 0o600 });
      return file;
    };
    const { OPENCODE_CONFIG_CONTENT: config, ...more } = profile.start!({ start, options, environment: base, isBare, write }).environment!;
    // Another conversation that is begun over there may do no more than this one.
    const environment = environmentFor(base, more, { OPENCODE_CONFIG_CONTENT: JSON.stringify({ ...JSON.parse(config!), default_agent: modeNamed(profile, options.permission) }) });
    server = await startServer({ program, label, folder: start.folder, environment }, { news: arrived, ended: lost });
    const session = fieldsOf(await openSession());
    const id = String(session.id);
    // It answers before it has read its settings, and offers other models until then. Its plugins come last.
    for (const end = Date.now() + limits.session; !(await server.call('GET', `/api/plugin?${here}`)).length && Date.now() < end; ) await new Promise((resolve) => setTimeout(resolve, 25));
    choices = await openChoices(profile, server, here, session);
    sessionId = id;
    tell({ type: 'identity', agentSession: id, ...(choices.model && { model: choices.model }) });
    await apply(options);
    await openFolders(session);
    if (start.tools) {
      const { address, token } = start.tools;
      await server.call('PUT', `/api/experimental/mcp/cindertrack?${here}`, { config: { type: 'remote', url: address, headers: { Authorization: `Bearer ${token}` }, oauth: false } })
        .catch(() => say('tools', 'warning', `${label} cannot reach the tools of CinderTrack.`));
    }
    if (isBare) say('bare', 'info', leftOut(label, brought.map(({ file }) => file)));
    // Of a runner that was killed: whoever sent it sends it again.
    for (const item of (await server.call('GET', `/api/session/${id}/inbox`)) as Fields[]) {
      if (fieldsOf(fieldsOf(item.payload).metadata).cindertrack !== undefined) await server.call('DELETE', `/api/session/${id}/inbox/${item.id}`);
    }
    const preface = [(start.prefaceTold ?? start.resume !== null) ? null : start.preface, start.told].filter(Boolean).join('\n\n');
    if (preface) {
      const one: Sent = { message: { id: toldOnce, text: preface, files: [] }, isNote: true, is: 'away' };
      sent.set(toldOnce, one);
      await server.call('POST', `/api/session/${id}/synthetic`, { text: preface, description: 'CinderTrack', metadata: { cindertrack: toldOnce }, delivery: 'steer', resume: false });
    }
    void readLine();
    beside.show({ program, words: ['--server', server.url, '--session', id], environment: { ...(environment as Record<string, string>), OPENCODE_PASSWORD: server.password } })
      .catch((error: Error) => say('terminal', 'warning', error.message));
  };
  const clear = () => { if (scratch) rmSync(scratch, { recursive: true, force: true }); };
  try {
    await begin();
  } catch (error) {
    closing = Promise.resolve();
    // Not there yet where it was the server that did not start.
    await (server as OpenCodeServer | undefined)?.end();
    clear();
    throw gone ?? error;
  }

  return {
    send: (message) => give(message, 'queue'),
    steer: (message) => give(message, 'steer'),
    async stop() {
      alive();
      behind = [];
      if (turn?.planAsk && !isRunning) return finish('stopped');
      isStopping = true;
      asks.settleAll(sessionId);
      await Promise.allSettled([...flights]);
      await takeAllOut();
      clearTimeout(stopTimer);
      // Before it is told: the turn may be over before the answer to that is here.
      stopTimer = setTimeout(() => void server.end(), usual.stopMs);
      const { interrupted } = await server.call('POST', `/api/session/${sessionId}/interrupt`);
      if (interrupted) return;
      clearTimeout(stopTimer);
      if (!course.turn) isStopping = false;
    },
    async answer(askId, answer) {
      alive();
      if (turn?.planAsk === askId) await answerPlan(answer);
      else asks.answer(askId, answer);
    },
    async change(part) {
      alive();
      const wanted = { ...options, ...part };
      if (wanted.permission === 'fenced') throw trouble('no-permission', 'A fence stands around a process from its beginning to its end.');
      await apply(wanted);
      options = wanted;
      if (options.permission !== 'plan') beforePlan = options.permission;
    },
    async takeBack(messageId) {
      const count = behind.length;
      behind = behind.filter(({ id }) => id !== messageId);
      if (behind.length < count) return true;
      const one = sent.get(messageId);
      return one !== undefined && takeOut(one);
    },
    async fold() {
      alive();
      if (course.turn || isRunning) throw trouble('busy', 'The context is compacted between two turns');
      await server.call('POST', `/api/session/${sessionId}/compact`, {});
    },
    async stopBackground(id) {
      alive();
      if (!course.background.some((item) => item.id === id && item.canStop)) throw trouble('background-gone', `Nothing that can be stopped runs as ${id}`);
      await server.call('DELETE', `/api/shell/${id}?${here}`);
    },
    async printed(id) {
      const { file, pid } = fieldsOf(await server.call('GET', `/api/shell/${id}?${here}`));
      return printedOf({ file: typeof file === 'string' ? file : undefined, pid: typeof pid === 'number' ? pid : undefined });
    },
    async forget(choiceId) { asks.forget(choiceId); },
    close() {
      if (closing) return closing;
      clearTimeout(stopTimer);
      asks.close();
      for (const item of course.background) hear({ type: 'ended', backgroundId: item.id });
      // Written over there and not read yet: it is read with the next message, and stands in the chat from now on.
      for (const { type, sent: ours, isTold, person } of items.values()) if (type === 'user' && !ours && !isTold) hear(course.turn ? { type: 'person', message: person } : { type: 'begin', person });
      behind = [];
      if (course.turn) finish('stopped');
      const leave = async () => {
        if (gone) return;
        await Promise.allSettled([...flights]);
        await takeAllOut();
        // As without a terminal it is told to stop, and not only cut off.
        await server.call('POST', `/api/session/${sessionId}/interrupt`).catch(() => {});
      };
      // First its own program, or it would tell the person that the server is gone.
      closing = beside.end().catch(() => {}).then(leave).then(() => server.end()).finally(clear);
      return closing;
    },
  };
}
