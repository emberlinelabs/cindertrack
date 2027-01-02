import { execFile } from 'node:child_process';
import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { promisify, stripVTControlCharacters } from 'node:util';

import type { Outgoing } from '../../protocol/commands.ts';
import type { AgentEvent, Attachment } from '../../protocol/events.ts';
import { changedSince, grownLately, linesAhead, linesBack, namesIn, openBytes, readingOf, unlessGone, type Bytes, type Fields, type Line, type Telling, type Walk } from '../chat-files.ts';
import type { Adapter, OutsideChat } from '../contract.ts';
import { inline } from '../pictures.ts';
import { signal } from '../processes.ts';
import { isFields, outputOf } from './acts.ts';
import { close } from './calls.ts';
import { newCourse, type Heard, type Tokens } from './course.ts';
import { isCopy, isSummary } from './cut.ts';
import { read } from './events.ts';
import { tokensOf } from './tokens.ts';

/** Chats begun in Claude's own programs, read from the files in which Claude keeps them. */

export const homeOf = (environment: NodeJS.ProcessEnv) => environment.CLAUDE_CONFIG_DIR || path.join(environment.HOME ?? environment.USERPROFILE ?? '', '.claude');
const projectsOf = (environment: NodeJS.ProcessEnv) => path.join(homeOf(environment), 'projects');

// ---- What a line is

export const blocksOf = ({ message }: Fields): Fields[] => {
  const content = isFields(message) ? message.content : undefined;
  if (typeof content === 'string') return [{ type: 'text', text: content }];
  return Array.isArray(content) ? content.filter(isFields) : [];
};
export const resultsOf = (value: Fields): string[] =>
  value.type === 'user' ? blocksOf(value).flatMap((block) => (block.type === 'tool_result' ? [String(block.tool_use_id)] : [])) : [];

const pictureIn = ({ type, source }: Fields): Attachment | null =>
  type === 'image' && isFields(source) && source.type === 'base64' && typeof source.data === 'string' ? inline(String(source.media_type), source.data) : null;
const picturesOf = (value: Fields): Attachment[] => blocksOf(value).flatMap((block) => pictureIn(block) ?? []);

/** What a person wrote, without what programs put around it. What is no text is named, but for the pictures where they are shown. */
function wordsOf(value: Fields, showsPictures = false): string {
  return blocksOf(value)
    .map((block) => (block.type === 'text' ? String(block.text) : isFields(block.source) && !(showsPictures && pictureIn(block)) ? `[${block.source.media_type ?? block.type}]` : ''))
    .join('\n')
    .replace(/<(system-reminder|ide_\w+)>[\s\S]*?<\/\1>/g, '')
    .replace(/<pasted_content\b[^>]*>([\s\S]*?)<\/pasted_content>/g, '$1')
    .trim();
}

type Said = { kind: 'words' | 'command'; text: string } | { kind: 'printed' | 'stopped' | 'woken' };

/** What a line of the "user" is, or null when nobody said it. */
function saidIn(value: Fields): Said | null {
  if (value.type !== 'user' || value.isMeta === true || isSummary(value) || value.isSidechain === true || resultsOf(value).length > 0) return null;
  const text = wordsOf(value);
  if (isFields(value.origin) && value.origin.kind !== 'human') return { kind: 'woken' };
  if (text.startsWith('<task-notification>')) return { kind: 'woken' };
  if (/^\[Request interrupted by user[^\]]*\]$/.test(text)) return { kind: 'stopped' };
  if (text.startsWith('<local-command-')) return { kind: 'printed' };
  if (!text || /^(Caveat:|Base directory for this skill:)/.test(text)) return null;
  const command = /^(?:<command-message>[\s\S]*?<\/command-message>\s*)?<command-name>([\s\S]*?)<\/command-name>/.exec(text)?.[1];
  if (command === undefined) return { kind: 'words', text };
  const given = /<command-args>([\s\S]*?)<\/command-args>/.exec(text)?.[1] ?? '';
  return { kind: 'command', text: `${command.startsWith('/') ? '' : '/'}${command} ${given}`.trim() };
}

const isAnswer = (value: Fields) =>
  value.type === 'assistant' && value.isSidechain !== true && isFields(value.message) && value.message.model !== '<synthetic>';
