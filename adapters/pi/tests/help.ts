import { after } from 'node:test';

import type { StartInput } from '../../../protocol/commands.ts';
import type { AgentEvent } from '../../../protocol/events.ts';
import type { LiveAgent } from '../../contract.ts';
import { pathOfPi } from '../find.ts';
import { pi } from '../index.ts';
import type { StandIn } from './stand-in.ts';

/** These tests run the real Pi. On a machine without it they are left out. */
export const noPi = pathOfPi({ PATH: process.env.PATH, HOME: '/nowhere' }) ? false : 'Pi is not installed';

/** With a key of a real provider in the environment Pi could reach it. */
export function withoutKeys(): void {
  for (const name of Object.keys(process.env)) if (/_(API_KEY|TOKEN|OAUTH_TOKEN)$|^PI_|^AWS_|^GOOGLE_|^AZURE_/.test(name)) delete process.env[name];
}

export const startOf = (world: StandIn, change: Partial<StartInput> = {}): StartInput => ({
  chatId: 'chat', adapter: 'pi', folder: world.folder, options: { model: 'house/small', effort: 'medium', permission: 'ask', fast: false },
  resume: null, skills: [], helpers: false, tools: null, preface: null, moreFolders: [], environment: world.environment, ...change,
});

export interface Chat extends Required<Omit<LiveAgent, 'stopBackground' | 'cap' | 'forget'>> {
  events: AgentEvent[];
  say(text: string, id?: string): Promise<void>;
  /** Resolves with the first event, from now or before, that `is` it. */
  until<T extends AgentEvent['type']>(type: T, is?: (event: Extract<AgentEvent, { type: T }>) => boolean): Promise<Extract<AgentEvent, { type: T }>>;
  /** Says something and waits for the end of its turn. */
  turn(text: string): Promise<{ how: string; events: AgentEvent[] }>;
}

// A test that fails leaves its Pi running, and that would keep the whole run alive.
const opened: LiveAgent[] = [];
after(() => Promise.all(opened.map((agent) => agent.close())));

export async function openChat(start: StartInput): Promise<Chat> {
  const events: AgentEvent[] = [];
  const wakes = new Set<() => void>();
  let count = 0;
  const agent = await pi.open(start, (event) => {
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
      return { how: over.how, events: events.slice(from) };
    },
  };
}
