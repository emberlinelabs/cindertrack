import { homedir } from 'node:os';
import path from 'node:path';
import { z } from 'zod';

import { bringsOf, rowIds, startsIn } from '../adapters/brings.ts';
import { abouts } from '../adapters/index.ts';
import type { Places } from '../adapters/places.ts';
import { isKept } from '../protocol/events.ts';
import { TrustWishSchema, type Brought, type Trust } from '../protocol/trust.ts';
import type { Topic } from '../protocol/wire.ts';
import { insist, type Grounds } from './files/grounds.ts';
import { agreeGit, programsIn, repositoryAt } from './git/programs.ts';
import { check, type Route } from './http.ts';
import { Refusal } from './refusal.ts';
import { commandsBroughtBy, stepsBroughtBy } from './shells/around.ts';
import { serversBroughtBy } from './shells/dev-servers.ts';
import type { Store } from './store/open.ts';
import { surfacesBroughtBy } from './surfaces/saved.ts';

/**
 * The one question for each project: does the person trust what its folder brings along? What was answered stands here, by the ids of the
 * things it was about, so that a changed one is asked about again. Whatever would start one of them looks here first.
 */

const KeptSchema = z.object({ yes: z.array(z.string()), no: z.array(z.string()) });

export interface TrustPorts {
  store: Store;
  grounds: Grounds;
  environment(of: { project: string }): NodeJS.ProcessEnv;
  /** Of the agents the person has added. */
  ownPlaces(): Places[];
  /** Nobody is asked about what an agent would start that is not on this computer. */
  isMissing?(agent: string): boolean;
  news(...topics: Topic[]): void;
  /** The person's home folder: what lies there is theirs. */
  home?: string;
  /** A rule the person wrote says no to these words, or wants to be asked. */
  isOverruled?(projectId: string, words: string): boolean;
}
export type TrustOf = ReturnType<typeof trustOn>;

