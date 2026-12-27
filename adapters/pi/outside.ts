import path from 'node:path';

import type { AgentEvent, Attachment } from '../../protocol/events.ts';
import { changedSince, grownLately, linesAhead, linesBack, namesIn, openBytes, readingOf, unlessGone, type Bytes, type Fields, type Line, type Telling, type Walk } from '../chat-files.ts';
import type { Adapter, OutsideChat } from '../contract.ts';
import { inline } from '../pictures.ts';
import { beginTurn, endTurn, newCourse, read } from './events.ts';
import { homeOf } from './find.ts';
import { sessionFolders } from './session.ts';

/** Chats begun in Pi's terminal, read from its files: merely opening one with Pi would already write into it. */

const timeOf = ({ value }: Line) => Date.parse(value.timestamp) || 0;
const roleOf = (value: Fields): string | undefined => (value.type === 'message' ? value.message?.role : undefined);
const blocksOf = ({ message }: Fields): Fields[] => {
  const content = message?.content;
  if (typeof content === 'string') return [{ type: 'text', text: content }];
  return Array.isArray(content) ? content.filter((block) => typeof block === 'object' && block !== null) : [];
};

/** Pi writes lines of its own about a picture below the words of the person. */
function wordsOf(value: Fields): { text: string; pictures: Attachment[] } {
  const text = blocksOf(value).flatMap((block) => (typeof block.text === 'string' ? [block.text] : [])).join('\n');
  const pictures = blocksOf(value).flatMap((block) => (block.type === 'image' ? [inline(String(block.mimeType ?? 'image/png'), String(block.data ?? ''))] : []));
  return { text: pictures.length > 0 ? text.replace(/(?:^|\n\n)(?:\[Image[ :][^\n]*\]\n?)+$/, '') : text, pictures };
}

// ---- The list

/** The project's own setting of the folder is not known here: it would have to be asked in each project. */
const foldersOf = (environment: NodeJS.ProcessEnv) => [...new Set(sessionFolders(homeOf(environment), environment))];

async function* filesOf(environment: NodeJS.ProcessEnv, ending: string): AsyncGenerator<string> {
  for (const root of foldersOf(environment)) {
    // The files lie in the folder itself or one below it.
    for (const inside of ['', ...(await namesIn(root))]) {
      for (const name of await namesIn(path.join(root, inside))) if (name.endsWith(ending)) yield path.join(root, inside, name);
    }
  }
}

async function* outsideChats(since: number, environment: NodeJS.ProcessEnv): AsyncGenerator<OutsideChat> {
  for await (const file of filesOf(environment, '.jsonl')) {
    const chat = (await changedSince(file, since)) && (await unlessGone(chatIn(file)));
    if (chat) yield chat;
  }
}

async function outsideChat(session: string, environment: NodeJS.ProcessEnv): Promise<OutsideChat | null> {
  for await (const file of filesOf(environment, `${session}.jsonl`)) {
    const chat = await unlessGone(chatIn(file, true));
    if (chat?.agentSession === session) return chat;
  }
  return null;
}

const mostAhead = 2 * 1024 * 1024;
const mostBack = 4 * 1024 * 1024;

/** `isAsked`: this very chat is wanted, also when nothing was said in it. */
async function chatIn(file: string, isAsked = false): Promise<OutsideChat | null> {
  const bytes = await openBytes(file);
  try {
    let head: Fields | undefined;
    let first: string | undefined;
    for await (const { value } of linesAhead(bytes, mostAhead)) {
      if (!head) {
        if (value.type !== 'session' || typeof value.id !== 'string' || typeof value.cwd !== 'string') return null;
        head = value;
      }
      if (roleOf(value) !== 'user') continue;
      first = wordsOf(value).text.trim().slice(0, 500);
      break;
    }
    if (!head || (!isAsked && first === undefined && bytes.size <= mostAhead)) return null;
    const name = await nameOf(bytes);
    return {
      agentSession: head.id, folder: head.cwd, title: name || first || null, named: Boolean(name), file, size: bytes.size,
      createdAt: Date.parse(head.timestamp) || bytes.changedAt, changedAt: bytes.changedAt,
    };
  } finally {
    await bytes.close();
  }
}

/** The last name on the branch that is the chat; an empty one takes it away. Few files have one, so the bytes are asked first. */
async function nameOf(bytes: Bytes): Promise<string | undefined> {
  const isThere = async (from: number, to: number) => (await bytes.read(from, to)).includes('"session_info"');
  if (!(await isThere(Math.max(0, bytes.size - mostBack), bytes.size)) && !(await isThere(0, Math.min(mostAhead, bytes.size)))) return undefined;
  const branch = walk(null);
  for await (const line of linesBack(bytes, bytes.size)) {
    if (branch.take(line) && line.value.type === 'session_info') return String(line.value.name ?? '').trim();
  }
  return undefined;
}

// ---- The course