const timeOf = ({ value }: Line) => Date.parse(value.timestamp) || 0;

// ---- The list

async function* outsideChats(since: number, environment: NodeJS.ProcessEnv): AsyncGenerator<OutsideChat> {
  const projects = projectsOf(environment);
  for (const project of await namesIn(projects)) {
    // Only what lies in the folder itself: below it are the files of helpers and of long outputs.
    for (const name of await namesIn(path.join(projects, project))) {
      if (!name.endsWith('.jsonl')) continue;
      const file = path.join(projects, project, name);
      const chat = (await changedSince(file, since)) && (await unlessGone(chatIn(file)));
      if (chat) yield chat;
    }
  }
}

async function outsideChat(session: string, environment: NodeJS.ProcessEnv): Promise<OutsideChat | null> {
  if (!/^[\w-]+$/.test(session)) return null;
  const files = (await namesIn(projectsOf(environment))).map((project) => path.join(projectsOf(environment), project, `${session}.jsonl`));
  const known = await Promise.all(files.map(async (file) => ({ file, changedAt: (await unlessGone(stat(file)))?.mtimeMs ?? 0 })));
  // The copy of a chat that went on in another folder may have stayed behind.
  const newest = known.reduce((a, b) => (b.changedAt > a.changedAt ? b : a), { file: '', changedAt: 0 });
  return newest.file ? unlessGone(chatIn(newest.file, true)) : null;
}

const mostAhead = 2 * 1024 * 1024;

/** `isAsked`: this very chat is wanted, whatever it is. */
async function chatIn(file: string, isAsked = false): Promise<OutsideChat | null> {
  const bytes = await openBytes(file);
  try {
    let folder: string | undefined;
    let createdAt = 0;
    let first: string | undefined;
    let command: string | undefined;
    for await (const line of linesAhead(bytes, mostAhead)) {
      const { value } = line;
      createdAt ||= timeOf(line);
      if (folder === undefined && typeof value.cwd === 'string' && value.sessionId) {
        folder = value.cwd;
        // `claude -p`: a program asked once and has gone on.
        if (value.entrypoint === 'sdk-cli' && !isAsked) return null;
      }
      const said = saidIn(value);
      if (said?.kind === 'words') first = said.text;
      else if (said?.kind === 'command') command = said.text;
      else if (said?.kind === 'printed') command = undefined;
      // A command that Claude answers is a message.
      else if (command !== undefined && isAnswer(value)) first = command;
      if (first !== undefined && folder !== undefined) break;
    }
    if (!isAsked && (folder === undefined || (first === undefined && bytes.size <= mostAhead))) return null;
    const { name, saidAt } = await endOf(bytes);
    const words = first?.replace(/\[image\/[\w+-]+\]/g, '').trim().slice(0, 500);
    return {
      agentSession: path.basename(file, '.jsonl'), folder: folder ?? '', title: name ?? (words || null), named: name !== undefined, file,
      size: bytes.size, createdAt: createdAt || bytes.changedAt, changedAt: saidAt ?? bytes.changedAt,
    };
  } finally {
    await bytes.close();
  }
}

const windows = [64 * 1024, 512 * 1024, 4 * 1024 * 1024];
/** The name a person gave stands right before Claude's own. */
const besides = 4 * 1024;

/** The newest names and the time of the last message. Claude writes more behind it when it ends, so the file's own time says nothing. */
async function endOf(bytes: Bytes): Promise<{ name?: string; saidAt?: number }> {
  const found: { given?: string; own?: string; saidAt?: number } = {};
  let ownAt = 0;
  const look = async (from: number, to: number) => {
    const only = (raw: Buffer) =>
      raw.length < besides && raw.includes('-title"') ? true : found.saidAt === undefined && (raw.includes('"type":"user"') || raw.includes('"type":"assistant"'));
    for await (const line of linesBack(bytes, to, { least: from, only })) {
      const { value } = line;
      if (value.type === 'custom-title') found.given ??= value.customTitle || undefined;
      if (value.type === 'ai-title' && found.own === undefined) [found.own, ownAt] = [value.aiTitle || undefined, line.place];
      if ((value.type === 'user' || value.type === 'assistant') && value.isSidechain !== true) found.saidAt ??= timeOf(line) || undefined;
      if (found.given !== undefined && found.saidAt !== undefined) return;
    }
  };
  for (const size of windows) {
    const from = Math.max(0, bytes.size - size);
    await look(from, bytes.size);
    if (from === 0 || (found.saidAt !== undefined && (found.given !== undefined || (found.own !== undefined && ownAt - from >= besides)))) break;
  }
  if (found.given === undefined && found.own === undefined && bytes.size > windows.at(-1)!) {
    await look(0, Math.min(mostAhead, bytes.size - windows.at(-1)!));
  }
  return { name: found.given ?? found.own, saidAt: found.saidAt };
}

