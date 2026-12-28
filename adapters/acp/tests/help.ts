import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after } from 'node:test';

import type { Outgoing, StartInput } from '../../../protocol/commands.ts';
import type { AgentEvent } from '../../../protocol/events.ts';
import { newId } from '../../../protocol/ids.ts';
import type { LiveAgent } from '../../contract.ts';
import { faultsOf } from '../../testkit/suite.ts';
import { acpAdapter } from '../index.ts';
import type { Times } from '../open.ts';
import type { Profile } from '../profile.ts';

const root = mkdtempSync(path.join(os.tmpdir(), 'cindertrack-acp-'));
process.on('exit', () => rmSync(root, { recursive: true, force: true }));
export const newFolder = () => mkdtempSync(path.join(root, 'f-'));

const quick: Times = { stopMs: 10_000, quietMs: 300, leaveMs: 3_000, watchMs: 20, askMs: 200 };

/** The profile with the stand-in in the place of the agent's program. */
export function standIn(profile: Profile, kind: string, times: Partial<Times> = {}, script = path.join(import.meta.dirname, 'stand-in-agent.ts')) {
  const home = newFolder();
  // A program of its own, because `find` calls it with other words.
  const program = path.join(home, 'program');
  writeFileSync(program, `#!/bin/sh\nexec "${process.execPath}" "${script}" ${kind} "$@"\n`, { mode: 0o755 });
  const environment = { STAND_IN_HOME: home, HOME: home, DSH_HOME: path.join(home, 'dsh'), HERMES_HOME: path.join(home, '.hermes') };
  const adapter = acpAdapter({ ...profile, commands: [[program]] }, { ...quick, ...times });
  const start = (change: Partial<StartInput> = {}): StartInput => ({
    chatId: 'c1', adapter: profile.id, folder: newFolder(), options: { model: null, effort: null, permission: 'ask', fast: false },
    resume: null, skills: [], helpers: true, tools: null, preface: null, moreFolders: [], ...change, environment: { ...environment, ...change.environment },
  });
  return {
    adapter, start, home, environment,
    /** What the stand-in noted under this name, oldest first. */
    noted(what: string): any[] {
      const file = path.join(home, 'noted.jsonl');
      const lines = existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n') : [];
      return lines.map((line) => JSON.parse(line)).filter((one) => one.what === what).map((one) => one.value);
    },
    go: () => writeFileSync(path.join(home, 'go'), ''),
    dsh(name: string, text: string) {
      mkdirSync(environment.DSH_HOME, { recursive: true });
      writeFileSync(path.join(environment.DSH_HOME, name), text);
    },
  };
}

export type EventOf<Type extends AgentEvent['type']> = Extract<AgentEvent, { type: Type }>;

const open = new Set<LiveAgent>();
// A test that failed leaves its agent behind, which would keep the run alive.
after(() => Promise.all([...open].map((agent) => agent.close())));

/** A chat that remembers what was told. Close it with `end`, which looks for faults. */
export class Chat {
  events: AgentEvent[] = [];
  agent!: LiveAgent;
  folder = '';
  #wakes = new Set<() => void>();
  tell = (event: AgentEvent) => {
    this.events.push(structuredClone(event));
    for (const wake of [...this.#wakes]) wake();
  };
  static async open(adapter: { open(start: StartInput, tell: (event: AgentEvent) => void): Promise<LiveAgent> }, start: StartInput): Promise<Chat> {
    const chat = new Chat();
    chat.folder = start.folder;
    chat.agent = await adapter.open(start, chat.tell);
    open.add(chat.agent);
    return chat;
  }
  of<Type extends AgentEvent['type']>(type: Type): EventOf<Type>[] {
    return this.events.filter((event): event is EventOf<Type> => event.type === type);
  }
  async until(ready: () => boolean): Promise<void> {
    if (ready()) return;
    await new Promise<void>((resolve) => {
      const wake = () => { if (ready()) { this.#wakes.delete(wake); resolve(); } };
      this.#wakes.add(wake);
    });
  }
  message = (text: string, more: Partial<Outgoing> = {}): Outgoing => ({ id: newId(), text, files: [], ...more });
  /** Says something and waits for the end of its turn: gives what was told in it. */
  async turn(text: string, more: Partial<Outgoing> = {}): Promise<AgentEvent[]> {
    const from = this.events.length;
    await this.agent.send(this.message(text, more));
    await this.until(() => this.events.slice(from).some((event) => event.type === 'turn-over'));
    return this.events.slice(from);
  }
  async nextAsk(): Promise<EventOf<'ask'>> {
    const isOpen = (ask: EventOf<'ask'>) => !this.of('ask-over').some((over) => over.askId === ask.askId);
    await this.until(() => this.of('ask').some(isOpen));
    return this.of('ask').findLast(isOpen)!;
  }
  async end(): Promise<string[]> {
    await this.agent.close();
    open.delete(this.agent);
    return faultsOf(this.events, true);
  }
}
export const wordsIn = (events: AgentEvent[]) => events.map((event) => (event.type === 'words' && event.who === 'agent' ? (event.full ?? event.add ?? '') : '')).join('');
export const overIn = (events: AgentEvent[]) => events.find((event): event is EventOf<'turn-over'> => event.type === 'turn-over')!;
