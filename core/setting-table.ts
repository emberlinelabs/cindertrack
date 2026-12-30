import { statSync } from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';

import type { Adapter } from '../adapters/contract.ts';
import { isBranchName } from '../protocol/git.ts';
import { LevelSchema, SkillIdSchema, WaySchema, type Alone, type Level, type Way } from '../protocol/goals.ts';
import {
  SettingNameSchema, SettingsWishSchema, SettingValuesSchema, type SettingName, type SettingsAnswer, type SettingValues,
} from '../protocol/services.ts';
import { usualBranch } from '../protocol/git.ts';
import { allRings } from '../protocol/rings.ts';
import type { Topic } from '../protocol/wire.ts';
import { asksOthers, type Workflow } from '../protocol/workflows.ts';
import { keepAwake } from './awake.ts';
import { firstFoldFrom, foldEarly, foldFrom } from './chats/early-fold.ts';
import { nameChats, namedBy } from './chats/names.ts';
import { tidyAfter, tidyLanded } from './chats/tidy.ts';
import { goOnSetting } from './chats/queue.ts';
import { suggestNext } from './chats/start.ts';
import { helpersOnStop } from './crew/crew.ts';
import { creditLines } from './git/credits.ts';
import { tellNewer } from './releases.ts';
import { checkLimit } from './goals/check-run.ts';
import { endedIn, worthOf } from './goals/climbed.ts';
import { onWay } from './goals/proofs.ts';
import { check, type Route } from './http.ts';
import { Refusal } from './refusal.ts';
import { changeWay, costs, helpersLeftOn, noWorkflow, standard, type Settings } from './settings.ts';
import { inApp, skillsFor } from './skills/choose.ts';
import type { Shelf } from './skills/shelf.ts';
import type { Store } from './store/open.ts';
import { hearLanguage } from './words/words.ts';

interface Entry<Value> {
  /** What a new person has. */
  first: Value;
  /** A project may set it for itself. */
  perProject: boolean;
  /** Where it stands: a row of the store, or one part of a row; left out: with the way of working (`settings.ts`). */
  row?: string;
  part?: string;
}

const ofWay = <Name extends keyof Way>(name: Name): Entry<Way[Name]> => ({ first: standard[name], perProject: true });
const everywhere = <Value>(first: Value, row: string, part?: string): Entry<Value> => ({ first, perProject: false, row, part });