// ---- Who has it open

/** Each running Claude names its session in a file of its own. It counts also while it rests: it writes its last lines when it ends. */
async function openOutside(chats: Pick<OutsideChat, 'agentSession' | 'file'>[], environment: NodeJS.ProcessEnv): Promise<Map<string, 'open' | 'maybe'>> {
  const folder = path.join(homeOf(environment), 'sessions');
  const names = await readdir(folder).catch(() => null);
  // An older Claude does not say it.
  if (!names) return grownLately(chats);
  const found = new Map<string, 'open' | 'maybe'>();
  // Beside them lie keys, which are nobody's business.
  for (const name of names.filter((one) => /^\d+\.json$/.test(one))) {
    try {
      const { pid, sessionId, procStart } = JSON.parse(await readFile(path.join(folder, name), 'utf8'));
      if (chats.some((chat) => chat.agentSession === sessionId) && (await lives(pid, procStart))) found.set(sessionId, 'open');
    } catch { /* Just being written, or gone. */ }
  }
  return found;
}

/** After a crash the file stays, and its number may be another program's by now. */
async function lives(pid: number, began: unknown): Promise<boolean> {
  if (!signal(pid, 0)) return false;
  if (typeof began !== 'string' || process.platform === 'win32') return true;
  const environment = { ...process.env, LC_ALL: 'C', TZ: 'UTC' };
  const { stdout } = await promisify(execFile)('ps', ['-o', 'lstart=', '-p', String(pid)], { env: environment }).catch(() => ({ stdout: '' }));
  const [is, was] = [stdout, began].map((time) => Date.parse(`${time.trim()} UTC`));
  return !is || !was || Math.abs(is - was) < 2_000;
}

// ---- The course

const parentOf = (value: Fields): string | null => value.parentUuid ?? value.logicalParentUuid ?? null;

/** The line it hangs on; empty: it is a beginning. */
const placeOf = (value: Fields): string => parentOf(value) ?? '';
/** The next line up the chain; null: none. What was folded still stands before the mark, also when that does not say where. */
const nextUp = (value: Fields): string | null | undefined => parentOf(value) ?? (value.subtype === 'compact_boundary' ? undefined : null);
/** What the person wrote themselves in this line. */
function ownWords(value: Fields): string | undefined {
  const said = saidIn(value);
  return said?.kind === 'words' || said?.kind === 'command' ? said.text : undefined;
}

/** shortcut: a branch longer than this that a person left is shown all the same, until somebody goes back over that much at once. */
const longestDoubt = 32 * 1024 * 1024;

/**
 * The lines hang together by `parentUuid`. The chat is the chain that ends where Claude would go on, and all that hangs on it: tools that ran
 * side by side, and what stands before a line that Claude hung on an older one. Only where the person wrote two different messages after the
 * same line did they go back, or write in two programs at once; there one counts, and what followed the others is left out.
 */
