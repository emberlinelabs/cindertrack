import type { ModelInfo, Query, SDKUserMessage, SlashCommand } from '@anthropic-ai/claude-agent-sdk';

import type { BroughtAgent } from '../../protocol/agent-files.ts';
import type { AgentCommand } from '../../protocol/services.ts';
import type { ModelChoice } from '../contract.ts';
import { asStandard } from '../standard.ts';
import { environmentFor, withoutKeys } from './environment.ts';
import { programOf } from './find.ts';
import { sdk } from './sdk.ts';

/** From cheap to dear. A family nobody knows yet counts as the dearest, so that "no dearer than" never lets it in unseen. */
const families = ['haiku', 'sonnet', 'opus', 'fable'];

/** "Opus" is what the program says, and `claude-opus-5-6` what it runs: a person wants to see "Opus 5.6". */
function labelOf(said: string, name: string): string {
  const [, family, major, minor] = /^claude-([a-z]+)-(\d{1,2})(?:-(\d{1,2}))?(?!\d)/.exec(name) ?? [];
  return family && !/\d/.test(said.replace(/\(.*\)/, '')) ? said.replace(new RegExp(`\\b${family}\\b`, 'i'), (word) => `${word} ${major}${minor ? `.${minor}` : ''}`) : said;
}

export function choiceOf(info: ModelInfo): ModelChoice {
  const name = info.resolvedModel ?? info.value;
  const family = families.findIndex((one) => name.includes(one));
  const generation = Number(/-(\d+)(?:-|\[|$)/.exec(name)?.[1]);
  return {
    id: info.value,
    label: labelOf(info.displayName, name),
    ...(name !== info.value && { runsAs: name }),
    ...(info.description && { note: info.description }),
    efforts: info.supportedEffortLevels ?? [],
    // Measured, not told: what is sent when nobody chooses.
    defaultEffort: info.supportsEffort ? (generation >= 5 ? 'medium' : 'high') : null,
    fast: info.supportsFastMode ?? false,
    context: name.endsWith('[1m]') || info.value.endsWith('[1m]') ? 1_000_000 : null,
    rank: family < 0 ? families.length + 1 : family + 1,
  };
}

// A question to the program needs a prompt that never says anything: with a word, it would begin a chat.
async function* silence(): AsyncGenerator<SDKUserMessage> {
  await new Promise(() => {});
}

/** Asks the program itself, without a word to a model and without a chat. */
export async function ask<T>(given: NodeJS.ProcessEnv, cwd: string | undefined, question: (asked: Query) => Promise<T>): Promise<T> {
  const environment = environmentFor(given);
  const { query } = await sdk(given);
  const abortController = new AbortController();
  const asked = query({
    prompt: silence(),
    options: {
      abortController, cwd, env: environment, pathToClaudeCodeExecutable: programOf(environment), persistSession: false, strictMcpConfig: true,
      settingsDelivery: 'argv', settings: { disableAllHooks: true, env: withoutKeys(given) },
    },
  });
  const limit = setTimeout(() => abortController.abort(new Error('No answer within 10 s')), 10_000);
  try {
    return await question(asked);
  } finally {
    clearTimeout(limit);
    asked.close();
  }
}

/** The models this account may use. */
export async function models(given: NodeJS.ProcessEnv): Promise<ModelChoice[]> {
  // The library keeps this question out of its types. Its answer heeds the person's own settings, the list does not.
  const [infos, standard] = await ask(given, undefined, (asked) => Promise.all([
    asked.supportedModels(),
    (asked as Query & { getSettings?(): Promise<{ applied?: { model: string; effort?: string | null } }> }).getSettings?.().then(({ applied }) => applied, () => undefined),
  ]));
  // `default` is what is taken when nobody chooses, and stands in the list by its own name too.
  const choices = infos.filter((info) => info.value !== 'default').map(choiceOf);
  const its = choices.find(({ id, runsAs = id }) => runsAs === standard?.model);
  return choices.map((one) => (one === its ? asStandard(one, standard?.effort) : one));
}

/** How it can be told to speak and work: what comes with the program, and what the person has written. */
export const styles = (given: NodeJS.ProcessEnv): Promise<string[]> => ask(given, undefined, async (asked) => (await asked.initializationResult()).available_output_styles);

/** Those of the person, of the folder and of plugins are told among them; the core knows its own first. */
export async function agents(given: NodeJS.ProcessEnv, folder: string): Promise<BroughtAgent[]> {
  const all = await ask(given, folder, (asked) => asked.supportedAgents());
  return all.map(({ name, description }) => ({ name, about: description }));
}

const letters = { '&lt;': '<', '&gt;': '>', '&amp;': '&' };
const plain = (text: string) => text.replaceAll(/&(?:lt|gt|amp);/g, (one) => letters[one as keyof typeof letters]).trim();

/** The program writes for its own terminal: who wrote a command stands in brackets round its note, and some are only there for itself. */
export function commandOf({ name, description, argumentHint }: Pick<SlashCommand, 'name' | 'description' | 'argumentHint'>): AgentCommand | null {
  if (name.startsWith('_') || description.startsWith('(removed)')) return null;
  const whose = / \((user|project)\b[^()]*\)$/.exec(description);
  const note = plain(name.includes(':') ? description.replace(/^\([^()]+\) /, '') : description.slice(0, whose?.index));
  return { name, note: note || null, hint: plain(argumentHint) || null, ...(whose && { whose: whose[1] === 'user' ? 'person' : 'project' }) };
}

export async function commands(given: NodeJS.ProcessEnv, folder: string): Promise<AgentCommand[]> {
  const all = await ask(given, folder, (asked) => asked.supportedCommands());
  return all.flatMap((one) => commandOf(one) ?? []);
}