export function trustOn({ store, grounds, environment, ownPlaces, isMissing = () => false, news, home = homedir(), isOverruled = () => false }: TrustPorts) {
  const keptOf = (projectId: string) => KeptSchema.safeParse(store.settings.get(projectId, 'trust')).data ?? { yes: [], no: [] };
  const projects = () => store.projects.list();

  function folderOf(projectId: string, chatId: string | null): string {
    const project = store.shown.projects(store.projects.list()).find(({ id }) => id === projectId);
    const chat = chatId === null ? null : store.chats.get(chatId);
    if (!project || (chatId !== null && chat?.projectId !== projectId)) throw new Refusal(404, 'not-found', 'There is no such project or chat.');
    const folder = chat?.folder ?? project.path;
    insist(grounds, folder);
    return folder;
  }

  const placesOfAll = () => [...abouts().flatMap(({ places }) => places ?? []), ...ownPlaces()];
  const ofAgents = (projectId: string, folder: string, only?: string) => placesOfAll().filter(({ id }) => (only === undefined ? !isMissing(id) : id === only))
    .flatMap((places) => bringsOf(places, folder, { home, environment: environment({ project: projectId }) }).map((one) => ({ ...one, agent: places.label })));

  /** Rows that answers "for this project" have written into the agents' files: the person has seen their words. */
  const answered = (projectId: string) => store.asks.rules().filter((rule) => rule.projectId === projectId && rule.lasts === 'project' && rule.allows && !isKept(rule.choiceId))
    .flatMap(({ adapter, rule }) => [...new Set([rule, ...rule.split(', ')])].flatMap((row) => rowIds(adapter, row)));
  /** Rules for exactly what was asked, which we keep ourselves, of this agent. */
  const kept = (projectId: string, adapter: string) => store.asks.rules().flatMap((rule) => (rule.projectId === projectId && rule.adapter === adapter && isKept(rule.choiceId) && !isOverruled(projectId, rule.rule) ? [rule.choiceId] : []));
  const agreed = (projectId: string): string[] => [...keptOf(projectId).yes, ...answered(projectId)];

  async function broughtBy(projectId: string, folder: string): Promise<Brought[]> {
    const ofGit = (await programsIn(folder)).map(({ id, name, runs, file }): Brought => ({ id, kind: 'git', agent: null, name, runs, file: file ? path.relative(folder, file) : name.includes('.') ? '.git/config' : `.git/hooks/${name}` }));
    return [...ofAgents(projectId, folder), ...commandsBroughtBy(folder), ...stepsBroughtBy(folder), ...serversBroughtBy(folder), ...surfacesBroughtBy(folder), ...ofGit];
  }

  async function of(projectId: string, chatId: string | null): Promise<Trust> {
    const brought = await broughtBy(projectId, folderOf(projectId, chatId));
    const yes = new Set(agreed(projectId));
    const no = new Set(keptOf(projectId).no);
    const left = brought.filter(({ id }) => !yes.has(id));
    return { brought, state: brought.length === 0 ? 'none' : left.length === 0 ? 'yes' : left.every(({ id }) => no.has(id)) ? 'files' : 'open' };
  }

  /** Every Git of ours asks there (`git/programs.ts`). Two projects may be parts of one repository. */
  function tellGit(): void {
    const all = Map.groupBy(projects(), (project) => repositoryAt(project.path));
    for (const [repository, its] of all) if (repository !== null) agreeGit(repository, its.flatMap(({ id }) => keptOf(id).yes));
  }

  async function answer(projectId: string, chatId: string | null, ids: string[], yes: boolean): Promise<void> {
    const brought = await broughtBy(projectId, folderOf(projectId, chatId));
    const known = ids.filter((id) => brought.some((one) => one.id === id));
    if (known.length < ids.length) throw new Refusal(409, 'changed', 'The folder brings something else along now. Look at it again.');
    const kept = keptOf(projectId);
    const without = (list: string[]) => list.filter((id) => !known.includes(id));
    store.settings.set(projectId, 'trust', yes ? { yes: [...without(kept.yes), ...known], no: without(kept.no) } : { yes: without(kept.yes), no: [...without(kept.no), ...known] });
    tellGit();
    // Whoever is at work there was started by the old answer, so the next turn gets a new process.
    for (const { id, projectId: its } of store.chats.lines()) if (its === projectId && !store.chats.get(id)!.runOver) store.chats.change(id, { runStale: true });
    news('projects', 'agents');
  }

  tellGit();
  const routes: Route[] = [
    { method: 'GET', path: '/api/projects/:id/trust', for: 'device', run: async ({ params, query }) => ({ body: await of(params.id!, query.get('chat')) }) },
    {
      method: 'POST',
      path: '/api/projects/:id/trust',
      for: 'device',
      async run({ params, query, body }) {
        const { ids, yes } = check(TrustWishSchema, body);
        await answer(params.id!, query.get('chat'), ids, yes);
        return { body: await of(params.id!, query.get('chat')) };
      },
    },
  ];
  return {
    routes,
    of,
    answer,
    agreed,
    /** For the start of an agent in a chat of this project. */
    forAgent: (projectId: string, adapter: string): string[] => [...agreed(projectId), ...kept(projectId, adapter)],
    tellGit,
    /** Where in this folder an agent the person has would find something to start. */
    startsIn: (projectId: string, folder: string): string[] => placesOfAll().filter(({ id }) => !isMissing(id)).flatMap((places) => startsIn(places, folder, { home, environment: environment({ project: projectId }) })),
    /** Whether this agent takes along what the project brings for it. */
    letsLoad: (projectId: string, adapter: string): boolean => {
      const yes = agreed(projectId);
      return ofAgents(projectId, folderOf(projectId, null), adapter).every(({ id }) => yes.includes(id));
    },
    /** Refuses the words of a quick command that came with the folder, whoever sends them, until the person has agreed to them. */
    insistLine(projectId: string, folder: string, line: string): void {
      const its = commandsBroughtBy(folder).filter(({ runs }) => runs === line.trim());
      const yes = agreed(projectId);
      if (its.length > 0 && !its.some(({ id }) => yes.includes(id))) throw new Refusal(403, 'not-agreed', 'This command came with the folder, and nobody has agreed to it yet.', { ids: its.map(({ id }) => id) });
    },
    /**
     * Runs what the person changes in the project's own files by hand: what they write there themselves needs no question. `isTheirs`: for work that
     * takes a while, in which somebody else may write there too.
     */
    async byHand<T>(projectId: string, work: () => T | Promise<T>, isTheirs: (one: Brought, before: readonly Brought[]) => boolean = () => true): Promise<T> {
      const before = (await of(projectId, null)).brought;
      const result = await work();
      const after = (await of(projectId, null)).brought;
      const yes = agreed(projectId);
      // Some files count as a whole: what is another one now may still hold what nobody has agreed to.
      const open = before.filter(({ id }) => !yes.includes(id) && !after.some((one) => one.id === id));
      const fresh = after.filter((one) => !before.some(({ id }) => id === one.id) && !open.some(({ agent, file }) => agent === one.agent && file === one.file) && isTheirs(one, before)).map(({ id }) => id);
      if (fresh.length > 0) await answer(projectId, null, fresh, true);
      return result;
    },
  };
}