/** Every setting there is. What each may hold stands in `SettingValuesSchema`. */
export const table: { [Name in SettingName]: Entry<SettingValues[Name]> } = {
  level: ofWay('level'),
  workflow: ofWay('workflow'),
  workflows: everywhere([], 'workflows'),
  wants: ofWay('wants'),
  readFrom: ofWay('readFrom'),
  skills: ofWay('skills'),
  delegation: ofWay('delegation'),
  goals: ofWay('goals'),
  surfaces: ofWay('surfaces'),
  holds: ofWay('holds'),
  caps: ofWay('caps'),
  landing: ofWay('landing'),
  tests: ofWay('tests'),
  goOnAfter: ofWay('goOnAfter'),
  climbs: ofWay('climbs'),
  checkMinutes: { first: checkLimit / 60_000, perProject: true, row: 'checkMinutes' },
  setup: { first: null, perProject: true, row: 'setup' },
  cleanup: { first: null, perProject: true, row: 'cleanup' },
  creditLines: { first: false, perProject: true, row: creditLines },
  language: everywhere(null, 'push-manner', 'language'),
  ringsHidden: everywhere(false, 'push-manner', 'hidden'),
  ringsFor: everywhere(allRings, 'rings-for'),
  layout: everywhere('inline', 'layout'),
  colours: everywhere('computer', 'colours'),
  palette: everywhere('cinder', 'palette'),
  shape: everywhere('cinder', 'shape'),
  startScene: everywhere('forge', 'start-scene'),
  'text-size': everywhere('normal', 'text-size'),
  'talk-size': everywhere('normal', 'talk-size'),
  'talk-space': everywhere('normal', 'talk-space'),
  'talk-width': everywhere('normal', 'talk-width'),
  'font-app': everywhere('', 'font-app'),
  'font-talk': everywhere('', 'font-talk'),
  'font-code': everywhere('', 'font-code'),
  usageAtFoot: everywhere('chat', 'usage-at-foot'),
  'code-size': everywhere('small', 'code-size'),
  'code-lines': everywhere(true, 'code-lines'),
  'code-wrap': everywhere(false, 'code-wrap'),
  sendWith: everywhere('enter', 'send-with'),
  keys: everywhere({}, 'keys'),
  vimKeys: everywhere(false, 'vim-keys'),
  suggestNext: everywhere(false, suggestNext),
  keepAwake: everywhere('working', keepAwake),
  tellNewer: everywhere(true, tellNewer),
  openIn: everywhere('', 'open-in'),
  htmlIn: everywhere('app', 'html-in'),
  thoughts: everywhere(true, 'thoughts'),
  goOnAfterLimit: everywhere(false, goOnSetting),
  foldEarly: everywhere(false, foldEarly),
  foldFrom: everywhere(firstFoldFrom, foldFrom),
  tidyAfter: everywhere('never', tidyAfter),
  tidyLanded: everywhere(false, tidyLanded),
  agentsReadShells: everywhere(false, 'agents-read-shells'),
  helpersOnStop: everywhere('stop', helpersOnStop),
  nameChats: everywhere(false, nameChats),
  namedBy: everywhere(null, namedBy),
  agentsChats: { first: 'off', perProject: true, row: 'agents-chats' },
  agentsChatsWide: { first: false, perProject: true, row: 'agents-chats-wide' },
  agentsShells: { first: false, perProject: true, row: 'agents-shells' },
  // What a chat reads as `MoreTools`, and keeps from its beginning.
  agentsBrowser: { first: false, perProject: true, row: 'moreTools', part: 'browser' },
  agentsLook: { first: false, perProject: true, row: 'moreTools', part: 'looks' },
  agentsSimulator: { first: false, perProject: true, row: 'moreTools', part: 'simulator' },
  agentsScreen: { first: 'asked', perProject: true, row: 'agents-screen' },
  treesIn: { first: '', perProject: true, row: 'trees-in' },
  branchNames: { first: usualBranch, perProject: true, row: 'branch-names' },
};
const names = SettingNameSchema.options;
const isOfWay = (name: SettingName): name is keyof Way => name in WaySchema.shape;
const firstValues = Object.fromEntries(names.map((name) => [name, table[name].first])) as SettingValues;

/** Where a workflow was used that has been taken away: what stood there, and what took its place. */
interface Gone { id: string; scope: string; had: unknown; left: unknown }
const mostGone = 100;

