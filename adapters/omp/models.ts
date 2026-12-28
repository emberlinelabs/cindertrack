import type { AgentCommand } from '../../protocol/services.ts';
import { bringsOf } from '../brings.ts';
import type { ModelChoice } from '../contract.ts';
import { homeOf } from '../pi/find.ts';
import { choicesOf, nameOf, type PiModel } from '../pi/models.ts';
import { usableOmp } from './find.ts';
import { agentFolderOf } from './folders.ts';
import { startOmp } from './link.ts';
import { ompPlaces } from './places.ts';

export interface OmpModel extends PiModel { thinking?: { efforts?: string[] } }

const levels = ['minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
const effortsOf = ({ thinking }: OmpModel): string[] => (thinking?.efforts?.length ? ['off', ...levels.filter((level) => thinking.efforts!.includes(level))] : []);

const askLimit = 30_000;
/** Asks an OMP that keeps no chat. Its extensions stay: some bring the only models a person has. */
async function ask<T>(file: string, environment: NodeJS.ProcessEnv, folder: string, args: string[], questions: string[], answer: (...answers: any[]) => T): Promise<T> {
  const link = startOmp({ path: file, folder, environment, args: ['--no-session', '--no-lsp', ...args] });
  try {
    await link.begun;
    return answer(...(await Promise.all(questions.map((type) => link.ask({ type }, askLimit)))));
  } finally {
    await link.end();
  }
}

/** `standard` is the model and effort OMP takes by itself. */
export const askOmp = (file: string, environment: NodeJS.ProcessEnv): Promise<{ models: OmpModel[]; standard: { model: string | null; effort: string } }> =>
  ask(file, environment, homeOf(environment), ['--no-skills', '--no-rules', '--no-context-files'], ['get_available_models', 'get_state'], ({ models }, state) => (
    { models, standard: { model: models.length && state.model ? nameOf(state.model) : null, effort: state.thinkingLevel } }));

const keepFor = 60_000;
/** One list for each folder of OMP. */
const kept = new Map<string, { askedAt: number; list: Promise<ModelChoice[]> }>();
export const forgetModels = (): void => kept.clear();

/** `known`: the program, for one who has just looked at it. `find` asks first, and what it hears is still fresh when the models are wanted. */
export function models(environment: NodeJS.ProcessEnv, known?: string): Promise<ModelChoice[]> {
  const key = JSON.stringify([environment.PATH, agentFolderOf(environment)]);
  const before = kept.get(key);
  if (before && Date.now() - before.askedAt < keepFor) return before.list;
  const list = (async () => {
    const { models: all, standard } = await askOmp(known ?? (await usableOmp(environment)), environment);
    return choicesOf(all, standard.model, effortsOf);
  })();
  kept.set(key, { askedAt: Date.now(), list });
  list.catch(() => kept.delete(key));
  return list;
}

export async function commands(environment: NodeJS.ProcessEnv, folder: string): Promise<AgentCommand[]> {
  // OMP would start what the folder brings along, and here nobody can be asked whether it may.
  const at = bringsOf(ompPlaces, folder, { home: homeOf(environment), environment }).length > 0 ? homeOf(environment) : folder;
  return ask(await usableOmp(environment), environment, at, [], ['get_available_commands'], ({ commands: all }) =>
    (all as { name: string; description?: string; input?: { hint?: string } }[]).map(({ name, description, input }) => ({ name, note: description || null, hint: input?.hint || null })));
}
