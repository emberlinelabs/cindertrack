import { execFile } from 'node:child_process';
import { readFile, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

import type { AgentEvent, Attachment } from '../../protocol/events.ts';
import { inline } from '../pictures.ts';
import { changedSince, grownLately, linesAhead, namesIn, openBytes, readingOf, unlessGone, type Bytes, type Fields, type Line, type Telling, type Walk } from '../chat-files.ts';
import type { Adapter, OutsideChat } from '../contract.ts';
import { fresh, gone, read, type State } from './events.ts';
import type { KeepPicture } from './items.ts';
import { pictureKeeper } from './pictures.ts';

/**
 * Chats begun in Codex' own programs, read from its files. `codex app-server` could list and read them as well, but its mere start writes
 * databases and fetches plugins, and for a thread its own index lacks it answers with an empty chat.
 */

const homeOf = (environment: NodeJS.ProcessEnv) => environment.CODEX_HOME || path.join(environment.HOME || homedir(), '.codex');
const packed = '.zst';

/** `sessions/<year>/<month>/<day>/rollout-<time>-<id>.jsonl`; for a moment a chat can lie there packed and unpacked. */
async function filesIn(sessions: string): Promise<string[]> {
  let folders = [sessions];
  for (let depth = 0; depth < 3; depth++) {
    folders = (await Promise.all(folders.map(async (folder) => (await namesIn(folder)).filter((name) => /^\d+$/.test(name)).map((name) => path.join(folder, name))))).flat();
  }
  const files = (await Promise.all(folders.map(async (folder) => (await namesIn(folder)).map((name) => path.join(folder, name))))).flat();
  const all = new Set(files);
  return files.filter((file) => /rollout-[^/\\]*\.jsonl(\.zst)?$/.test(file) && !(file.endsWith(packed) && all.has(file.slice(0, -packed.length))));
}

/** The names Codex gave. The last line for a chat is the newest. */
async function namesOf(home: string): Promise<{ names: Map<string, string>; changedAt: number }> {
  const file = path.join(home, 'session_index.jsonl');
  const names = new Map<string, string>();
  const known = await unlessGone(stat(file));
  if (!known) return { names, changedAt: 0 };
  for (const text of (await readFile(file, 'utf8')).split('\n')) {
    try {
      const { id, thread_name: name } = JSON.parse(text);
      if (typeof id === 'string' && typeof name === 'string' && name) names.set(id, name);
    } catch { /* Empty, or half written. */ }
  }
  return { names, changedAt: known.mtimeMs };
}

async function* outsideChats(since: number, environment: NodeJS.ProcessEnv): AsyncGenerator<OutsideChat> {
  const home = homeOf(environment);
  const { names, changedAt } = await namesOf(home);
  for (const file of await filesIn(path.join(home, 'sessions'))) {
    const id = /-([\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12})\.jsonl/.exec(file)?.[1];
    // A new name stands in the index alone.
    const isNamedAnew = changedAt >= since && id !== undefined && names.has(id);
    const chat = (isNamedAnew || (await changedSince(file, since))) && (await unlessGone(chatIn(file, names)));
    if (chat) yield chat;
  }
}

async function outsideChat(session: string, environment: NodeJS.ProcessEnv): Promise<OutsideChat | null> {
  const home = homeOf(environment);
  const archive = path.join(home, 'archived_sessions');
  const files = [...(await filesIn(path.join(home, 'sessions'))), ...(await namesIn(archive)).map((name) => path.join(archive, name))];
  const file = files.find((one) => /-([\da-f-]{36})\.jsonl(\.zst)?$/.exec(one)?.[1] === session);
  return file ? unlessGone(chatIn(file, (await namesOf(home)).names, true)) : null;
}

const mostAhead = 2 * 1024 * 1024;

/** `isAsked`: this very chat is wanted, whatever it is. */
async function chatIn(file: string, names: Map<string, string>, isAsked = false): Promise<OutsideChat | null> {
  const bytes = await openBytes(file, mostAhead);
  try {
    let meta: Fields | undefined;
    let first: string | undefined;
    for await (const { value } of linesAhead(bytes, mostAhead)) {
      const { payload } = value;
      if (!meta) {
        // Helpers, reviews, foldings and the judge's checks say so in `source`, and `codex exec` was asked once by a program.
        if (value.type !== 'session_meta' || typeof payload?.id !== 'string' || typeof payload.cwd !== 'string') return null;
        if (!isAsked && ((typeof payload.source === 'object' && payload.source !== null) || payload.source === 'exec')) return null;
        meta = payload;
      }
      if (!isPersons(value)) continue;
      first = textOf(payload.item?.content ?? [{ text: payload.message }]);
      break;
    }
    if (!meta || (!isAsked && first === undefined && bytes.isWhole && bytes.size <= mostAhead)) return null;
    const name = names.get(meta.id);
    return {
      agentSession: meta.id, folder: meta.cwd, title: name ?? (first?.trim().slice(0, 500) || null), named: name !== undefined, file,
      size: (await stat(file)).size,
      createdAt: Date.parse(meta.timestamp) || bytes.changedAt, changedAt: bytes.changedAt,
    };
  } finally {
    await bytes.close();
  }
}

/** One that Codex knows as open is held open by it. The rest can only be guessed. */
async function openOutside(chats: Pick<OutsideChat, 'agentSession' | 'file'>[]): Promise<Map<string, 'open' | 'maybe'>> {
  const found = await grownLately(chats);
  if (chats.length === 0) return found;
  // shortcut: without `lsof`, as on Windows, only the guess is left.
  const { stdout } = await promisify(execFile)('lsof', ['-nPwa', '-c', 'codex', '-Fn'], { timeout: 5_000, maxBuffer: 16 * 1024 * 1024 }).catch((error) => ({ stdout: String(error.stdout ?? '') }));
  if (!stdout) return found;
  const held = stdout.split('\n').filter((line) => line.includes('.jsonl'));
  for (const { agentSession } of chats) if (held.some((line) => line.includes(agentSession))) found.set(agentSession, 'open');
  return found;
}

// ---- The course

const isNews = ({ type, payload }: Fields, kind: string) => type === 'event_msg' && payload?.type === kind;
const isPersons = (value: Fields) => isNews(value, 'user_message') || (isNews(value, 'item_completed') && value.payload.item?.type === 'UserMessage');
const textOf = (content: unknown) => (Array.isArray(content) ? content.flatMap((part) => (typeof part?.text === 'string' ? [part.text] : [])).join('\n') : '');

const inData = (address: unknown): Attachment | null => {
  const [, mime, data] = /^data:(image\/[\w.+-]+);base64,(.+)$/s.exec(String(address)) ?? [];
  return mime && data ? inline(mime, data) : null;
};
/** What the model was sent stands before the message itself, with every picture as bytes; the message often names a file that is long gone. */
const picturesIn = ({ type, payload }: Fields): Attachment[] =>
  type === 'response_item' && payload?.role === 'user' && Array.isArray(payload.content) ? payload.content.flatMap((part: Fields) => inData(part?.image_url) ?? []) : [];

/** The file goes straight on; only turns that were taken back still stand in it. */
function walk(): Walk {
  let back = 0;
  const found: Walk = {
    lines: [],
    take(line) {
      const { value } = line;
      if (isNews(value, 'thread_rolled_back')) back += Number(value.payload.num_turns) || 0;
      else if (back > 0) back -= Number(isNews(value, 'task_started'));
      else if (value.type === 'event_msg' || value.type === 'turn_context' || picturesIn(value).length > 0) {
        found.lines.push(line);
        return true;
      }
      return false;
    },
    isWhole: () => back === 0,
  };
  return found;
}

const camel = (name: string) => name.replace(/_(\w)/g, (_, letter: string) => letter.toUpperCase());
const camelled = (fields: Fields): Fields => Object.fromEntries(Object.entries(fields).map(([name, value]) => [camel(name), value]));

/** The file writes an item in other letters than app-server tells it. */
function itemOf(saved: Fields): Fields & { id: string } {
  const item = camelled(saved);
  const type = String(saved.type);
  item.type = type[0]!.toLowerCase() + type.slice(1);
  if (typeof item.status === 'string') item.status = camel(item.status);
  if (typeof item.kind === 'string') item.kind = camel(item.kind);
  switch (type) {
    case 'AgentMessage':
      item.text = textOf(saved.content);
      break;
    case 'Reasoning':
      [item.summary, item.content] = [saved.summary_text, saved.raw_content];
      break;
    case 'CommandExecution': {
      const words: string[] = Array.isArray(saved.command) ? saved.command : [String(saved.command)];
      item.command = words.length === 3 && /^-l?c$/.test(words[1]!) ? words[2] : words.join(' ');
      break;
    }
    case 'FileChange':
      item.changes = Object.entries<Fields>(saved.changes ?? {}).map(([place, change]) => ({
        path: place, kind: { type: change.type, move_path: change.move_path }, diff: change.unified_diff ?? change.content ?? '',
      }));
      break;
    case 'CollabAgentToolCall':
      item.tool = camel(String(saved.tool));
      break;
    case 'Extension':
      item.type = saved.kind === 'web.search' ? 'webSearch' : saved.kind;
      break;
  }
  if (item.type === 'webSearch') {
    item.query ??= '';
    if (item.action?.type) item.action = { ...item.action, type: camel(item.action.type) };
  }
  return item as Fields & { id: string };
}

function tell(chat: OutsideChat): Telling {
  const pictures = pictureKeeper({}, chat.agentSession);
  // Only pictures that lie on the disk already: looking at a chat writes nothing.
  const keepPicture: KeepPicture = (from) => ('path' in from ? pictures(from) : null);
  let state: State = fresh(chat.agentSession, null);
  let trouble: { message: string; codexErrorInfo?: unknown } | null = null;
  /** The bytes of the pictures that come with the next message. */
  let waiting: Attachment[] = [];
  let now = 0;

  const step = ({ state: next, events }: { state: State; events: AgentEvent[] }) => {
    state = next;
    return events;
  };
  const hear = (method: string, params: object) => step(read(state, { method, params }, { now, alive: new Set(), keepPicture }));
  const begin = (id: string): AgentEvent[] => {
    state = { ...state, awaits: { kind: 'message' } };
    return hear('turn/started', { turn: { id } });
  };
  /** Ends what nobody has told the end of. */
  const leave = (how: 'done' | 'lost') =>
    step(gone(state, 'failed')).map((event): AgentEvent => (event.type === 'turn-over' ? { type: 'turn-over', turnId: event.turnId, how } : event));
  const over = (status: string) => {
    const error = trouble;
    trouble = null;
    return state.turn ? hear('turn/completed', { turn: { id: state.turn.id, status: error ? 'failed' : status, error } }) : [];
  };
  const item = (saved: Fields): AgentEvent[] => {
    if (typeof saved?.id !== 'string') return [];
    const one = itemOf(saved);
    if (one.type === 'userMessage') {
      const parts: Fields[] = (saved.content ?? []).filter((part: Fields) => part?.path !== undefined || part?.image_url !== undefined || part?.url !== undefined);
      const found = parts.map((part) => {
        const bytes = waiting.shift();
        return inData(part.image_url ?? part.url) ?? bytes ?? (typeof part.path === 'string' ? keepPicture({ id: one.id, path: part.path }) : null) ?? '[image]';
      });
      const text = [textOf(saved.content), ...found.filter((one) => typeof one === 'string')].filter(Boolean).join('\n');
      state = { ...state, sent: { [one.id]: { id: one.id, text, files: found.filter((one) => typeof one !== 'string') } } };
      one.clientId = one.id;
    }
    return hear('item/completed', { item: one });
  };

  return {
    take({ place, value }) {
      now = Date.parse(value.timestamp) || now;
      const { type, payload } = value;
      if (type === 'turn_context') {
        state = { ...state, model: payload?.model ?? state.model };
        return [];
      }
      if (type === 'response_item') {
        waiting = picturesIn(value);
        return [];
      }
      const events = [];
      // A part that begins in the middle of a turn.
      if (['item_completed', 'user_message', 'agent_message'].includes(payload?.type) && !state.turn) events.push(...begin(`${payload.turn_id ?? 'turn'}/${place}`));
      switch (payload?.type) {
        case 'task_started':
          waiting = [];
          return [...(state.turn ? leave('lost') : []), ...begin(payload.turn_id ?? `turn/${place}`)];
        case 'task_complete':
          return over('completed');
        case 'turn_aborted':
          return over('interrupted');
        case 'error':
          trouble = { message: String(payload.message), codexErrorInfo: payload.codex_error_info };
          return [];
        case 'item_completed':
          return [...events, ...item(payload.item)];
        // shortcut: of a Codex that did not write items yet only the words are shown, until such a file turns up.
        case 'user_message':
        case 'agent_message': {
          const pictures = [
            ...(payload.images ?? []).map((image_url: unknown) => ({ type: 'image', image_url })), ...(payload.local_images ?? []).map((path: unknown) => ({ type: 'local_image', path })),
          ];
          const content = [{ type: 'text', text: String(payload.message) }, ...pictures];
          return [...events, ...item({ type: payload.type === 'user_message' ? 'UserMessage' : 'AgentMessage', id: `line-${place}`, content })];
        }
        case 'token_count': {
          const { total_token_usage: total, last_token_usage: last, model_context_window: modelContextWindow } = payload.info ?? {};
          return total && last ? hear('thread/tokenUsage/updated', { tokenUsage: { total: camelled(total), last: camelled(last), modelContextWindow } }) : [];
        }
        default:
          return [];
      }
    },
    end: (how) => (how === 'lives' ? [] : leave(how === 'goesOn' ? 'done' : 'lost')),
  };
}

/** While Codex packs or unpacks an old chat its file has the other name. */
async function openEither({ file }: OutsideChat): Promise<Bytes> {
  return (await unlessGone(openBytes(file))) ?? openBytes(file.endsWith(packed) ? file.slice(0, -packed.length) : file + packed);
}

export const outside: Required<Pick<Adapter, 'outsideChats' | 'outsideChat' | 'outsideFolders' | 'openOutside' | 'readOutside' | 'outsidePage'>> = {
  outsideChats,
  outsideChat,
  outsideFolders: (environment) => [path.join(homeOf(environment), 'sessions')],
  openOutside,
  ...readingOf({
    open: openEither,
    walk,
    begins: ({ value }) => isNews(value, 'task_started'),
    timeOf: ({ value }: Line) => Date.parse(value.timestamp) || 0,
    tell,
  }),
};