function walk(after: Line | null): Walk {
  let wanted = after ? nextUp(after.value) : undefined;
  let isAtEnd = !after;
  /** The chain was followed line by line so far. */
  let hasChain = true;
  /** The oldest line of the chain so far, and the last place where nothing was in doubt. */
  let [chainAt, clearAt] = [after?.place ?? Infinity, Infinity];
  const kept = new Set<string>(after ? [after.value.uuid] : []);
  /** Lines of which nobody knows yet whether they belong to the chat, by the line they hang on. */
  const doubtful = new Map<string, Line[]>();
  /** By a line: the words of the person after it that count. */
  const counts = new Map<string, string>();
  /** Lines on which a result hangs and that did not come yet. */
  const calls = new Set<string>();

  /** Lines that were written once more, by the line they name, until that one is found further up. Then they go: a branch has only the copies. */
  const copies = new Map<string, Line>();

  /** False: other words of the person count at this place. */
  const isChosen = ({ value }: Line): boolean => {
    const words = ownWords(value);
    if (words === undefined) return true;
    if (!counts.has(placeOf(value))) counts.set(placeOf(value), words);
    return counts.get(placeOf(value)) === words;
  };
  /** Decides about a line and with it about all that hangs on it. */
  function settle(first: Line, belongs: boolean): void {
    const todo = [{ line: first, belongs }];
    for (const one of todo) {
      const { value } = one.line;
      const isRight = isChosen(one.line);
      if (!isRight) apart.push(one.line);
      const isIn = one.belongs && !kept.has(value.uuid) && isRight;
      if (isIn) {
        kept.add(value.uuid);
        found.lines.push(one.line);
        // Shown, and Claude goes on without it.
        if (hasChain && one.line.place !== chainAt && ownWords(value) !== undefined) apart.push(one.line);
        const call = value.sourceToolAssistantUUID ?? value.parentUuid;
        if (resultsOf(value).length > 0 && !kept.has(call)) calls.add(call);
      }
      calls.delete(value.uuid);
      for (const line of doubtful.get(value.uuid) ?? []) todo.push({ line, belongs: isIn });
      doubtful.delete(value.uuid);
    }
  }
  /** What they hang on is not in the file, or too far up: they are shown, for nobody left them that we know of. */
  function giveUp(): void {
    const lines = [...doubtful.values()].flat();
    if (lines.length === 0) return;
    hasChain = false;
    const byId = new Map(lines.map((line) => [line.value.uuid as string, line]));
    if (wanted !== null) {
      // The chain broke off. It goes on with the newest line before it.
      let next = lines.filter(({ place }) => place < chainAt).sort((a, b) => b.place - a.place)[0];
      for (const seen = new Set<Line>(); next && !seen.has(next); next = byId.get(placeOf(next.value))) {
        seen.add(next);
        isChosen(next);
      }
    }
    for (const line of lines) if (!byId.has(placeOf(line.value))) settle(line, true);
    doubtful.clear();
  }

  const apart: Line[] = [];
  const found = {
    lines: [] as Line[],
    apart,
    take(line: Line): boolean {
      const { value, place } = line;
      // Where Claude itself would go on. An older mark says where it once did.
      if (isAtEnd && value.type === 'last-prompt' && typeof value.leafUuid === 'string') wanted ??= value.leafUuid as string;
      if (typeof value.uuid !== 'string' || value.isSidechain === true) return false;
      isAtEnd = false;
      const copy = copies.get(value.uuid);
      copies.delete(value.uuid);
      for (const list of copy ? [found.lines, apart] : []) if (list.includes(copy!)) list.splice(list.indexOf(copy!), 1);
      if (isCopy(value)) copies.set(value.copyOf, line);
      if (kept.has(value.uuid)) return false;
      if (wanted === undefined) wanted = value.uuid as string;
      if (found.isWhole()) clearAt = place;
      const isTooFar = clearAt - place >= longestDoubt;
      if (isTooFar) for (const waiting of [calls, copies]) waiting.clear();

      const on = placeOf(value);
      if (value.uuid === wanted) {
        [wanted, chainAt] = [nextUp(value), place];
        settle(line, true);
        if (wanted === null) {
          for (const other of doubtful.get('') ?? []) settle(other, true);
          doubtful.delete('');
        }
      } else if (counts.has(on) && !isChosen(line)) {
        settle(line, false);
        return false;
      } else if (kept.has(on) || (on === '' && wanted === null)) {
        // Seldom a line stands behind what hangs on it.
        settle(line, true);
      } else doubtful.set(on, [...(doubtful.get(on) ?? []), line]);

      if (isTooFar) {
        giveUp();
        if (place < chainAt) wanted = nextUp(value);
      }
      return kept.has(value.uuid);
    },
    isWhole: () => calls.size === 0 && copies.size === 0 && doubtful.size === 0,
    atBeginning: giveUp,
  };
  if (after) isChosen(after);
  return found;
}

