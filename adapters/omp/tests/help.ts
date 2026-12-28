import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after } from 'node:test';

import type { StartInput } from '../../../protocol/commands.ts';
import type { AgentEvent, Answer } from '../../../protocol/events.ts';
import type { LiveAgent } from '../../contract.ts';
import { omp } from '../index.ts';

type Row = Record<string, any>;

export interface World {
  root: string;
  home: string;
  folder: string;
  /** For `StartInput.environment`, `find` and `models`. */
  environment: Record<string, string>;
  /** All the program was told, in order; `started` is how it was called. */
  heard(type?: string): Row[];
  /** What the program is like from its next start on; see `program.ts`. */
  mood(mood: Row): void;
  /** Lets a scene go on that holds for it. */
  go(): void;
}

/** A home, a project, and in the PATH a program `omp` that plays these scenes. */
export function makeWorld(scenes: Record<string, Row[]> = {}): World {
  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'omp-stand-in-')));
  after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  const [home, folder, bin] = ['home', 'project', 'bin'].map((name) => path.join(root, name)) as [string, string, string];
  for (const one of [home, folder, bin]) mkdirSync(one);
  writeFileSync(path.join(root, 'scenes.json'), JSON.stringify(scenes));
  writeFileSync(path.join(bin, 'omp'), `#!/bin/sh\nexec "${process.execPath}" "${path.join(import.meta.dirname, 'program.ts')}" "${root}" "$@"\n`);
  chmodSync(path.join(bin, 'omp'), 0o755);
  const heard = path.join(root, 'heard.jsonl');
  return {
    root, home, folder,
    environment: { HOME: home, PATH: `${bin}:/usr/bin:/bin`, PI_CODING_AGENT_DIR: '', PI_CODING_AGENT_SESSION_DIR: '', PI_CONFIG_DIR: '', PI_PROFILE: '', OMP_PROFILE: '' },
    heard: (type) => (existsSync(heard) ? readFileSync(heard, 'utf8').trim().split('\n').map((line) => JSON.parse(line)) : []).filter((row) => !type || row.type === type),
    mood: (mood) => writeFileSync(path.join(root, 'mood.json'), JSON.stringify(mood)),
    go: () => writeFileSync(path.join(root, 'go'), ''),
  };
}

export const startOf = (world: World, change: Partial<StartInput> = {}): StartInput => ({
  chatId: 'chat', adapter: 'omp', folder: world.folder, options: { model: 'opencode-go/deepseek-v4.1-flash', effort: 'low', permission: 'ask', fast: false },
  resume: null, skills: [], helpers: false, tools: null, preface: null, moreFolders: [], environment: world.environment, ...change,
});

export interface Chat extends Required<Omit<LiveAgent, 'now' | 'stopBackground' | 'cap' | 'forget'>> {
  events: AgentEvent[];
  say(text: string, id?: string): Promise<void>;
  /** Resolves with the first event, from now or before, that `is` it. */
  until<T extends AgentEvent['type']>(type: T, is?: (event: Extract<AgentEvent, { type: T }>) => boolean): Promise<Extract<AgentEvent, { type: T }>>;
  /** Says something and waits for the end of its turn. */
  turn(text: string): Promise<{ how: string; error?: { code: string; text: string }; events: AgentEvent[] }>;
}

export const yes: Answer = { kind: 'choice', choiceId: 'yes' };
export const no: Answer = { kind: 'choice', choiceId: 'no' };

// A test that fails leaves its program running, and that would keep the whole run alive.
const opened: LiveAgent[] = [];
after(() => Promise.all(opened.map((agent) => agent.close())));

export async function openChat(start: StartInput): Promise<Chat> {
  const events: AgentEvent[] = [];
  const wakes = new Set<() => void>();
  let count = 0;
  const agent = await omp.open(start, (event) => {
    events.push(event);
    for (const wake of [...wakes]) wake();
  });
  opened.push(agent);
  const seen = <T>(look: () => T | undefined) => new Promise<T>((resolve) => {
    const wake = () => {
      const found = look();
      if (found === undefined) return;
      wakes.delete(wake);
      resolve(found);
    };
    wakes.add(wake);
    wake();
  });
  const say = (text: string, id = `m${++count}`) => agent.send({ id, text, files: [] });
  return {
    ...(agent as Required<LiveAgent>), events, say,
    until: (type, is = () => true) => seen(() => events.find((event): event is any => event.type === type && is(event as any))),
    async turn(text) {
      const from = events.length;
      await say(text);
      const over = await seen(() => events.slice(from).find((event) => event.type === 'turn-over'));
      return { how: over.how, ...(over.error && { error: over.error }), events: events.slice(from) };
    },
  };
}

/** The steps of scenes, as the recordings have them. */
export const words = (text: string, more: Row = {}): Row[] => [
  { type: 'message_start', message: { role: 'assistant', content: [] } },
  ...[...text].map((delta) => ({ type: 'message_update', assistantMessageEvent: { type: 'text_delta', contentIndex: 0, delta } })),
  { type: 'message_end', message: { role: 'assistant', content: [{ type: 'text', text }], stopReason: 'stop', provider: 'opencode-go', model: 'deepseek-v4.1-flash', usage: { input: 10, output: 3, cacheRead: 5, cacheWrite: 0, totalTokens: 18 }, ...more } },
];
export const begins = (toolCallId: string, toolName: string, args: object): Row => ({ type: 'tool_execution_start', toolCallId, toolName, args });
export const ends = (toolCallId: string, toolName: string, text: string, details: object = {}): Row => ({ type: 'tool_execution_end', toolCallId, toolName, result: { content: [{ type: 'text', text }], details }, isError: false });
/** OMP offers the answer for the session only where the mode raised the question. */
export const asks = (toolCallId: string, tool: string, lines: string[], more: Row & { isForced?: boolean } = {}): Row => {
  const { isForced, ...rest } = more;
  return {
    type: 'extension_ui_request', id: `ui-${toolCallId}`, method: 'select', title: [`Allow tool: ${tool}`, ...lines].join('\n'), approval: true, toolCallId,
    options: ['Approve', ...(isForced ? [] : [`Approve ${tool} for this session`]), 'Deny'], ...rest,
  };
};
