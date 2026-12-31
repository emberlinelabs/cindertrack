import { lstatSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { parseEnv } from 'node:util';
import { z } from 'zod';

import { isPaying, isReservedName, keysApartOf, reservedWord } from '../adapters/reserved.ts';
import { EnvironmentTakeWishSchema, EnvironmentWishSchema, type EnvironmentAnswer, type EnvironmentFile } from '../protocol/more-settings.ts';
import type { Topic } from '../protocol/wire.ts';
import { hide } from './agent-files/secrets.ts';
import { check, type Route } from './http.ts';
import { Refusal } from './refusal.ts';
import type { Store } from './store/open.ts';

/**
 * What a person lays over the environment of their shell, for one agent or for one project. Its values stand sealed in the database (`store/seal.ts`) and
 * leave the core only into programs it starts.
 */

const KeptSchema = z.object({ env: z.record(z.string(), z.string()).default({}), args: z.array(z.string()).default([]) });
interface Kept extends z.infer<typeof KeptSchema> {
  /** Names whose value cannot be read: it was sealed with a key that is gone. They stay until the person enters or removes them. */
  lost: string[];
}
const ScopeSchema = z.object({ project: z.string().optional(), agent: z.string().optional() });
type Scope = z.infer<typeof ScopeSchema>;

const mostBytes = 256 * 1024;
export const mostNames = 500;

export type Environments = ReturnType<typeof environmentsOn>;

/** `inFolder`: what programs get by the folder they are started in. `ofAccount`: the account of `gh` that was chosen for it, unless the person has set another key by hand; only for agents and terminals, and not for a check or a hook. `signedInAs`: one of several accounts with the agent itself. */
export function environmentsOn(store: Pick<Store, 'settings' | 'seal' | 'environments'>, own: () => NodeJS.ProcessEnv, inFolder: (folder: string | undefined) => Record<string, string> = () => ({}), ofAccount: typeof inFolder = () => ({}), signedInAs: (agent: string, account: string | undefined, given: NodeJS.ProcessEnv) => Record<string, string> = () => ({})) {
  const row = ({ agent, project }: Scope): [scope: string, name: string] => (project === undefined ? ['all', `start-with:${agent}`] : [project, 'environment']);
  const stored = (scope: Scope) => KeptSchema.safeParse(store.settings.get(...row(scope)) ?? {}).data ?? { env: {}, args: [] };
  function kept(scope: Scope): Kept {
    const { env, args } = stored(scope);
    const opened = Object.entries(env).map(([name, value]) => [name, store.seal.open(value)] as const);
    return {
      env: Object.fromEntries(opened.filter((one): one is readonly [string, string] => one[1] !== null)), args,
      lost: opened.filter(([, value]) => value === null).map(([name]) => name),
    };
  }
  return {
    kept,
    /** Where a value cannot be read any more, with the names of those. */
    lost(): (Scope & { names: string[] })[] {
      return store.environments().map(({ scope, name }) => (scope === 'all' ? { agent: name.slice('start-with:'.length) } : { project: scope }))
        .map((scope) => ({ ...scope, names: kept(scope).lost })).filter(({ names }) => names.length > 0);
    },
    keep(scope: Scope, { env, args, lost }: Kept): void {
      const before = stored(scope).env;
      const sealed = { ...Object.fromEntries(lost.map((name) => [name, before[name]!])), ...Object.fromEntries(Object.entries(env).map(([name, value]) => [name, store.seal.close(value)])) };
      store.settings.set(...row(scope), Object.keys(sealed).length + args.length > 0 ? { env: sealed, args } : null);
    },
    /** The person's own shell, over it what was set for the agent, and over that what was set for the project. `account`: the one of a chat; left out, the person's own. */
    of({ agent, project, folder, account }: Scope & { folder?: string; account?: string | undefined } = {}): NodeJS.ProcessEnv {
      const given = {
        ...own(),
        ...(agent !== undefined && ofAccount(folder)),
        ...(agent !== undefined && kept({ agent }).env),
        ...(project !== undefined && kept({ project }).env),
        ...inFolder(folder),
      };
      return agent === undefined ? given : { ...given, ...signedInAs(agent, account, given) };
    },
    /** For a shell of the project, which has the person's own from its start files. */
    ofProject: (project: string | null, folder?: string): Record<string, string> => ({ ...ofAccount(folder), ...(project !== null && kept({ project }).env), ...inFolder(folder) }),
    argsOf: (agent: string): string[] => stored({ agent }).args,
  };
}

/** Null: it can be set. */
export function whyNot(name: string, value: string, agent: string | null): string | null {
  if (name.length > 200) return 'A name has at most 200 characters.';
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) return 'A name has letters, digits and "_", and does not begin with a digit.';
  if (isReservedName(name, agent)) return `CinderTrack needs "${name}" itself. It cannot be set here.`;
  if (value.includes('\0')) return `The value of "${name}" cannot stand in an environment.`;
  if (value.length > 32_768) return `The value of "${name}" is too long.`;
  return null;
}