/** The place in an answer of what grows before its line has come. */
const grown = 100;

const begins = ({ value }: Line): boolean => ['words', 'command', 'woken'].includes(saidIn(value)?.kind ?? '');

/** Turn by turn: a line belongs to the turn it hangs on. In the file those of two programs that wrote at once stand mixed. */
function inOrder(lines: Line[]): Line[] {
  /** By a line: where its turn begins. */
  const turns = new Map<string, number>();
  let last = -1;
  const placed = lines.map((line) => {
    const { value, place } = line;
    const turn = begins(line) ? place : (turns.get(placeOf(value)) ?? last);
    if (typeof value.uuid === 'string') turns.set(value.uuid, turn);
    last = turn;
    return { line, turn };
  });
  return placed.sort((a, b) => a.turn - b.turn || a.line.place - b.line.place).map(({ line }) => line);
}

/** Of a chat that is being written while it is told (`terminal-course.ts`). */
export interface Live extends Telling {
  /** Something that no line says. */
  hear(heard: Heard): AgentEvent[];
  /** A piece of an answer whose line has not come. `id` is its own, and no line has it. */
  grows(id: string, add: string): AgentEvent[];
  /** The person has stopped the turn, whether a line says so or not. */
  stop(): void;
  /** Nothing more of the turn comes: it was stopped, or was a command that has printed its answer. */
  readonly isOver: boolean;
  readonly turn: string | null;
  /** What Claude said last. */
  readonly lastText: string;
  /** The files in which it gathers what its commands print, by task. */
  readonly prints: ReadonlyMap<string, string>;
}

