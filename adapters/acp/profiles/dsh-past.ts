import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

import type { SessionUpdate } from '@agentclientprotocol/sdk';

import { newId } from '../../../protocol/ids.ts';
import { changedSince, grownLately, linesAhead, namesIn, openBytes, unlessGone } from '../../chat-files.ts';
import type { OutsideChat } from '../../contract.ts';
import type { Happening } from '../events.ts';
import { fieldsOf, trouble, type Fields, type Profile } from '../profile.ts';

/**
 * The past of a DSH session, from its own log: DSH does not tell it over the protocol. The log is described at
 * https://deepseekdocs.com/en/docs/learn/core/session. Kinds of events that are not named here are left out.
 */

const rootOf = (environment: NodeJS.ProcessEnv) => path.join(environment.DSH_HOME || path.join(environment.HOME || os.homedir(), '.dsh'), 'sessions');

/** Each session has a folder, with a file for every format it was ever written in; the highest one counts. */
async function logIn(folder: string): Promise<string | null> {
  const found = (await namesIn(folder)).flatMap((name) => {
    const parts = /^session(?:\.v(\d+))?\.jsonl(?:\.zstd)?$/.exec(name);
    return parts ? [{ name, version: Number(parts[1] ?? 0) }] : [];
  }).sort((a, b) => b.version - a.version);
  return found[0] ? path.join(folder, found[0].name) : null;
}

async function fileOf(session: string, environment: NodeJS.ProcessEnv): Promise<string | null> {
  if (!/^[\w-]+$/.test(session)) return null;
  const root = rootOf(environment);
  for (const place of await namesIn(root)) {
    const file = await logIn(path.join(root, place, session));
    if (file) return file;
  }
  return null;
}

const blocksOf = (message: Fields): Fields[] => (Array.isArray(message.content) ? message.content.map(fieldsOf) : []);
const textOf = (blocks: Fields[]) => blocks.map((block) => (typeof block.text === 'string' ? block.text : `[${block.type}]`)).join('\n');

/** Others are notes of the program to the model. */
const isPersons = (line: Fields) => line.type === 'user/message' && fieldsOf(fieldsOf(line.data).source).kind === 'user';

function inputOf(text: unknown): Fields {
  try {
    return fieldsOf(JSON.parse(String(text)));
  } catch {
    return {};
  }
}

function endOf(reason: Fields): Extract<Happening, { type: 'over' }> {
  const kind = String(reason.kind);
  if (kind === 'completed') return { type: 'over', how: 'done' };
  if (kind === 'aborted' || kind === 'interrupted') return { type: 'over', how: 'stopped' };
  const { message } = fieldsOf(reason.error);
  return { type: 'over', how: 'failed', error: { code: kind, text: typeof message === 'string' ? message : kind } };
}

export async function* dshPast(session: string, environment: NodeJS.ProcessEnv): AsyncGenerator<{ at: number; happening: Happening }> {
  const file = await fileOf(session, environment);
  if (!file) throw trouble('gone', 'The file of this chat is gone.');
  const bytes = await openBytes(file);
  let isOpen = false;
  try {
    for await (const { value } of linesAhead(bytes, Infinity)) {
      if (value.type === 'session' && !(value.version >= 4)) throw trouble('cannot', 'DSH wrote this chat in an older form.');
      const at = Number(value.time);
      const data = fieldsOf(value.data);
      const message = fieldsOf(data.message);
      const update = (one: object) => ({ at, happening: { type: 'update', update: one as SessionUpdate, at } as const });
      // What stands in the place of older words was put there for the model. They themselves are still in the log.
      if (value.surfaceOp !== undefined && value.surfaceOp !== 'append') continue;
      switch (value.type) {
        case 'user/message': {
          if (!isPersons(value)) break;
          // The same words have the same id each time the log is read.
          const person = { id: typeof data.id === 'string' ? data.id : newId(), text: textOf(blocksOf(data)), files: [] };
          yield { at, happening: isOpen ? { type: 'person', message: person } : { type: 'begin', person } };
          isOpen = true;
          break;
        }
        case 'assistant/message':
          for (const block of blocksOf(message)) {
            const kind = block.type === 'text' ? 'agent_message_chunk' : block.type === 'reasoning' ? 'agent_thought_chunk' : null;
            if (!kind || typeof block.text !== 'string') continue;
            isOpen = true;
            yield update({ sessionUpdate: kind, content: { type: 'text', text: block.text } });
          }
          break;
        case 'tool/call':
          isOpen = true;
          yield update({ sessionUpdate: 'tool_call', toolCallId: String(data.callId), title: String(data.name), name: String(data.name), rawInput: inputOf(data.arguments), status: 'in_progress' });
          break;
        case 'tool/result':
          yield update({
            sessionUpdate: 'tool_call_update', toolCallId: String(message.toolCallId), status: message.isError === true ? 'failed' : 'completed',
            content: [{ type: 'content', content: { type: 'text', text: textOf(blocksOf(message)) } }],
          });
          break;
        case 'turn/end':
          isOpen = false;
          yield { at, happening: endOf(fieldsOf(data.reason)) };
      }
    }
  } finally {
    await bytes.close();
  }
}