export function environmentRoutes({ store, environments, news, isFixed = () => false, lookAgain }: {
  store: Store;
  environments: Environments;
  news(...topics: Topic[]): void;
  /** Names that keep an invited person's programs apart from the owner's. */
  isFixed?(name: string): boolean;
  /** Another key or address may mean another sign-in and other models. */
  lookAgain(agent: string): void;
}): Route[] {
  const shownOf = (env: Record<string, string>) => hide({ env }).shown.env!;
  const folderOf = (id: string): string =>
    store.shown.projects(store.projects.list()).find((project) => project.id === id)?.path ?? refuse(404, 'not-found', 'There is no such project.');

  function scopeOf(asked: Scope): Scope {
    if ((asked.project === undefined) === (asked.agent === undefined)) refuse(400, 'not-understood', 'Name a project or an agent.');
    if (asked.project !== undefined) folderOf(asked.project);
    return asked;
  }

  function answer(scope: Scope): EnvironmentAnswer {
    const { env, args, lost } = environments.kept(scope);
    const shown = shownOf(env);
    const apart = scope.agent === undefined ? undefined : keysApartOf(scope.agent);
    const all = apart && environments.of(scope);
    const byKey = apart && { name: apart.word, on: all![apart.word] === '1', found: apart.keys.find((name) => all![name]) ?? null };
    const pays = (name: string) => isPaying(name) && !(byKey?.on === false && apart!.keys.includes(name));
    const isOurs = (chat: { projectId: string; adapter: string }) => (scope.project === undefined ? chat.adapter === scope.agent : chat.projectId === scope.project);
    return {
      names: [...Object.keys(env), ...lost].filter((name) => name !== apart?.word || lost.includes(name)).sort().map((name) => ({ name, shown: shown[name] ?? '', pays: pays(name), ...(lost.includes(name) && { lost: true }) })),
      args: scope.project === undefined ? args : null,
      files: scope.project === undefined ? [] : filesIn(folderOf(scope.project)),
      living: store.chats.lines().filter((chat) => isOurs(chat) && store.chats.get(chat.id)!.runOver === false).length,
      ...(byKey && { byKey }),
    };
  }

  const whyNotHere: typeof whyNot = (name, value, agent) => (isFixed(name) ? `CinderTrack needs "${name}" itself. It cannot be set here.` : whyNot(name, value, agent));

  function change({ set, remove, args, ...asked }: z.infer<typeof EnvironmentWishSchema>): EnvironmentAnswer {
    const scope = scopeOf(asked);
    const now = environments.kept(scope);
    for (const [name, value] of Object.entries(set)) {
      const why = whyNotHere(name, value, scope.agent ?? null);
      if (why) refuse(400, 'cannot', why);
    }
    if (args) {
      if (scope.agent === undefined) refuse(400, 'cannot', 'Only an agent has a command line.');
      const reserved = reservedWord(scope.agent, args);
      if (reserved) refuse(400, 'cannot', `CinderTrack decides about "${reserved}" itself, by what is chosen in the chat. It cannot be added here.`);
      if (args.some((arg) => arg === '' || /[\0\r\n]/.test(arg))) refuse(400, 'cannot', 'An argument is one line, and not empty.');
      if (hide({ args }).behind.size > 0) refuse(400, 'secret', 'An argument looks like a secret, and every program of this computer can read the command line. Put it into the environment.');
    }
    const env = Object.fromEntries(Object.entries({ ...now.env, ...set }).filter(([name]) => !remove.includes(name)));
    if (Object.keys(env).length > mostNames) refuse(400, 'too-many', `At most ${mostNames} names.`);
    environments.keep(scope, { env, args: args ?? now.args, lost: now.lost.filter((name) => !Object.hasOwn(set, name) && !remove.includes(name)) });
    news('settings');
    if (scope.agent !== undefined) lookAgain(scope.agent);
    return answer(scope);
  }

  function readFile(project: string, file: string): Record<string, string> {
    const folder = folderOf(project);
    if (!filesIn(folder).includes(file)) refuse(404, 'not-found', 'There is no such file in the project.');
    return parseEnv(readFileSync(path.join(folder, file), 'utf8')) as Record<string, string>;
  }

  function look(project: string, file: string): EnvironmentFile {
    const found = readFile(project, file);
    const { env } = environments.kept({ project });
    const shown = shownOf(found);
    return {
      rows: Object.entries(found).slice(0, 1000).map(([name, value]) => {
        const why = whyNotHere(name, value, null);
        const state = why ? 'refused' : !Object.hasOwn(env, name) ? 'new' : env[name] === value ? 'same' : 'other';
        return { name: name.slice(0, 200), shown: shown[name]!, pays: isPaying(name), state, why };
      }),
    };
  }

  const FileSchema = EnvironmentTakeWishSchema.pick({ project: true, file: true });
  return [
    { method: 'GET', path: '/api/settings/environment', for: 'device', run: ({ query }) => ({ body: answer(scopeOf(check(ScopeSchema, Object.fromEntries(query)))) }) },
    { method: 'POST', path: '/api/settings/environment', for: 'device', secret: true, takes: 1024 * 1024, run: ({ body }) => ({ body: change(check(EnvironmentWishSchema, body)) }) },
    {
      method: 'GET',
      path: '/api/settings/environment/file',
      for: 'device',
      run({ query }) {
        const { project, file } = check(FileSchema, Object.fromEntries(query));
        return { body: look(project, file) };
      },
    },
    {
      method: 'POST',
      path: '/api/settings/environment/file',
      for: 'device',
      run({ body }) {
        const { project, file, take } = check(EnvironmentTakeWishSchema, body);
        const found = readFile(project, file);
        const set = Object.fromEntries(take.flatMap((name) => (Object.hasOwn(found, name) ? [[name, found[name]!]] : [])));
        return { body: change({ project, set, remove: [] }) };
      },
    },
  ];
}

/** Files such as `.env` and `.env.local`, not the patterns beside them. A link that leads out of the project is none of them. */
function filesIn(folder: string): string[] {
  try {
    const real = realpathSync(folder);
    return readdirSync(folder).filter((name) => {
      if (!/^\.env(\.[\w.-]+)?$/.test(name) || /\.(example|sample|template|dist)$/.test(name)) return false;
      const file = path.join(real, name);
      if (!lstatSync(file).isFile() && !(lstatSync(file).isSymbolicLink() && realpathSync(file).startsWith(real + path.sep))) return false;
      return lstatSync(realpathSync(file)).size <= mostBytes;
    }).sort();
  } catch {
    return [];
  }
}

function refuse(status: number, code: string, text: string): never {
  throw new Refusal(status, code, text);
}
