import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { aboutOf, type Profile } from './acp/profile.ts';
import { antigravity } from './acp/profiles/antigravity.ts';
import { copilot } from './acp/profiles/copilot.ts';
import { cursor } from './acp/profiles/cursor.ts';
import { dsh } from './acp/profiles/dsh.ts';
import { grok } from './acp/profiles/grok.ts';
import { hermes } from './acp/profiles/hermes.ts';
import { opencode } from './acp/profiles/opencode.ts';
import { others } from './acp/profiles/others.ts';
import { ownProfile, type OwnAgent } from './acp/profiles/own.ts';
import { about as claude } from './claude/about.ts';
import { about as codex } from './codex/about.ts';
import type { About, Adapter } from './contract.ts';
import { aboutOf as aboutCard } from './lines/about.ts';
import { profileOf } from './lines/acp.ts';
import { readCard, type Card } from './lines/card.ts';
import { about as omp } from './omp/about.ts';
import { about as pi } from './pi/about.ts';

/** An agent whose code is loaded only when it is asked for: a runner carries one of them, not all. */
export interface Listed {
  about: About;
  load(): Promise<Adapter>;
}

const byAcp = async (profile: Profile) => (await import('./acp/index.ts')).acpAdapter(profile);
const acp = (profile: Profile): Listed => ({ about: aboutOf(profile), load: () => byAcp(profile) });

export function byCard(card: Card, id?: string): Listed {
  const about = aboutCard(card, id);
  if (card.speaks === 'acp') return acp(profileOf(card, about));
  return { about, load: async () => (await import('./lines/index.ts')).linesAdapter(card, about) };
}

/** The agents that come with the app: the only place where one with code of its own is named. One with a card needs only its file. */
const written: readonly Listed[] = [
  { about: claude, load: async () => (await import('./claude/index.ts')).claude },
  { about: codex, load: async () => (await import('./codex/index.ts')).codex },
  { about: pi, load: async () => (await import('./pi/index.ts')).pi },
  { about: omp, load: async () => (await import('./omp/index.ts')).omp },
  ...[opencode, antigravity, dsh, copilot, hermes, cursor, grok, ...others].map(acp),
];
const cards = path.join(import.meta.dirname, 'lines/cards');
let known: ReadonlyMap<string, Listed> | null = null;

function agents(): ReadonlyMap<string, Listed> {
  if (known) return known;
  const read = readdirSync(cards).filter((file) => file.endsWith('.json')).sort().map((file) => byCard(readCard(JSON.parse(readFileSync(path.join(cards, file), 'utf8')))));
  return (known = new Map([...written, ...read].map((one) => [one.about.id, one])));
}

/** What can be told of every agent that comes with the app, without loading any. */
export const abouts = (): About[] => [...agents().values()].map(({ about }) => about);

/** Those a person can have; what the tests bring is not among them. */
export const realAdapters = (): string[] => [...agents().keys()];

/** The ids of all agents that come with the app. */
export const adapterIds = (): string[] => [...realAdapters(), ...(process.env.CINDERTRACK_TEST_ADAPTERS === '1' ? ['scripted'] : [])];

/** The id of an agent whose card the person has added. */
export const idOfOwnCard = (name: string): string => `own:${name}`;

/**
 * `own`: the agents the person has named by a command line (`acp:<name>`). `ownCards`: those they have written a card for (`own:<name>`), as
 * they were kept or sent; they are read again here.
 */
export async function adapterOf(id: string, own: readonly OwnAgent[] = [], ownCards: readonly unknown[] = []): Promise<Adapter> {
  const named = own.find((one) => id === `acp:${one.name}`);
  if (named) return byAcp(ownProfile(named));
  const card = ownCards.find((one) => id === idOfOwnCard(String((one as Partial<Card> | null)?.name)));
  if (card) return byCard(readCard(card), id).load();
  if (id === 'scripted' && process.env.CINDERTRACK_TEST_ADAPTERS === '1') return (await import('./testkit/scripted.ts')).scripted;
  const listed = agents().get(id);
  if (!listed) throw Object.assign(new Error(`There is no agent "${id}"`), { code: 'no-agent' });
  return listed.load();
}