/** The permission that was written into the log, as DSH does when a chat begins in its own program. The last word counts. */
export async function heldBy(session: string, environment: NodeJS.ProcessEnv): Promise<{ mode?: string; policy?: string }> {
  const held: { mode?: string; policy?: string } = {};
  const file = await fileOf(session, environment);
  if (!file) return held;
  const bytes = await openBytes(file);
  try {
    for await (const { value } of linesAhead(bytes, Infinity)) {
      if (value.type === 'sandbox/mode') held.mode = String(fieldsOf(value.data).mode);
      if (value.type === 'approval/policy') held.policy = String(fieldsOf(value.data).policy);
    }
  } finally {
    await bytes.close();
  }
  return held;
}

// ---- The list

/** shortcut: a name that was given later than this in the log is not seen; the first words or the name before it stand there. */
const mostAhead = 4 * 1024 * 1024;

async function chatIn(file: string): Promise<OutsideChat | null> {
  const bytes = await openBytes(file, mostAhead);
  try {
    let head: { id: string; cwd: string; createdAt?: unknown } | undefined;
    let first: string | undefined;
    let name: string | undefined;
    for await (const { value } of linesAhead(bytes, mostAhead)) {
      if (!head) {
        if (value.type !== 'session' || typeof value.id !== 'string' || typeof value.cwd !== 'string' || value.delegationDepth > 0) return null;
        head = { id: value.id, cwd: value.cwd, createdAt: value.createdAt };
      }
      if (first === undefined && isPersons(value)) first = textOf(blocksOf(value.data)).trim().slice(0, 500);
      const { title, source } = value.type === 'session/title' ? fieldsOf(value.data) : {};
      // The one it falls back to is the beginning of the first words.
      if (typeof title === 'string' && title && fieldsOf(source).kind !== 'fallback') name = title;
    }
    if (!head || (first === undefined && bytes.isWhole && bytes.size <= mostAhead)) return null;
    return {
      agentSession: head.id, folder: head.cwd, title: name ?? (first || null), named: name !== undefined, file, size: (await stat(file)).size,
      createdAt: Number(head.createdAt) || bytes.changedAt, changedAt: bytes.changedAt,
    };
  } finally {
    await bytes.close();
  }
}

/** `outsideChat` is not there: what is said in a chat of ours over there is not brought in, for no place in a packed log can be told from its size. */
export const dshFiles: NonNullable<Profile['files']> = {
  async *outsideChats(since, environment) {
    const root = rootOf(environment);
    for (const place of await namesIn(root)) {
      for (const session of await namesIn(path.join(root, place))) {
        const file = await logIn(path.join(root, place, session));
        const chat = file && (await changedSince(file, since)) && (await unlessGone(chatIn(file)));
        if (chat) yield chat;
      }
    }
  },
  outsideFolders: (environment) => [rootOf(environment)],
  /** Whoever writes in a session holds its lock. The rest can only be guessed. */
  async openOutside(chats) {
    const found = await grownLately(chats);
    const locks = new Map(chats.map(({ agentSession, file }) => [path.join(path.dirname(file), 'session.lock'), agentSession]));
    const there = [...locks.keys()].filter((lock) => existsSync(lock));
    if (there.length === 0) return found;
    // shortcut: without `lsof`, as on Windows, only the guess is left. It fails, too, when nobody holds one of them.
    const { stdout } = await promisify(execFile)('lsof', ['-nPw', '-Fn', '--', ...there], { timeout: 5_000 }).catch((error) => ({ stdout: String(error.stdout ?? '') }));
    // It says the real path, behind any link.
    for (const line of stdout.split('\n')) for (const [lock, session] of locks) if (line.startsWith('n') && line.endsWith(lock.split(path.sep).slice(-3).join(path.sep))) found.set(session, 'open');
    return found;
  },
};