export function settingTable(parts: { store: Store; settings: Settings; shelf: Shelf; agents(): Promise<Adapter[]>; news(...topics: Topic[]): void }) {
  const { store, settings, shelf, agents, news } = parts;
  const { settings: rows } = store;

  /** Undefined: not set in this scope, or by an older version in a way nobody understands. */
  function stored(scope: string, name: SettingName): unknown {
    const { row, part } = table[name];
    let value = rows.get(scope, row!);
    if (part) value = (value as Record<string, unknown> | null)?.[part] ?? null;
    return value !== null && SettingValuesSchema.shape[name].safeParse(value).success ? value : undefined;
  }

  /** Null takes it away. */
  function put(scope: string, name: SettingName, value: unknown): void {
    const { row, part } = table[name];
    if (!part) return rows.set(scope, row!, value);
    const { [part]: _, ...others } = (rows.get(scope, row!) ?? {}) as Record<string, unknown>;
    const next = value === null ? others : { ...others, [part]: value };
    rows.set(scope, row!, Object.keys(next).length > 0 ? next : null);
  }

  function valuesOf(projectId: string | null): SettingValues {
    const others = names.filter((name) => !isOfWay(name)).map((name) => {
      const own = projectId !== null && table[name].perProject ? stored(projectId, name) : undefined;
      return [name, own ?? stored('all', name) ?? table[name].first];
    });
    return { ...Object.fromEntries(others), ...settings.of(projectId ?? 'all') } as SettingValues;
  }

  /** One of those that stand in a row of their own. */
  const valueOf = <Name extends Exclude<SettingName, keyof Way>>(projectId: string, name: Name): SettingValues[Name] =>
    ((table[name].perProject ? stored(projectId, name) : undefined) ?? stored('all', name) ?? table[name].first) as SettingValues[Name];

  function ownIn(scope: string): SettingName[] {
    const ofWay: string[] = settings.ownOf(scope);
    return names.filter((name) => (isOfWay(name) ? ofWay.includes(name) : stored(scope, name) !== undefined));
  }

  const projectOf = (id: string) =>
    store.shown.projects(store.projects.list()).find((project) => project.id === id) ?? refuse(404, 'not-found', 'There is no such project.');

  function skillsOf(projectId: string | null): SettingsAnswer['skills'] {
    // Without a project no folder is looked into: none lies in an empty path below our own data.
    const project = projectId === null ? null : projectOf(projectId);
    const all = Object.fromEntries(SkillIdSchema.options.map((id) => [id, true])) as Way['skills'];
    const chosen = skillsFor({ skills: all }, { path: project?.path ?? path.join(shelf.ours, 'no-project') }, shelf);
    return chosen.map(({ folder, from }, index) => ({
      id: SkillIdSchema.options[index]!,
      // shortcut: four letters a token, right to about a fifth for our English; count them when somebody pays by it.
      tokens: Math.round(statSync(path.join(folder, 'SKILL.md')).size / 40) * 10,
      replacedBy: from === 'repository' ? path.relative(project!.path, folder).split(path.sep).join('/') : null,
      edited: inApp(shelf, SkillIdSchema.options[index]!).from === 'own',
    }));
  }

  /** What goals cost by the level their chat began with. */
  function costsNow(): Partial<Record<Level, number>> {
    const done = store.goals.list().filter((goal) => goal.state === 'done');
    return costs(done.map((goal) => ({ level: settings.ofChat(goal.leadChatId, goal.projectId).level, used: goal.usedShare })));
  }

  async function answer(projectId: string | null): Promise<SettingsAnswer> {
    if (projectId !== null) projectOf(projectId);
    const values = valuesOf(projectId);
    const worth = worthOf(endedIn(store));
    return {
      values,
      own: ownIn(projectId ?? 'all'),
      all: projectId === null ? null : valuesOf(null),
      first: firstValues,
      perProject: names.filter((name) => table[name].perProject),
      skills: skillsOf(projectId),
      costs: costsNow(),
      helpersLeftOn: helpersLeftOn(values, await agents()),
      ...(worth && { worth }),
    };
  }

  function change({ project, set, giveBack }: ReturnType<typeof SettingsWishSchema.parse>): ReturnType<Settings['change']>['moved'] {
    const scope = project ?? 'all';
    if (project !== undefined) {
      projectOf(project);
      const alone = [...Object.keys(set), ...giveBack].find((name) => !table[name as SettingName].perProject);
      if (alone) refuse(400, 'everywhere', `"${alone}" holds for all projects and cannot differ in one.`);
    }
    return store.inOne(() => {
      // Their landing has not begun. One that somebody else gave a landing of its own keeps it, and so does one whose workflow says how it lands.
      const following = store.goals.list().filter(({ id, projectId, state, endedAt, land }) =>
        endedAt === null && state !== 'landing' && !store.settings.get(id, 'byKey') && isDeepStrictEqual(land, settings.of(projectId).landing)
        && ['project', 'pressed'].includes((store.settings.get(id, onWay) as { lands: string } | null)?.lands ?? 'project'));
      const moved = changeAll();
      for (const { id, projectId, land } of following) {
        const { landing } = settings.of(projectId);
        if (!isDeepStrictEqual(land, landing)) store.goals.change(id, { land: landing, changedAt: Date.now() });
      }
      return moved;
    });

    function changeAll() {
      for (const name of giveBack) {
        if (isOfWay(name)) settings.giveBack(scope, name);
        else put(scope, name, null);
      }
      const way: Partial<Way> = {};
      for (const [name, value] of Object.entries(set) as [SettingName, unknown][]) {
        if (value === undefined) continue;
        if (isOfWay(name)) Object.assign(way, { [name]: value });
        else put(scope, name, value);
      }
      const moved = set.workflows ? followWorkflows(set.workflows) : null;
      // As it is kept, whatever an older page still has of it.
      if (way.workflow) way.workflow = settings.workflows().find(({ id }) => id === way.workflow!.id) ?? refuse(404, 'not-found', noWorkflow);
      if (Object.keys(way).length === 0) return moved;
      refuseTogether(way, settings.of(scope));
      if (way.landing?.alone) refuseAlone(way.landing.alone, project === undefined ? null : changeWay(settings.of(scope), way).way);
      return settings.change(scope, way).moved;
    }
  }

  /**
   * Where one of them is used it is used as it is now. Where it is gone, what is checked goes back to the first level that asks for tests; and one that
   * comes back, because the person thought better of it, is used again where nothing else was chosen since.
   */
  function followWorkflows(all: Workflow[]): ReturnType<Settings['change']>['moved'] {
    if (new Set(all.map(({ name }) => name.toLowerCase())).size < all.length) refuse(409, 'exists', 'Two workflows cannot have the same name.');
    let moved: ReturnType<Settings['change']>['moved'] = null;
    const were = (rows.get('all', 'workflowsGone') ?? []) as Gone[];
    const back = were.filter(({ id }) => all.some((one) => one.id === id));
    for (const { scope, had, left } of back) if (isDeepStrictEqual(rows.get(scope, 'way'), left)) rows.set(scope, 'way', had);
    const gone = were.filter((one) => !back.includes(one));
    for (const scope of ['all', ...store.projects.list().map(({ id }) => id)]) {
      const its = settings.ownOf(scope).includes('workflow') ? settings.of(scope).workflow : null;
      const now = its && all.find(({ id }) => id === its.id);
      if (its && !now) {
        const had = rows.get(scope, 'way');
        settings.change(scope, { level: 'saver' });
        gone.push({ id: its.id, scope, had, left: rows.get(scope, 'way') });
      } else if (now && !isDeepStrictEqual(now, its)) moved = settings.change(scope, { workflow: now }).moved ?? moved;
    }
    if (gone.length > 0 || were.length > 0) rows.set('all', 'workflowsGone', gone.length > 0 ? gone.slice(-mostGone) : null);
    return moved;
  }

  const routes: Route[] = [
    { method: 'GET', path: '/api/settings', for: 'device', run: async ({ query, headers }) => {
      hearLanguage(rows, headers['accept-language']);
      return { body: await answer(query.get('project')) };
    } },
    {
      method: 'POST',
      path: '/api/settings',
      for: 'device',
      async run({ body }) {
        const wish = check(SettingsWishSchema, body);
        const moved = change(wish);
        news('settings');
        if (wish.set.tellNewer !== undefined || wish.giveBack.includes('tellNewer')) news('agents', 'restart');
        return { body: { ...(await answer(wish.project ?? null)), moved } };
      },
    },
  ];
  return { routes, valuesOf, valueOf };
}

