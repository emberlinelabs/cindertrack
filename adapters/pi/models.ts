import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

import type { AgentCommand } from '../../protocol/services.ts';
import type { ModelChoice } from '../contract.ts';
import { asStandard } from '../standard.ts';
import { homeOf, usablePi } from './find.ts';
import { startPi } from './link.ts';
import { checkKeys } from './own.ts';

export interface PiModel {
  id: string;
  name?: string;
  provider: string;
  type?: string;
  reasoning?: boolean;
  thinkingLevelMap?: Record<string, string | null>;
  input?: string[];
  contextWindow?: number;
  cost?: { input?: number; output?: number };
}

export const nameOf = (model: { provider: string; id: string }) => `${model.provider}/${model.id}`;

const levels = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];

export function effortsOf({ reasoning, thinkingLevelMap: map = {} }: PiModel): string[] {
  if (!reasoning) return [];
  return levels.filter((level) => (level === 'xhigh' || level === 'max' ? typeof map[level] === 'string' : map[level] !== null));
}

const silent = (file: string, environment: NodeJS.ProcessEnv, folder: string) => startPi({
  path: file, folder, environment: { ...environment, PI_OFFLINE: '1' }, args: ['--no-session', '--no-mcp', '--no-approve'],
});

export async function commands(environment: NodeJS.ProcessEnv, folder: string): Promise<AgentCommand[]> {
  const link = silent(await usablePi(environment), environment, folder);
  try {
    const { commands: all } = await link.ask({ type: 'get_commands' }, 10_000);
    return (all as { name: string; description?: string }[]).map(({ name, description }) => ({ name, note: description || null, hint: null }));
  } finally {
    await link.end();
  }
}

/** Asks a Pi that keeps nothing and loads nothing of a project. `standard` is the model and effort Pi takes by itself. */
export async function askPi(file: string, environment: NodeJS.ProcessEnv): Promise<{ models: PiModel[]; standard: { model: string | null; effort: string } }> {
  const link = silent(file, environment, homeOf(environment));
  try {
    const [state, { models }] = await Promise.all([link.ask({ type: 'get_state' }, 10_000), link.ask({ type: 'get_available_models' }, 10_000)]);
    // Models that decide or draw are no partners for a chat.
    const chat = (models as PiModel[]).filter((model) => !model.type || model.type === 'chat');
    return { models: chat, standard: { model: chat.length && state.model ? nameOf(state.model) : null, effort: state.thinkingLevel } };
  } finally {
    await link.end();
  }
}

/** Has Pi fetch its catalogue anew. Without a network the saved one stays, and Pi says nothing. */
export async function fetchCatalogue(file: string, environment: NodeJS.ProcessEnv): Promise<void> {
  checkKeys(environment);
  await promisify(execFile)(file, ['update', '--models'], { env: environment, timeout: 10_000 }).catch(() => {});
}

/** Pi knows whoever serves a model only by an id. */
const makers: Record<string, string> = { 'opencode-go': 'OpenCode Go', opencode: 'OpenCode API', openrouter: 'OpenRouter', anthropic: 'Anthropic', openai: 'OpenAI', google: 'Google', xai: 'xAI', groq: 'Groq', deepseek: 'DeepSeek', mistral: 'Mistral' };

export function choicesOf<T extends PiModel>(models: T[], standard: { model: string | null; effort: string }, efforts: (model: T) => string[] = effortsOf): ModelChoice[] {
  const price = ({ cost }: PiModel) => (cost?.input ?? 0) + (cost?.output ?? 0);
  const byPrice = models.toSorted((a, b) => price(a) - price(b));
  return models.map((model): ModelChoice => ({
    id: nameOf(model), label: model.name || model.id, note: makers[model.provider] ?? model.provider, maker: makers[model.provider] ?? model.provider, efforts: efforts(model), defaultEffort: null, fast: false,
    context: model.contextWindow || null, rank: byPrice.indexOf(model),
  })).map((one) => (one.id === standard.model ? asStandard(one, standard.effort) : one));
}

const fetchEvery = 4 * 60 * 60_000;
const keepFor = 60_000;
/** One list for each home of Pi. */
const kept = new Map<string, { fetchedAt: number; askedAt: number; list: Promise<ModelChoice[]>; last: ModelChoice[] | null }>();

/** The catalogue is fetched again too. What was told last stays, for a Pi that does not answer. */
export function forgetModels(): void {
  for (const entry of kept.values()) entry.askedAt = entry.fetchedAt = 0;
}

/** `known`: the program, for one who has just looked at it. `find` asks first, and what it hears is still fresh when the models are wanted. */
export async function models(environment: NodeJS.ProcessEnv, known?: string): Promise<ModelChoice[]> {
  const key = JSON.stringify([environment.PATH, homeOf(environment), environment.PI_CODING_AGENT_DIR]);
  const now = Date.now();
  const before = kept.get(key);
  if (before && now - before.askedAt < keepFor) return before.list;
  const isDue = !before || now - before.fetchedAt >= fetchEvery;
  const entry = { fetchedAt: isDue ? now : before.fetchedAt, askedAt: now, list: Promise.resolve<ModelChoice[]>([]), last: before?.last ?? null };
  entry.list = (async () => {
    try {
      const file = known ?? (await usablePi(environment));
      if (isDue) await fetchCatalogue(file, environment);
      const { models: all, standard } = await askPi(file, environment);
      return (entry.last = choicesOf(all, standard));
    } catch (error) {
      entry.askedAt = 0;
      if (entry.last) return entry.last;
      throw error;
    }
  })();
  kept.set(key, entry);
  return entry.list;
}
