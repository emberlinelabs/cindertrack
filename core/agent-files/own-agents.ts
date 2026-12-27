import { readFileSync } from 'node:fs';
import path from 'node:path';

import type { SideName } from '../../protocol/agent-files.ts';
import { readHelper } from './helpers.ts';
import type { Look } from './places.ts';
import { readSettings } from './settings-text.ts';
import { namesIn } from './texts.ts';

/** What a chat can begin as: an agent the person has described in a file of its own, or a profile of the agent's settings. */
export interface OwnAgent {
  name: string;
  about: string;
  side: SideName;
  words: string;
  /** Its own; null: that of the chat. */
  model: string | null;
  /** Of a profile. */
  settings?: Record<string, string | number | boolean>;
}

/** Those of the project first; of one name only the first counts, as the agents themselves have it. */
export function ownAgentsOf(look: Look, agent: string): OwnAgent[] {
  const parts = look.parts.filter((part) => part.agent.id === agent).sort((a, b) => Number(b.side === 'project') - Number(a.side === 'project'));
  const all = parts.flatMap(({ side, at }): OwnAgent[] => [
    ...(at.helpers ? readHelper(look, at.helpers).map((one) => ({ ...one, side })) : []),
    ...(at.profiles ? profilesIn(at.profiles).map((one) => ({ ...one, side })) : []),
  ]);
  return all.filter(({ name }, index) => all.findIndex((one) => one.name === name) === index);
}

function profilesIn({ folder, ending }: { folder: string; ending: string }): Omit<OwnAgent, 'side'>[] {
  return namesIn(folder).filter((file) => file.endsWith(ending) && file !== ending).flatMap((file) => {
    try {
      const said = Object.entries(readSettings('toml', readFileSync(path.join(folder, file), 'utf8')) as Record<string, unknown>);
      const settings = Object.fromEntries(said.filter((entry): entry is [string, string | number | boolean] => isPlain(entry[1]) && !ours.has(entry[0])));
      return [{ name: file.slice(0, -ending.length), about: [settings.model, settings.model_reasoning_effort].filter(Boolean).join(', '), words: '', model: null, settings }];
    } catch {
      // Nobody can read it, so nothing can begin with it.
      return [];
    }
  });
}
/** Whole tables stay behind: servers and their keys belong into no other file. */
const isPlain = (value: unknown) => ['string', 'number', 'boolean'].includes(typeof value);
/** What an agent may do, the person says in the chat. */
const ours = new Set(['sandbox_mode', 'approval_policy', 'approvals_reviewer']);