/** What a person asks for in one breath and cannot be. A single change that only moves another is made, and `moved` says so. */
function refuseTogether(wish: Partial<Way>, now: Way): void {
  const { delegation, wants, caps, level, landing, workflow } = wish;
  if (landing?.into && !isBranchName(landing.into)) refuse(400, 'bad-branch', 'This is no name for a branch.');
  if (level === LevelSchema.enum.own) refuse(400, 'cannot-together', 'This level is not chosen: it is what one has after changing a switch by hand.');
  const checksByOthers = wants?.some((kind) => kind === 'read' || kind === 'tried') || level === 'thorough' || level === 'balanced' || (workflow && asksOthers(workflow));
  if (delegation?.how === 'off' && checksByOthers) refuse(400, 'cannot-together', 'A check by another agent needs delegation. Switch delegation on, or leave out the checks "read" and "tried".');
  if (delegation?.how === 'chosen' && delegation.providers.length === 0) refuse(400, 'cannot-together', 'Delegation to chosen providers needs at least one of them.');
  if (wants?.includes('missing')) refuse(400, 'cannot-together', '"missing" says what was not checked. It cannot be asked for as a proof.');
  const { goal, chat } = caps ?? now.caps;
  if ([goal, chat].some((cap) => cap !== null && !(cap > 0 && cap <= 1))) refuse(400, 'cannot-together', 'A cap is a share of the week: more than 0 % and at most 100 %.');
  if (caps && goal !== null && chat !== null && goal > chat) refuse(400, 'cannot-together', 'A goal cannot be given more than the whole chat it belongs to.');
}

/** What lands without a press has to be proven by the project's own means. `way`: as it would be then; null: of all projects. */
function refuseAlone(rule: Alone, way: Way | null): void {
  if (!way) return refuse(400, 'project-alone', 'Only a project can say which goals land without a press, not all projects at once.');
  if (way.wants.length === 0 && !way.workflow) refuse(400, 'cannot-together', 'The level of this project asks for no proof, so nothing can land without a press. Choose a level that asks for tests first.');
  if (rule.read && way.delegation.how === 'off') refuse(400, 'cannot-together', 'That another agent has read it needs delegation. Switch delegation on first, or leave that line out.');
}

function refuse(status: number, code: string, text: string): never {
  throw new Refusal(status, code, text);
}
