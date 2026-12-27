import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after } from 'node:test';

import { signal } from '../../adapters/processes.ts';
import { scriptedEnvironment, type Script } from '../../adapters/testkit/scripted.ts';
import type { FromRunner, RunnerCommand, StartInput } from '../../protocol/commands.ts';
import type { AgentEvent } from '../../protocol/events.ts';
import type { StateFile } from '../life.ts';
import { eachLine, reach, type StartFile } from '../socket.ts';

/** A folder that is gone with the test file, and every runner in it too. */
export const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cindertrack-run-'));
after(() => {
  for (const folder of foldersOf(root)) {
    const pid = stateOf(folder)?.pid;
    if (pid) signal(-pid, 'SIGKILL');
  }
  fs.rmSync(root, { recursive: true, force: true });
});

const foldersOf = (under: string): string[] =>
  fs.readdirSync(under, { withFileTypes: true, recursive: true }).filter((entry) => entry.name === 'state.json').map((entry) => entry.parentPath);
export const newFolder = (name = 'f-') => fs.mkdtempSync(path.join(root, name));

export const startOf = (folder: string) => readJson<StartFile>(path.join(folder, 'start.json'));
export const stateOf = (folder: string) => readJson<StateFile>(path.join(folder, 'state.json'));
function readJson<T>(file: string): T | null {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

export function inputFor(script: Script, change: Partial<StartInput> = {}): StartInput {
  const folder = newFolder('work-');
  return {
    chatId: 'c1', adapter: 'scripted', folder, options: { model: null, effort: null, permission: 'ask', fast: false },
    resume: null, skills: [], helpers: false, tools: null, preface: null, moreFolders: [],
    environment: scriptedEnvironment(path.join(folder, 'script.json'), script), ...change,
  };
}

/** Waits for a condition. The limit only says when it counts as never. */
export async function until<T>(what: string, ready: () => T | Promise<T>, limitMs = 60_000): Promise<NonNullable<T>> {
  for (const end = Date.now() + limitMs; ; ) {
    const value = await ready();
    if (value) return value;
    if (Date.now() > end) assert.fail(`never: ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}
export const isLiving = (pid: number) => signal(pid, 0);
export const gone = (pid: number) => until(`${pid} is gone`, () => !isLiving(pid));

export const words = (text: string, itemId = 'w1'): AgentEvent => ({ type: 'words', itemId, who: 'agent', full: text });
export const send = (text: string): RunnerCommand => ({ type: 'send', message: { id: text, text, files: [] } });

/** The core's end of the socket, bare: what the door does is not in the way here. */
export async function plug(folder: string) {
  const start = startOf(folder)!;
  const socket = await until('the socket', () => reach(folder, start).catch(() => null)) as net.Socket;
  const heard: FromRunner[] = [];
  let closed = false;
  eachLine(socket, (lines) => heard.push(...lines.map((line) => JSON.parse(line))));
  socket.on('error', () => {});
  socket.on('close', () => (closed = true));
  const say = (...frames: unknown[]) => void socket.write(frames.map((frame) => `${JSON.stringify(frame)}\n`).join(''));
  return {
    socket, heard, say,
    attach: (after: number, token = start.token) => say({ type: 'attach', token, after }),
    seqs: () => heard.flatMap((frame) => (frame.type === 'event' ? frame.numbered.seq : [])),
    events: () => heard.flatMap((frame) => (frame.type === 'event' ? frame.numbered.event : [])),
    answers: () => heard.flatMap((frame) => (frame.type === 'done' ? [[frame.id, frame.error?.code]] : [])),
    closed: () => until('the line is cut', () => closed),
  };
}
