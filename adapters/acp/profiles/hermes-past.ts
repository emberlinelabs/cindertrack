import { existsSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import type { SessionUpdate } from '@agentclientprotocol/sdk';

import type { Outgoing } from '../../../protocol/commands.ts';
import type { OutsideChat } from '../../contract.ts';
import { inline } from '../../pictures.ts';
import type { Happening, Used } from '../events.ts';
import { fieldsOf, trouble, type Fields, type Profile } from '../profile.ts';
import { answeredWith, calledWith, receipts } from './hermes-calls.ts';
import { modelsSetUp } from './hermes-settings.ts';

/**
 * What Hermes keeps in `state.db`, read as version 1.0.8 writes it, and never written. Its makers promise nobody the form of it; over the protocol
 * it tells a past without times, and only once its own service has been started. All that is asked of the file stands here.
 */

/** As Hermes finds it itself: the profile that was chosen lies below the root, unless the variable names one already. */
export function homeOf(environment: NodeJS.ProcessEnv): string {
  const root = environment.HERMES_HOME?.trim() || path.join(environment.HOME || os.homedir(), '.hermes');
  if (path.basename(path.dirname(root)) === 'profiles') return root;
  let name = '';
  try { name = readFileSync(path.join(root, 'active_profile'), 'utf8').trim(); } catch { /* None was chosen. */ }
  return /^[\w-][\w.-]*$/.test(name) && name !== 'default' ? path.join(root, 'profiles', name) : root;
}

/** Null: Hermes has kept nothing here yet. */
function reading<T>(environment: NodeJS.ProcessEnv, work: (db: DatabaseSync) => T): T | null {
  const file = path.join(homeOf(environment), 'state.db');
  if (!existsSync(file)) return null;
  const db = new DatabaseSync(file, { readOnly: true, timeout: 250 });
  try {
    return work(db);
  } catch (error) {
    if (/no such (?:column|table)/.test(String(error))) throw trouble('cannot', 'This Hermes keeps its chats in a form that CinderTrack does not know. It knows that of version 1.0.8.');
    throw error;
  } finally {
    db.close();
  }
}

// ---- Sessions

interface Session {
  id: string; parent: string | null; ended: string | null; source: string; cwd: string | null; title: string | null; messages: number; began: number; changed: number; away: number;
  branched: string | null; delegated: string | null; reset: string | null; input: number; output: number; cacheRead: number; cacheWritten: number;
}
interface Sessions { get(id: string): Session | undefined; childrenOf(id: string): readonly Session[] }

const mark = (name: string) => `json_extract(CASE WHEN json_valid(model_config) THEN model_config ELSE '{}' END, '$.${name}')`;
const everySession = `
  SELECT id, parent_session_id AS parent, end_reason AS ended, COALESCE(created_source, source) AS source, cwd, title, COALESCE(message_count, 0) AS messages, started_at AS began,
    COALESCE(last_activity_at, ended_at, started_at) AS changed, (archived OR hidden) AS away, ${mark('_branched_from')} AS branched, ${mark('_delegate_from')} AS delegated, ${mark('_reset_from')} AS reset,
    COALESCE(input_tokens, 0) AS input, COALESCE(output_tokens, 0) AS output, COALESCE(cache_read_tokens, 0) AS cacheRead, COALESCE(cache_write_tokens, 0) AS cacheWritten
  FROM sessions`;
/** For one chat: each is looked up when it is asked for. */
function sessionsIn(db: DatabaseSync): Sessions {
  const [byId, byParent] = [db.prepare(`${everySession} WHERE id = ?`), db.prepare(`${everySession} WHERE parent_session_id = ?`)];
  return { get: (id) => byId.get(id) as unknown as Session | undefined, childrenOf: (id) => byParent.all(id) as unknown as Session[] };
}
/** For the list: there may be thousands, and the core stands still while they are read. */
function allSessionsIn(db: DatabaseSync): Sessions & { all: readonly Session[] } {
  const all = db.prepare(everySession).all() as unknown as Session[];
  const [byId, byParent] = [new Map(all.map((one) => [one.id, one])), Map.groupBy(all, ({ parent }) => parent)];
  return { all, get: (id) => byId.get(id), childrenOf: (id) => byParent.get(id) ?? [] };
}

/** Compacted into a new session, which goes on with the same chat. What was branched off, handed to a helper or begun anew has its parent named besides. */
function goesOnWith(parent: Session | undefined, { branched, delegated, reset, source }: Session): boolean {
  return parent?.ended === 'compression' && source !== 'tool' && ![branched, delegated, reset].includes(parent.id);
}
/** A session with those that go on with it. `helpers`: with those of its helpers too, and of theirs, for they count their tokens for themselves alone. */
function partsOf(sessions: Sessions, id: string, helpers = false): Session[] {
  const first = sessions.get(id);
  const parts = new Map(first && [[id, first]]);
  for (const part of parts.values()) for (const one of sessions.childrenOf(part.id)) if (goesOnWith(part, one) || (helpers && one.delegated === part.id)) parts.set(one.id, one);
  return [...parts.values()];
}
const idsOf = (parts: readonly Session[]) => JSON.stringify(parts.map(({ id }) => id));

/** A turn that Hermes' own service goes on with, or that it lost when it ended. `running` also stands there after it died, until it is started again. */
export function turnLeft(session: string, environment: NodeJS.ProcessEnv): 'running' | 'lost' | null {
  return reading(environment, (db) => turnsIn(db)(partsOf(sessionsIn(db), session)));
}
/** How it stands with the turn of a chat. All that are not over are read at once: they are few, whatever the number of chats. */
function turnsIn(db: DatabaseSync): (parts: readonly Session[]) => 'running' | 'lost' | null {
  const open = db.prepare(`
    SELECT target_session_id AS id, status FROM session_admissions WHERE status != 'terminal'
    UNION SELECT session_id, status FROM worker_executions WHERE status != 'terminal'`).all();
  return (parts) => {
    const its = open.filter(({ id }) => parts.some((part) => part.id === id));
    return its.some(({ status }) => status === 'unknown') ? 'lost' : its.length ? 'running' : null;
  };
}

/** Such a session takes neither a mode nor tool servers from us. */
export const isFromHermes = (session: string, environment: NodeJS.ProcessEnv): boolean =>
  reading(environment, (db) => (sessionsIn(db).get(session)?.source ?? 'acp') !== 'acp') ?? false;

/**
 * The models its own list was last made of, those of its settings, and those it has worked with. Hermes writes the file each time somebody opens that list.
 * One that is gone since is refused in words when it is chosen.
 */
export function modelsIn(environment: NodeJS.ProcessEnv): { provider: string; model: string }[] {
  let listed: Fields = {};
  try { listed = fieldsOf(JSON.parse(readFileSync(path.join(homeOf(environment), 'provider_models_cache.json'), 'utf8'))); } catch { /* Nobody has opened it yet. */ }
  const told = Object.entries(listed).flatMap(([provider, its]) => {
    const { models } = fieldsOf(its);
    // A server of the person's own stands there by its address, and is chosen by a name that does not.
    if (!Array.isArray(models) || provider.startsWith('custom')) return [];
    return models.filter((model) => typeof model === 'string').map((model) => ({ provider, model }));
  });
  const used = reading(environment, (db) => db.prepare(`
    SELECT DISTINCT billing_provider AS provider, model FROM sessions WHERE model != '' AND billing_provider NOT IN ('', 'custom') ORDER BY provider, model`).all() as unknown as typeof told) ?? [];
  // It has another name where it is chosen.
  const all = [...told, ...modelsSetUp(homeOf(environment)), ...used].map(({ provider, model }) => ({ provider: provider === 'ollama' ? 'custom:ollama' : provider, model }));
  return [...new Map(all.map((one) => [`${one.provider}:${one.model}`, one])).values()];
}

/** All tokens of a chat up to now, with those of Hermes' own helpers: it counts them for each session, and for no turn. */
export function usedSoFar(session: string, environment: NodeJS.ProcessEnv): Used | null {
  const parts = reading(environment, (db) => partsOf(sessionsIn(db), session, true));
  if (!parts?.length) return null;
  const sum = (name: 'input' | 'output' | 'cacheRead' | 'cacheWritten') => parts.reduce((all, part) => all + part[name], 0);
  return { input: sum('input'), output: sum('output'), cacheRead: sum('cacheRead'), cacheWritten: sum('cacheWritten') };
}

// ---- What was said

interface Message {
  id: number; role: string; content: string | null; beside: string | null; callId: string | null; calls: string | null; at: number; thought: string | null; kind: string | null; more: string | null; isSummary: number; uid: string | null;
}

/** Compacting puts the old rows away and copies those that stay, under the same `message_uid`. What was undone is neither active nor compacted. */
function messagesIn(db: DatabaseSync, parts: readonly Session[]): Message[] {
  const rows = db.prepare(`
    SELECT id, role, content, api_content AS beside, tool_call_id AS callId, tool_calls AS calls, timestamp * 1000 AS at, COALESCE(reasoning_content, reasoning) AS thought,
      display_kind AS kind, display_metadata AS more, _compressed_summary AS isSummary, message_uid AS uid
    FROM messages WHERE session_id IN (SELECT value FROM json_each(?)) AND (active = 1 OR compacted = 1) ORDER BY id`).all(idsOf(parts)) as unknown as Message[];
  const seen = new Set<string>();
  return rows.filter(({ uid }) => uid === null || (!seen.has(uid) && seen.add(uid)));
}

const jsonOf = (text: string | null): unknown => {
  try { return JSON.parse(text ?? ''); } catch { return null; }
};
const listOf = (value: unknown): Fields[] => (Array.isArray(value) ? value.map(fieldsOf) : []);

/** What stands behind a skill that lies in a folder, and what may follow it. */
const endOfSkill = /then run them with the terminal tool using the absolute path\.(?:\n\n\[Skill (?:config \([\s\S]*?\n\]|setup note: [\s\S]*?\])|\n\n\[This skill has supporting files[\s\S]*?\/scripts\/foo\.js`\)\.)*/g;
/**
 * Whoever types "/name" sends the whole skill with it, in a frame of Hermes' own. A skill may have the marks of that frame in its text, and so may the
 * words of the person. Several at once have those words before the skills, a single one behind.
 */
function typed(text: string): string {
  const [, name, many] = /^\[IMPORTANT: The user has invoked the "([^"]*)" (?:(stacked skill bundle|skill bundle), |skill, )?/.exec(text) ?? [];
  if (!name) return text;
  let words = '';
  if (many) {
    const [header = ''] = text.split(many === 'skill bundle' ? `\n\n[Loaded as part of the "${name}" skill bundle.]` : '\n\n[Loaded as part of the stacked skill invocation "');
    words = header.split('\n\nUser instruction: ').slice(1).join('\n\nUser instruction: ');
  } else {
    const mark = '\n\nThe user has provided the following instruction alongside the skill invocation: ';
    const ends = [...text.matchAll(endOfSkill)].map((found) => found.index + found[0].length);
    const at = ends.length ? ends.find((end) => text.startsWith(mark, end)) : text.lastIndexOf(mark);
    words = at === undefined || at < 0 ? '' : text.slice(at + mark.length).replace(/\n\n\[Runtime note: [^\n]*\]$/, '');
  }
  // It is called by its name there, and was typed as Hermes makes an order of that.
  const order = name.toLowerCase().replace(/[ _]/g, '-').replace(/[^a-z\d-]/g, '').replace(/-+/g, '-').replace(/^-|-$/g, '');
  return [name.startsWith('/') ? name : `/${order || name}`, words.trim()].filter(Boolean).join(' ');
}
const steered = (text: string | null) => /\[OUT-OF-BAND USER MESSAGE[^\n]*?\]?\n([\s\S]*?)\[\/OUT-OF-BAND USER MESSAGE\]/.exec(text ?? '')?.[1]?.trim();

/** The words of a message, and its pictures. One with more than words is JSON behind a mark. */
function saidIn({ content, beside, kind }: Pick<Message, 'content' | 'beside' | 'kind'>): Pick<Outgoing, 'text' | 'files'> {
  if (kind === 'steer') return { text: steered(content) ?? steered(beside) ?? content ?? '', files: [] };
  if (!content?.startsWith('\0json:')) return { text: typed(content ?? ''), files: [] };
  const parts = listOf(jsonOf(content.slice('\0json:'.length)));
  const files = parts.flatMap((part) => {
    const [, mime, data] = /^data:([\w./+-]+);base64,(.+)$/.exec(String(fieldsOf(part.image_url).url ?? '')) ?? [];
    return mime && data ? [inline(mime, data)] : [];
  });
  return { text: typed(parts.flatMap(({ text }) => (typeof text === 'string' ? [text] : [])).join('\n')), files };
}

/** Room for all rows that one message makes, so that each has a place of its own in every reading. */
const apart = 1_000;

export async function* hermesPast(session: string, environment: NodeJS.ProcessEnv): AsyncGenerator<{ at: number; place: number; happening: Happening }> {
  const found = reading(environment, (db) => {
    const parts = partsOf(sessionsIn(db), session);
    // In this order: a turn that ends between the two still counts as running, and is read again.
    return parts.length ? { left: turnsIn(db)(parts), messages: messagesIn(db, parts) } : null;
  });
  if (!found) throw trouble('gone', 'The file of this chat is gone.');
  /** How the open turn ends; null: none is open. */
  let end: Extract<Happening, { type: 'over' }> | null = null;
  let [at, place] = [0, 0];
  const tell = (happening: Happening) => ({ at, place, happening });
  const update = (one: object) => tell({ type: 'update', update: one as SessionUpdate, at });
  for (const message of found.messages) {
    // Where the turn before ended nobody says: it is where the person speaks again.
    const begins = message.role === 'user' && !message.isSummary && (message.kind === null || message.kind === 'content_refused');
    if (begins && end) yield tell(end);
    [at, place] = [Math.round(message.at), message.id * apart];
    if (message.isSummary) yield update({ sessionUpdate: 'compaction_update', status: 'completed', summary: [{ type: 'text', text: message.content ?? '' }] });
    else if (message.role === 'user' && (begins || message.kind === 'steer')) {
      const person = { id: message.uid ?? `${session}-m${message.id}`, ...saidIn(message) };
      yield tell(begins || !end ? { type: 'begin', person } : { type: 'person', message: person });
      end = { type: 'over', how: 'done' };
      const { notice } = fieldsOf(fieldsOf(jsonOf(message.more)).content_refused);
      if (typeof notice === 'string') yield tell({ type: 'aside', aside: { type: 'said', key: 'refused', level: 'warning', text: notice }, at });
    } else if (message.role === 'assistant' && message.kind === 'failed_turn') end = { type: 'over', how: 'failed', error: { code: 'agent-error', text: message.content ?? '' } };
    else if (message.role === 'assistant' && message.kind === null) {
      end ??= { type: 'over', how: 'done' };
      const words = (sessionUpdate: string, text: string) => update({ sessionUpdate, messageId: String(message.id), content: { type: 'text', text } });
      if (message.thought) yield words('agent_thought_chunk', message.thought);
      const { text } = saidIn({ ...message, kind: null });
      if (text && !receipts.test(text)) yield words('agent_message_chunk', text);
      for (const { id, function: called } of listOf(jsonOf(message.calls))) {
        const { name, arguments: args } = fieldsOf(called);
        yield update({ sessionUpdate: 'tool_call', toolCallId: String(id), status: 'in_progress', ...calledWith(String(name), fieldsOf(typeof args === 'string' ? jsonOf(args) : args)) });
      }
    } else if (message.role === 'tool' && message.callId) yield update({ sessionUpdate: 'tool_call_update', toolCallId: message.callId, ...answeredWith(saidIn({ ...message, kind: null }).text) });
  }
  if (end && found.left !== 'running') yield tell(found.left === 'lost' ? { type: 'over', how: 'stopped' } : end);
}

// ---- The list

/** By which of its own programs a person can have begun a chat. The others are bots, tasks by the clock and runs of a program. */
const byPerson = new Set(['acp', 'cli', 'tui', 'gui', 'desktop']);

function chatsIn(db: DatabaseSync): (parts: Session[]) => OutsideChat {
  const openerOf = db.prepare(`
    SELECT content, api_content AS beside, display_kind AS kind FROM messages
    WHERE session_id = ? AND (active = 1 OR compacted = 1) AND role = 'user' AND _compressed_summary = 0 AND display_kind IS NULL ORDER BY id LIMIT 1`);
  const lastOf = db.prepare('SELECT MAX(id) AS id FROM messages WHERE session_id = ?');
  return (parts) => {
    const [first] = parts as [Session];
    const title = parts.findLast((part) => part.title)?.title ?? null;
    const opener = title ? undefined : (openerOf.get(first.id) as unknown as Pick<Message, 'content' | 'beside' | 'kind'> | undefined);
    const last = Math.max(0, ...parts.map(({ id }) => Number(lastOf.get(id)!.id)));
    return {
      agentSession: first.id, folder: first.cwd ?? '', title: title ?? ((opener && saidIn(opener).text.trim().slice(0, 500)) || null), named: title !== null,
      // One file holds them all, so nothing can be told from it about one.
      file: '', size: (last + 1) * apart, createdAt: Math.round(first.began * 1000), changedAt: Math.round(Math.max(...parts.map(({ changed }) => changed)) * 1000),
    };
  };
}

export const hermesFiles: NonNullable<Profile['files']> = {
  /** All of them each time: one that is not told counts as gone, for there is no file of it to look for. */
  async *outsideChats(_since, environment) {
    yield* reading(environment, (db) => {
      const [sessions, chatOf] = [allSessionsIn(db), chatsIn(db)];
      return sessions.all.flatMap((one) => {
        const parent = one.parent === null ? undefined : sessions.get(one.parent);
        // The mark of a helper stays when its chat is branched or deleted. A chat begun anew can have it by mistake. Older ones have no mark, only a parent.
        const isHelpers = one.reset ? false : one.delegated !== null || (one.parent !== null && !one.branched && parent?.ended !== 'branched');
        if (!byPerson.has(one.source) || one.away || !one.cwd || isHelpers || goesOnWith(parent, one)) return [];
        const parts = partsOf(sessions, one.id);
        return parts.some(({ messages }) => messages > 0) ? [chatOf(parts)] : [];
      });
    }) ?? [];
  },
  outsideChat: async (session, environment) => reading(environment, (db) => {
    const parts = partsOf(sessionsIn(db), session);
    return parts.length ? chatsIn(db)(parts) : null;
  }),
  outsideFolders: (environment) => [homeOf(environment)],
  /** One service does the work of all windows, so two never write at once. Only `maybe`: after it died, a turn stands there as running until it is started again. */
  openOutside: async (chats, environment) => reading(environment, (db) => {
    const [sessions, turnOf] = [allSessionsIn(db), turnsIn(db)];
    return new Map(chats.flatMap(({ agentSession }) => (turnOf(partsOf(sessions, agentSession)) === 'running' ? [[agentSession, 'maybe' as const]] : [])));
  }) ?? new Map(),
};