/** The last entry and those above it are the chat; the others were left when somebody went back. */
function walk(after: Line | null): Walk {
  let wanted: string | null | undefined = after ? after.value.parentId : undefined;
  const results = new Map<string, number>();
  /** Behind which entries the person wrote what counts, and what they wrote elsewhere. */
  const asked = new Set<string | null>(after && roleOf(after.value) === 'user' ? [after.value.parentId ?? null] : []);
  const others: Line[] = [];
  const found = {
    lines: [] as Line[],
    get apart() { return others.filter(({ value }) => asked.has(value.parentId ?? null)); },
    take(line: Line): boolean {
      const { value } = line;
      if (typeof value.id !== 'string' || value.type === 'session') return false;
      wanted ??= value.id;
      if (value.id !== wanted) {
        if (roleOf(value) === 'user') others.push(line);
        return false;
      }
      wanted = value.parentId ?? null;
      found.lines.push(line);
      if (roleOf(value) === 'user') asked.add(value.parentId ?? null);
      if (roleOf(value) === 'toolResult') results.set(value.message.toolCallId, (results.get(value.message.toolCallId) ?? 0) + 1);
      for (const block of roleOf(value) === 'assistant' ? blocksOf(value) : []) {
        const left = block.type === 'toolCall' ? (results.get(block.id) ?? 0) - 1 : 0;
        if (left > 0) results.set(block.id, left);
        else results.delete(block.id);
      }
      return true;
    },
    isWhole: () => results.size === 0,
    isOver: () => wanted === null,
  };
  return found;
}

/** What a person writes while Pi works comes right behind the result of a tool. */
const begins = ({ value }: Line, older: Line | null) => roleOf(value) === 'user' && !(older && roleOf(older.value) === 'toolResult');

function tell(chat: OutsideChat): Telling {
  let entry = '';
  let made = 0;
  let tool = '';
  // The same row has the same id each time the file is read.
  const newId = () => `${entry}/${made++}`;
  // What a file held at that time nobody knows any more: only what was written into it is sure.
  const course = newCourse(newId, { folder: chat.folder, home: homeOf(process.env), textOf: () => (tool === 'write' ? null : undefined) });
  let lastRole = '';

  /** The file does not say how a turn ended; its last answer does. */
  const over = (goesOn = false): AgentEvent[] => {
    if (!course.turnId) return [];
    // Not of the entry that follows: its rows would get other ids than in a part that begins with it.
    [entry, made] = [`${course.turnId}/over`, 0];
    const { reason } = course.last;
    if (goesOn) return endTurn(course, 'done');
    if (lastRole === 'assistant' && reason !== 'toolUse') return read(course, { type: 'agent_settled' });
    return endTurn(course, 'stopped').map((event): AgentEvent => (event.type === 'turn-over' ? { ...event, how: 'lost' } : event));
  };

  return {
    take(line) {
      const { value } = line;
      [entry, made] = [value.id, 0];
      if (value.type === 'compaction') return read(course, { type: 'compaction_end', result: { summary: value.summary } });
      const role = roleOf(value);
      if (!role || !['user', 'assistant', 'toolResult'].includes(role)) return [];
      const { message } = value;
      const before = lastRole;
      lastRole = role;
      if (role === 'user') {
        const { text, pictures } = wordsOf(value);
        const words = { id: value.id, text, files: pictures };
        if (course.turnId && before === 'toolResult') return [{ type: 'words', itemId: words.id, who: 'person', full: text, ...(pictures.length > 0 && { files: pictures }) }];
        lastRole = before;
        const events = over();
        [entry, made, lastRole] = [value.id, 0, role];
        return [...events, ...beginTurn(course, words)];
      }
      const events = course.turnId ? [] : beginTurn(course, null);
      if (role === 'toolResult') {
        const { toolCallId, content, details, isError } = message;
        return [...events, ...read(course, { type: 'tool_execution_end', toolCallId, result: { content, details }, isError }), ...read(course, { type: 'message_end', message })];
      }
      events.push(...read(course, { type: 'message_start', message: { role } }), ...read(course, { type: 'message_end', message: { ...message, content: blocksOf(value) } }));
      for (const block of blocksOf(value)) {
        if (block.type !== 'toolCall') continue;
        tool = String(block.name);
        events.push(...read(course, { type: 'tool_execution_start', toolCallId: block.id, toolName: block.name, args: block.arguments }));
      }
      return events;
    },
    end(how) {
      if (how === 'lives' && (lastRole !== 'assistant' || course.last.reason === 'toolUse')) return [];
      return over(how === 'goesOn');
    },
  };
}

export const outside: Required<Pick<Adapter, 'outsideChats' | 'outsideChat' | 'outsideFolders' | 'openOutside' | 'readOutside' | 'outsidePage'>> = {
  outsideChats,
  outsideChat,
  outsideFolders: foldersOf,
  openOutside: grownLately,
  ...readingOf({ open: ({ file }) => openBytes(file), walk, begins, timeOf, wordsOf: ({ value }) => wordsOf(value).text, tell }),
};