/** `own`: the message of the chat that a line of the person is. Null: one of the app, which stands nowhere. Undefined: it was written over there. */
export function telling(chat: Pick<OutsideChat, 'file'>, own: (words: string) => Outgoing | null | undefined = () => undefined): Live {
  const course = newCourse(false);
  let now = 0;
  /** A command that is a message only if Claude answers it. */
  let command: { uuid: string; text: string } | null = null;
  /** The answer whose lines are being read. Each of them has one block and what was used up to there. */
  let reply: { id: string; usage: Fields } | null = null;
  let isStopped = false;
  let isAnswered = false;
  let hasPrinted = false;
  /** The turn that a command of the chat began. */
  let ofCommand = '';
  /** The answer that grows, and those whose line was faster than its pieces. */
  let growing: string | null = null;
  const whole = new Set<string>();
  let lastText = '';
  /** The answer has had nothing but thoughts so far. */
  let isThinking = false;

  const hear = (heard: object) => read(course, heard as Heard, now);
  const settle = (): AgentEvent[] => {
    if (!reply) return [];
    const { usage } = reply;
    reply = null;
    return hear({ type: 'stream_event', uuid: '', parent_tool_use_id: null, event: { type: 'message_delta', delta: {}, usage } });
  };
  /** The file does not say how a turn ended: an answer that is no call of a tool was its last word. */
  const over = (goesOn = false): AgentEvent[] => {
    const events = settle();
    if (course.turn) {
      const { trouble } = course.turn;
      course.turn.spoke = true;
      if (isStopped) events.push(...hear({ type: 'gone', closed: true, error: null }));
      else if (trouble) events.push(...hear({ type: 'result', subtype: 'success', is_error: true, result: '', permission_denials: [], modelUsage: {} }));
      else if (goesOn || isAnswered) events.push(...hear({ type: 'result', subtype: 'success', is_error: false, modelUsage: {} }));
      else events.push(...hear({ type: 'gone', closed: false, error: null }));
    }
    isStopped = isAnswered = hasPrinted = false;
    return events;
  };
  const hand = (uuid: string, text: string, files: Attachment[] = []) => hear({ type: 'handed', uuid, message: { id: uuid, text, files } });

  const printed = (uuid: string, words: string): AgentEvent[] => {
    const text = stripVTControlCharacters(/<local-command-std(?:out|err)>([\s\S]*?)<\/local-command-std(?:out|err)>/.exec(words)?.[1] ?? '').trim();
    return text ? hear({ type: 'system', subtype: 'local_command_output', uuid, content: text }) : [];
  };
  /** A command that Claude's own program answers itself, such as `/context`. Only one that was sent from the chat is a turn of it. */
  function ofProgram({ uuid, content }: Fields): AgentEvent[] {
    const said = saidIn({ type: 'user', message: { content } });
    if (said?.kind === 'command') {
      const message = course.turn ? undefined : own(said.text);
      if (message === undefined) return [];
      ofCommand = uuid;
      return hear({ type: 'handed', uuid, message });
    }
    // One of an earlier command may come late, as when its menu is closed.
    if (said?.kind !== 'printed' || !course.turn || course.turn.id !== ofCommand || course.turn.spoke) return [];
    hasPrinted = true;
    return printed(uuid, String(content));
  }

  /** Calls of a server that went on behind the turn, by task. What they gave stands in the news of their end. */
  const moved = new Map<string, Pick<Extract<AgentEvent, { type: 'act' }>, 'itemId' | 'act'>>();
  const signs: Record<string, string> = { lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' };
  function cameLate(news: string): AgentEvent[] {
    const [, task = '', content] = /<task-id>(\w+)<\/task-id>\s*<status>completed<[^]*?<result>\n?([^]*?)\n?<\/result>/.exec(news) ?? [];
    const its = moved.get(task);
    return its && moved.delete(task) ? [{ type: 'act', ...its, state: 'ok', output: outputOf('', { content: content?.replace(/&(lt|gt|quot|apos|amp);/g, (_, name: string) => signs[name]!) }, undefined) }] : [];
  }

  function user(value: Fields): AgentEvent[] {
    if (resultsOf(value).length > 0) {
      isAnswered = false;
      for (const { tool_use_id: id, content } of blocksOf(value)) {
        const task = /^MCP tool .* was moved to the background as task (\w+)/.exec(outputOf('', { content }, undefined)?.text ?? '')?.[1];
        const act = course.acts.get(id)?.act;
        if (task && act) moved.set(task, { itemId: id, act });
      }
      const { permissionDecision: decision, toolUseResult } = value;
      const meta = decision ? resultsOf(value).map((id) => ({ id, permission_decision: decision })) : undefined;
      return hear({ type: 'user', uuid: value.uuid, message: value.message, parent_tool_use_id: null, tool_use_result: toolUseResult, tool_result_meta: meta });
    }
    const said = saidIn(value);
    if (said?.kind === 'stopped') isStopped = true;
    if (said?.kind === 'printed') {
      command = null;
      if (!course.turn || course.turn.id !== ofCommand || course.turn.spoke) return [];
      hasPrinted = true;
      return printed(value.uuid, wordsOf(value));
    }
    if (said?.kind !== 'words' && said?.kind !== 'command' && said?.kind !== 'woken') return [];
    const message = 'text' in said ? own(said.text) : undefined;
    // Read in the turn that runs, or at its end: for the person that is one turn, and the core would hand the words over again after its end.
    if (message && course.turn) {
      // Stopped only to read this.
      isStopped = false;
      return [...hear({ type: 'handed', uuid: value.uuid, message }), ...hear({ type: 'user', uuid: value.uuid, isReplay: true, parent_tool_use_id: null, message: { content: [] } })];
    }
    const events = over();
    if (said.kind === 'woken') events.push(...cameLate(wordsOf(value)));
    if (message !== undefined) {
      if (said.kind === 'command') ofCommand = value.uuid;
      return [...events, ...hear({ type: 'handed', uuid: value.uuid, message })];
    }
    command = said.kind === 'command' ? { uuid: value.uuid, text: said.text } : null;
    if (said.kind === 'words') events.push(...hand(value.uuid, wordsOf(value, true), picturesOf(value)));
    return events;
  }

  function assistant(value: Fields): AgentEvent[] {
    const { message, uuid } = value;
    if (!isFields(message)) return [];
    const events: AgentEvent[] = [];
    if (isAnswer(value) && command) {
      events.push(...hand(command.uuid, command.text));
      command = null;
    }
    const usage = isFields(message.usage) ? message.usage : {};
    if (isAnswer(value) && growing !== null && reply?.id === growing) {
      // Its pieces came first, under a name of their own: they are this one.
      if (course.reply) course.reply.model = String(message.model);
      reply.id = String(message.id);
      growing = null;
    } else if (isAnswer(value) && reply?.id !== message.id) {
      events.push(...settle(), ...hear({ type: 'stream_event', uuid, parent_tool_use_id: null, event: { type: 'message_start', message: { id: message.id, model: message.model, usage: {} } } }));
    }
    if (isAnswer(value)) {
      reply = { id: String(message.id), usage };
      // The program tried again, and it worked.
      if (course.turn) course.turn.trouble = null;
    }
    const error = value.error ?? (value.isApiErrorMessage === true ? 'unknown' : undefined);
    events.push(...hear({ type: 'assistant', uuid, parent_tool_use_id: null, error, message: { ...message, content: blocksOf(value) } }));
    const last = blocksOf(value).at(-1)?.type;
    if (last) isAnswered = last === 'text';
    lastText = String(blocksOf(value).findLast((block) => block.type === 'text')?.text ?? lastText);
    isThinking = last === 'thinking';
    if (last === 'text') growing = null;
    return events;
  }

  function grows(id: string, add: string): AgentEvent[] {
    if (whole.has(id) || !course.turn) return [];
    const events: AgentEvent[] = [];
    if (growing !== id) {
      // Its line may stand there already.
      if (lastText.includes(add.trim())) return whole.add(id), [];
      growing = id;
      if (!isThinking || !course.reply) {
        events.push(...settle(), ...hear({ type: 'stream_event', uuid: id, parent_tool_use_id: null, event: { type: 'message_start', message: { id, model: course.model ?? '', usage: {} } } }));
        reply = { id, usage: {} };
      }
      // No line counts its blocks, so it takes a number that none of them has.
      events.push(...hear({ type: 'stream_event', uuid: id, parent_tool_use_id: null, event: { type: 'content_block_start', index: grown, content_block: { type: 'text', text: '' } } }));
    }
    return [...events, ...hear({ type: 'stream_event', uuid: id, parent_tool_use_id: null, event: { type: 'content_block_delta', index: grown, delta: { type: 'text_delta', text: add } } })];
  }

  // ---- Helpers. Each has a file of its own beside that of the chat, in one folder with those of its own helpers.

  const helpers = path.join(chat.file.slice(0, -'.jsonl'.length), 'subagents');
  /** The helper that a call began, where Claude wrote that down. */
  let begunBy: Promise<Map<unknown, string>> | undefined;
  const readBegun = async () => new Map(await Promise.all((await namesIn(helpers)).filter((name) => name.endsWith('.meta.json')).map(async (name) => {
    const meta = await readFile(path.join(helpers, name), 'utf8').then(JSON.parse).catch(() => ({}));
    return [meta.toolUseId, name.slice(0, -'.meta.json'.length)] as const;
  })));
  /** Those that were told, by the call: the last words of each, or null when it was cut off. */
  const told = new Map<string, string | null>();

  async function work(callId: string, name: string): Promise<{ at: number; event: AgentEvent }[]> {
    told.set(callId, null);
    const bytes = await unlessGone(openBytes(path.join(helpers, `${name}.jsonl`)));
    if (!bytes) return [];
    const events: { at: number; event: AgentEvent }[] = [];
    /** One answer has several lines, each with all it used so far. */
    const used = new Map<unknown, { at: number; tokens: Tokens }>();
    try {
      for await (const line of linesAhead(bytes, Infinity)) {
        const { value } = line;
        if (value.type !== 'assistant' && value.type !== 'user') continue;
        const at = timeOf(line) || now;
        const message = { ...value.message, content: blocksOf(value) };
        if (isFields(message.usage)) used.set(message.id, { at, tokens: tokensOf(message.usage) });
        events.push(...hear({ type: value.type, uuid: value.uuid, parent_tool_use_id: callId, message, tool_use_result: value.toolUseResult }).map((event) => ({ at, event })));
        events.push(...(await below(line)));
        const last = value.type === 'assistant' ? message.content.at(-1) : undefined;
        told.set(callId, last?.type === 'text' ? String(last.text) : null);
      }
    } finally {
      await bytes.close();
    }
    // Without its model: a turn has one, that of the chat.
    events.push(...[...used.values()].map(({ at, tokens }) => ({ at, event: { type: 'used' as const, ...tokens } })));
    return events;
  }

  /** The work of the helpers that this line began, and the end of one that nobody waited for. */
  async function below(line: Line): Promise<{ at: number; event: AgentEvent }[]> {
    const { value } = line;
    const events: { at: number; event: AgentEvent }[] = [];
    for (const { type, id } of value.type === 'assistant' ? blocksOf(value) : []) {
      if (type !== 'tool_use' || told.has(id) || course.acts.get(id)?.act.kind !== 'helper') continue;
      const name = (await (begunBy ??= readBegun())).get(id);
      if (name) events.push(...(await work(id, name)));
    }
    for (const id of resultsOf(value)) {
      const { agentId } = isFields(value.toolUseResult) ? value.toolUseResult : {};
      if (typeof agentId === 'string' && /^[\w-]+$/.test(agentId) && !told.has(id)) events.push(...(await work(id, `agent-${agentId}`)));
      if (!course.acts.get(id)?.settled || !told.has(id)) continue;
      const words = told.get(id) ?? null;
      const ends: AgentEvent[] = [];
      close(course, ends, id, words === null ? 'failed' : 'ok', words === null ? undefined : outputOf('', { content: words }, undefined));
      events.push(...ends.map((event) => ({ at: timeOf(line) || now, event })));
    }
    return events;
  }

  return {
    hear, grows,
    stop() { isStopped = true; },
    get isOver() { return course.turn !== null && (isStopped || hasPrinted); },
    get turn() { return course.turn?.id ?? null; },
    get lastText() { return lastText; },
    get prints() { return course.background.prints; },
    beside: below,
    take(line) {
      now = timeOf(line) || now;
      const { value } = line;
      const { uuid } = value;
      if (isSummary(value)) return hear({ type: 'user', uuid, isSynthetic: true, parent_tool_use_id: null, message: value.message });
      if (value.type === 'user') return user(value);
      if (value.type === 'assistant') return assistant(value);
      if (value.type === 'system') {
        const { trigger, postTokens } = isFields(value.compactMetadata) ? value.compactMetadata : {};
        if (value.subtype === 'compact_boundary') return hear({ type: 'system', subtype: value.subtype, uuid, compact_metadata: { trigger, post_tokens: postTokens } });
        if (value.subtype === 'local_command') return ofProgram(value);
        if (value.subtype === 'informational') return hear({ type: 'system', subtype: value.subtype, uuid, level: value.level, content: value.content });
      }
      const queued: Fields = value.type === 'attachment' && isFields(value.attachment) ? value.attachment : {};
      if (queued.type === 'queued_command' && queued.commandMode === 'task-notification') return cameLate(String(queued.prompt));
      // Written into the turn that ran.
      if (queued.type === 'queued_command' && queued.commandMode === 'prompt' && (queued.origin?.kind ?? 'human') === 'human') {
        const said = { message: { content: queued.prompt } };
        const [text, files] = [wordsOf(said, true), picturesOf(said)];
        const message = own(wordsOf(said));
        if (message !== undefined) return message ? [{ type: 'words', itemId: message.id, who: 'person', full: message.text, ...(message.files.length > 0 && { files: message.files }) }] : [];
        return text || files.length > 0 ? [{ type: 'words', itemId: queued.source_uuid ?? uuid, who: 'person', full: text, ...(files.length > 0 && { files }) }] : [];
      }
      return [];
    },
    end: (how) => (how === 'lives' && !isAnswered && !isStopped ? settle() : over(how === 'goesOn')),
  };
}

export const outside: Required<Pick<Adapter, 'outsideChats' | 'outsideChat' | 'outsideFolders' | 'openOutside' | 'readOutside' | 'outsidePage'>> = {
  outsideChats,
  outsideChat,
  outsideFolders: (environment) => [projectsOf(environment)],
  openOutside,
  ...readingOf({
    open: ({ file }) => openBytes(file),
    walk,
    begins,
    inOrder,
    timeOf,
    wordsOf: ({ value }) => ownWords(value) ?? '',
    tell: (chat) => telling(chat),
  }),
};
