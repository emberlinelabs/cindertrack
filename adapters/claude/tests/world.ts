import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after } from 'node:test';

import type { Outgoing, StartInput } from '../../../protocol/commands.ts';
import type { AgentEvent } from '../../../protocol/events.ts';
import { newId } from '../../../protocol/ids.ts';
import type { LiveAgent } from '../../contract.ts';
import { claude } from '../index.ts';
import { startStandIn, type StandIn } from './stand-in.ts';

export interface World {
  standIn: StandIn;
  /** An environment whose every way out leads to the stand-in, with a sign-in that is good for nothing else. */
  environment: Record<string, string>;
  home: string;
  start(change?: Partial<StartInput>): StartInput;
}

/** Real `claude`, but no real home, no real sign-in and no real Anthropic. The tests of the file fail if one was asked after all. */
export async function openWorld(): Promise<World> {
  const standIn = await startStandIn();
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'claude-test-')));
  const environment = {
    PATH: process.env.PATH ?? '',
    HOME: home,
    CLAUDE_CONFIG_DIR: path.join(home, '.claude'),
    CLAUDE_CODE_OAUTH_TOKEN: 'only-for-the-stand-in',
    ANTHROPIC_BASE_URL: standIn.address,
    HTTPS_PROXY: standIn.address,
    HTTP_PROXY: standIn.address,
    NO_PROXY: '127.0.0.1',
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    CLAUDE_CODE_MAX_RETRIES: '2',
  };
  const chats: string[] = [];
  after(async () => {
    await standIn.close();
    // Asking for the models leaves a process that is still ending.
    fs.rmSync(home, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
    for (const chat of chats) fs.rmSync(path.join(os.tmpdir(), `cindertrack-${chat}`), { recursive: true, force: true });
    assert.ok(standIn.asked.length > 0, 'the stand-in was never asked');
    assert.deepEqual(standIn.strayed, [], 'somebody else was asked');
  });
  return {
    standIn,
    environment,
    home,
    start(change = {}) {
      const chatId = newId();
      chats.push(chatId);
      const folder = path.join(home, `project-${chatId}`);
      fs.mkdirSync(folder);
      return {
        chatId, adapter: 'claude', folder, options: { model: null, effort: null, permission: 'ask', fast: false }, resume: null, skills: [], helpers: true,
        tools: null, preface: null, moreFolders: [], environment, ...change,
      };
    },
  };
}

type Kind = AgentEvent['type'];
export type Of<K extends Kind> = Extract<AgentEvent, { type: K }>;

/** A chat with everything it has told, and a way to wait for what it has not. */
export interface Chat {
  agent: LiveAgent;
  events: AgentEvent[];
  all<K extends Kind>(type: K): Of<K>[];
  say(text: string, more?: Partial<Outgoing>): Promise<string>;
  steer(text: string): Promise<string>;
  until<T>(what: string, find: (events: AgentEvent[]) => T | undefined | false): Promise<T>;
  /** Waits until this many turns are over, and gives the last one. */
  turns(count: number): Promise<Of<'turn-over'>>;
  acts(state: Of<'act'>['state']): Of<'act'>[];
}

export async function openChat(start: StartInput): Promise<Chat> {
  const events: AgentEvent[] = [];
  const watchers = new Set<() => void>();
  const agent = await claude.open(start, (event) => {
    events.push(event);
    for (const look of [...watchers]) look();
  });
  const message = (text: string, more: Partial<Outgoing> = {}): Outgoing => ({ id: newId(), text, files: [], ...more });
  const chat: Chat = {
    agent,
    events,
    all: (type) => events.filter((event): event is Of<typeof type> => event.type === type),
    async say(text, more) {
      const one = message(text, more);
      await agent.send(one);
      return one.id;
    },
    async steer(text) {
      const one = message(text);
      await agent.steer!(one);
      return one.id;
    },
    until: (what, find) =>
      new Promise((resolve, reject) => {
        const limit = setTimeout(() => {
          watchers.delete(look);
          reject(new Error(`${what}: never came. Told: ${JSON.stringify(events, null, 1)}`));
        }, 30_000);
        const look = () => {
          const found = find(events);
          if (!found) return;
          clearTimeout(limit);
          watchers.delete(look);
          resolve(found);
        };
        watchers.add(look);
        look();
      }),
    turns: (count) => chat.until(`the end of turn ${count}`, () => chat.all('turn-over')[count - 1]),
    acts: (state) => chat.all('act').filter((event) => event.state === state),
  };
  return chat;
}
