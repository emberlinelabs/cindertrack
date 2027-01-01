import { z } from 'zod';

import { AccountSchema } from './accounts.ts';
import { AgentOptionsSchema, PermissionSchema } from './commands.ts';
import { AttachmentSchema } from './events.ts';
import { LevelSchema, SkillIdSchema, WaySchema } from './goals.ts';
import { ReadSoFarSchema } from './outside.ts';
import { RingsForSchema } from './rings.ts';
import { kinded } from './tagged.ts';
import { ProjectLineSchema } from './wire.ts';
import { mostAgents, mostWorkflows, WorkflowSchema } from './workflows.ts';

/**
 * What the screens ask the core for over HTTP. An answer is named after its route; what is sent to one ends in `Wish`. A refusal is
 * `{ error: { code, text } }` with a status of 400 or more. When an answer has changed, the live line says so with the frame `changed`,
 * and whoever shows it asks again.
 */

/* Projects */

/** `GET /api/projects`: those on the list, in the person's order. */
export const ProjectSchema = ProjectLineSchema.extend({
  /** Its chats that are not archived. */
  chats: z.number().int(),
  /** When something last happened in one of them. */
  lastAt: z.number().nullable(),
});
export type Project = z.infer<typeof ProjectSchema>;

/** `GET /api/projects/:id`, or with `?chat=` the folder this chat works in: asked of Git at that moment, so not for a whole list. */
export const ProjectStateSchema = z.object({
  folder: z.string(),
  missing: z.boolean(),
  repository: z.boolean(),
  /** Null: no repository, or no branch is checked out. */
  branch: z.string().nullable(),
  /** Files that differ from the last commit. */
  changed: z.number().int(),
  /** A merge, rebase, cherry-pick or revert that is half done. */
  busy: z.string().nullable(),
});
export type ProjectState = z.infer<typeof ProjectStateSchema>;

/** An address that is being cloned. It becomes a project by itself when it is `done`. */
export const CloneSchema = z.object({
  id: z.string(),
  /** Without the password it may have had. */
  address: z.string(),
  /** Where it goes to. */
  path: z.string(),
  state: z.enum(['running', 'done', 'failed', 'cancelled']),
  /** From 0 to 1; null while Git does not say. */
  share: z.number().nullable(),
  /** Git's own last line, also why it failed. */
  text: z.string(),
  projectId: z.string().nullable(),
});
export type Clone = z.infer<typeof CloneSchema>;

export const ProjectsSchema = z.object({ projects: z.array(ProjectSchema), clones: z.array(CloneSchema) });

/** `POST /api/projects`. Answers `{ project }`, for `clone` `{ clone }` at once. A folder that is a project already gives that project. */
export const ProjectAddWishSchema = z.discriminatedUnion('kind', [
  kinded('folder', { path: z.string().min(1) }),
  /** Makes the folder `name` in `parent`. */
  kinded('new', { parent: z.string().min(1), name: z.string().min(1) }),
  /** `name`: null takes the one of the address. */
  /** No folder of the person's: each chat in it gets a private one of its own (`looseProject`). It is not in the answer of `GET`. */
  kinded('loose', {}),
  kinded('clone', { address: z.string().min(1).max(2000), parent: z.string().min(1), name: z.string().min(1).nullable().default(null) }),
]);
export type ProjectAddWish = z.input<typeof ProjectAddWishSchema>;
export const ProjectAddedSchema = z.object({ project: ProjectSchema.optional(), clone: CloneSchema.optional() });

/** `POST /api/projects/:id`. `DELETE /api/projects/:id` takes it off the list; no file is touched, and its chats come back with it. */
export const ProjectNameWishSchema = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  /** One emoji; null takes it away. */
  sign: z.string().trim().min(1).max(32).nullable().optional(),
});
/** `POST /api/projects/order`: these stand first and in this order. None: by what was used last, as at the beginning. */
export const ProjectOrderWishSchema = z.object({ ids: z.array(z.string()).max(1000) });
/** `DELETE /api/clones/:id` stops one that runs and takes away what it has written, or takes one that is over off the list. */

/** `GET /api/folders?path=`: the folders in one folder, for choosing a project. No path: the home folder. `~` and `~/x` are understood. */
export const FoldersSchema = z.object({
  path: z.string(),
  /** Null at the top. */
  parent: z.string().nullable(),
  home: z.string(),
  repository: z.boolean(),
  /** The project this folder is. */
  projectId: z.string().nullable(),
  /** By name; hidden ones last. */
  folders: z.array(z.object({
    name: z.string(),
    path: z.string(),
    hidden: z.boolean(),
    repository: z.boolean(),
    /** The system does not let us look into it. */
    closed: z.boolean(),
    projectId: z.string().nullable(),
  })),
  /** There are more than are listed. */
  more: z.boolean(),
});
export type Folders = z.infer<typeof FoldersSchema>;

/* Agents */

/** `GET /api/agents/:id/commands?project=`: what one can type after "/" with this agent, its skills too. The project may have some of its own. */
export const AgentCommandSchema = z.object({
  name: z.string(),
  note: z.string().nullable(),
  /** What may stand behind it, in the agent's words, such as "[file]". */
  hint: z.string().nullable(),
  /** What the message has to say for it, where that is not "/" and the name. */
  sent: z.string().optional(),
  /** Who wrote it, where the agent tells: the folder brings it, or the person has it in all folders. One of a plugin has the plugin's name before a ":". */
  whose: z.enum(['project', 'person']).optional(),
});
export type AgentCommand = z.infer<typeof AgentCommandSchema>;
export const AgentCommandsSchema = z.object({ commands: z.array(AgentCommandSchema) });

export const AgentModelSchema = z.object({
  /** The price class: from cheap to dear within this agent, not to be compared with another's. */
  rank: z.number(),
  /** Tokens of context. */
  context: z.number().nullable(),
  id: z.string(),
  label: z.string(),
  fast: z.boolean(),
  note: z.string().optional(),
  efforts: z.array(z.string()),
  defaultEffort: z.string().nullable(),
  /** What the agent calls it in its turns, where that is not `id`. */
  runsAs: z.string().optional(),
  /** What the agent takes when nobody chooses. */
  isStandard: z.literal(true).optional(),
  /** Who serves it, where an agent offers the models of several: a heading over them. `label` may begin with it, and "/". */
  maker: z.string().optional(),
  /** The person has named it: the agent did not tell of it, so nobody knows its efforts for sure, nor its price. */
  own: z.literal(true).optional(),
  /** The person does not want it among the choices. */
  hidden: z.literal(true).optional(),
  /** It stands before the others. */
  first: z.literal(true).optional(),
});
export type AgentModel = z.infer<typeof AgentModelSchema>;

const ChosenSchema = AgentOptionsSchema.partial();

export const AgentSchema = z.object({
  id: z.string(),
  label: z.string(),
  /** Added by the person: with a command line, or with a card (`isCard`); then `command` is what its card begins it with. */
  own: z.object({ name: z.string(), command: z.string(), isCard: z.boolean().optional() }).nullable(),
  /** One drawing in a square, filled by the even-odd rule. Left out: it brings none. */
  mark: z.object({ path: z.string(), box: z.number(), colour: z.string().optional() }).optional(),
  /** Which of the ids in its `meters` (`GET /api/plan`) is the week, and which the short one. */
  meters: z.object({ week: z.string(), short: z.string().nullable() }).optional(),
  install: z.object({ command: z.string().optional(), address: z.string().optional() }).optional(),
  signIn: z.string().optional(),
  /** Made from public documents: nobody has run it here. `isMet`: the person has had it started since, by `look-again` with its id. */
  untried: z.boolean().optional(),
  isMet: z.boolean().optional(),
  /** What to know before the first chat. The screen has words for each `code`; `text` is for all others. */
  notices: z.array(z.object({ code: z.enum(['does-everything', 'only-words', 'only-terminal', 'forgets', 'untried', 'note']), text: z.string() })).optional(),
  /** `looking`: not known yet, what stands below is empty. `slow`: it did not answer in time; `broken`: it could not be asked (`trouble`). Old facts stay with both. */
  state: z.enum(['looking', 'known', 'slow', 'broken']),
  trouble: z.string().nullable(),
  /**
   * Code of its maker that this computer has to fetch first, once; left out when nothing is missing. `missing`: it is fetched as soon as somebody
   * looks for this agent again (`look-again` with its id). A chat can begin all the same: then its runner fetches it.
   */
  library: z.object({ by: z.string(), bytes: z.number(), state: z.enum(['missing', 'fetching', 'failed']), trouble: z.string().nullable() }).optional(),
  /** When it was last asked. */
  at: z.number().nullable(),
  /** The person had it looked at again (`look-again`), and it has not answered yet. Told by `changed` when it has, also when nothing is new. */
  isAsked: z.literal(true).optional(),
  installed: z.boolean(),
  /** It does not work in this project, which lies on a computer that is reached over ssh alone: nobody is sure that it leaves the files of this one alone (`abilities.handsOff`). */
  barred: z.literal(true).optional(),
  version: z.string().nullable(),
  /** Null: it cannot be known without asking the provider. */
  signedIn: z.boolean().nullable(),
  /** As whom, such as an address; null when the agent does not say. Never a key. */
  account: z.string().nullable(),
  /** All its accounts, the person's own first, for an agent that can have several; that is one as long as they have added none. There is something to choose from two on. */
  accounts: z.array(AccountSchema).optional(),
  /** It works without an account, with models that cost nothing; `toDo` says how to have others. */
  isFree: z.literal(true).optional(),
  /** What the person has to do in a terminal, or a page to open. We run none of it but the sign-in, when they press for it (`signsInHere`). */
  toDo: z.object({ command: z.string().optional(), address: z.string().optional() }).nullable(),
  abilities: z.object({
    steer: z.boolean(),
    now: z.literal(true).optional(),
    takesBack: z.literal(true).optional(),
    resume: z.boolean(),
    branch: z.boolean(),
    cutBack: z.boolean(),
    images: z.boolean(),
    changeInChat: z.boolean(),
    fold: z.boolean(),
    nativeGoal: z.boolean(),
    /** It can work in a project on a computer that is reached over ssh alone. */
    handsOff: z.literal(true).optional(),
    permissions: z.array(PermissionSchema),
    /** It could work behind a fence; whether it can here says `permissions`. */
    fence: z.enum(['own', 'ours']).optional(),
    asks: z.array(z.enum(['permission', 'question', 'plan', 'form'])),
    ownHelpers: z.enum(['none', 'can-switch-off', 'always-on']),
    skills: z.enum(['per-chat', 'as-text']),
    tools: z.enum(['mcp', 'command']),
    beginsAs: z.literal(true).optional(),
    accounts: z.literal(true).optional(),
    suggests: z.literal(true).optional(),
    notesAhead: z.literal(true).optional(),
    layers: z.literal(true).optional(),
    copyInTerminal: z.string().optional(),
    /** Not said by a core from before. */
    signOut: z.union([z.string(), z.literal(false)]).default(false),
    sharesTerminal: z.literal(true).optional(),
    seen: z.enum(['words', 'terminal']).optional(),
  }),
  /** It can give a chat its name. */
  canName: z.boolean().optional(),
  models: z.array(AgentModelSchema),
  /** What a new chat begins with: chosen for the project, else for all, else the agent's own. */
  start: AgentOptionsSchema,
  /** What stands in place of those of `start` where a person begins the chat: as in the last one they began with it in the project that was asked about, unless the settings name a model. */
  last: AgentOptionsSchema.pick({ model: true, effort: true, climbs: true }).optional(),
  /** What an answer allowed for a project or for good can be taken back from here. */
  forgetsRules: z.boolean().optional(),
  /** Its page shows permission rules of its own files (`agent-files/rules`), and work at its maker (`agent-files/cloud`). */
  hasRules: z.literal(true).optional(),
  hasCloud: z.literal(true).optional(),
  /** Only what the person chose, for all projects and for the one that was asked about. */
  chosen: z.object({ all: ChosenSchema, project: ChosenSchema.nullable() }),
});
export type Agent = z.infer<typeof AgentSchema>;
/** A command with a `<gap>` or an "…" is one the person has to finish. */
const isWhole = (command: string | undefined): command is string => command !== undefined && !/<\w|…/.test(command);
/** What `POST /api/agents/:id/sign-in` runs, also for one that does not say whether it is signed in. Null: it is, it lacks something else, or the person has to finish the command. */
export function signInCommand({ installed, signedIn, toDo, signIn }: Pick<Agent, 'installed' | 'signedIn' | 'toDo' | 'signIn'>): string | null {
  const command = signedIn === false ? toDo?.command : signIn;
  return installed && signedIn !== true && isWhole(command) ? command : null;
}
/** Whether that is offered at once: it says that it is not signed in. */
export const signsInHere = (agent: Pick<Agent, 'installed' | 'signedIn' | 'toDo'>): boolean => agent.signedIn === false && signInCommand(agent) !== null;
/** Whether `POST /api/agents/:id/sign-out` can sign it out: somebody may be signed in, and its own command for that has no `<gap>`. */
export const signsOutHere = ({ installed, signedIn, isFree, abilities: { signOut } }: Pick<Agent, 'installed' | 'signedIn' | 'isFree'> & { abilities: Pick<Agent['abilities'], 'signOut'> }): boolean =>
  installed && signedIn !== false && !isFree && signOut !== false && !/<\w/.test(signOut);

/** Whether `POST /api/agents/:id/install` can put it on this computer: its maker gives a command, and it has no `<gap>`. */
export const installsHere = ({ installed, state, toDo }: Pick<Agent, 'installed' | 'state' | 'toDo'>): boolean => !installed && state === 'known' && isWhole(toDo?.command);

const PresetAgentSchema = z.object({
  adapter: z.string(),
  /** Null: the agent's own. */
  model: z.string().nullable(),
  effort: z.string().nullable(),
  permission: PermissionSchema,
});
export type PresetAgent = z.infer<typeof PresetAgentSchema>;
/** As many as a step of a workflow names, for those can be saved as a preset. */
export const mostInPreset = mostAgents;
/** An agent with all it is to begin with, under a name of the person's: for a chat, for a schedule, and for a helper of that name. */
export const PresetSchema = z.object({
  id: z.string(),
  name: z.string(),
  note: z.string(),
  ...PresetAgentSchema.shape,
  /** Those that get the same words beside the first: a new chat and a helper for each. Left out: it is one agent, as for a core that is older. */
  others: z.array(PresetAgentSchema).max(mostInPreset - 1).optional(),
  /** What it names is not there any more. Nothing begins with it until the person has changed it. */
  gone: z.enum(['agent', 'model', 'effort', 'permission']).optional(),
  /** Names it in a message, behind "@", and for an agent that begins a helper. Left out: another preset has that name before it, or the core is older. */
  slug: z.string().optional(),
});
export type Preset = z.infer<typeof PresetSchema>;
/** All its agents, the first one first. */
export const agentsIn = ({ adapter, model, effort, permission, others = [] }: PresetAgent & Pick<Preset, 'others'>): PresetAgent[] => [{ adapter, model, effort, permission }, ...others];
/** `POST /api/agents/presets` makes one, `POST /api/agents/presets/:id` changes it, `DELETE` takes it away. All answer like `GET /api/agents`. */
export const PresetWishSchema = PresetSchema.omit({ id: true, gone: true, slug: true }).extend({ name: z.string().trim().min(1).max(40), note: z.string().trim().max(200).default('') });
export type PresetWish = z.input<typeof PresetWishSchema>;

const ModelIdsSchema = z.array(z.string().trim().min(1).max(200)).max(200);
/** `POST /api/agents/:id/models`: models the person names by their ids, hides, or puts first. A list that is left out stays. Answers like `GET /api/agents`. */
export const ModelsWishSchema = z.object({ own: ModelIdsSchema, hidden: ModelIdsSchema, first: ModelIdsSchema }).partial();

/** `GET /api/agents?project=`. It answers at once with what is known; `looking` ones follow, each told by `changed`. */
export const AgentsSchema = z.object({
  agents: z.array(AgentSchema),
  /** The agent a new chat begins with: the one used last (in this project, if it was asked about) that is there; null when none is. */
  first: z.string().nullable(),
  /** By name. A core that is older has none. */
  presets: z.array(PresetSchema).default([]),
});
export type Agents = z.infer<typeof AgentsSchema>;

/** `POST /api/agents/look-again`: this one, or all. Answers like `GET`, at once. */
export const LookAgainWishSchema = z.object({ id: z.string().optional() }).default({});
/** `POST /api/agents/:id/start`: null in a field gives it back, a field left out stays. Answers like `GET`. */
export const AgentStartWishSchema = z.object({
  project: z.string().optional(),
  model: z.string().nullable().optional(),
  effort: z.string().nullable().optional(),
  permission: PermissionSchema.nullable().optional(),
  fast: z.boolean().nullable().optional(),
  /** The profile, or the agent of one's own, as which new chats begin. */
  as: z.string().min(1).max(200).nullable().optional(),
  /** One of `Agent.accounts`. */
  account: z.string().min(1).max(60).nullable().optional(),
});
/** `POST /api/agents/own`: tried once, kept only when it answered. Answers `{ agent }`. `DELETE /api/agents/own/:name` forgets it. */
export const OwnAgentWishSchema = z.object({
  /** Its id is `acp:<name>`. */
  name: z.string().regex(/^[a-z0-9][a-z0-9-]{0,31}$/, 'small letters, digits and "-" only'),
  label: z.string().trim().max(60).optional(),
  command: z.string().trim().min(1).max(2000),
});

/** `GET /api/rules?agent=`: what answers allowed or forbade beyond their chat, newest first. `rule-undo` takes one back. */
export const RuleSchema = z.object({
  at: z.number(),
  allows: z.boolean(),
  /** The question whose answer made it. */
  chatId: z.string(),
  askId: z.string(),
  adapter: z.string(),
  projectId: z.string(),
  lasts: z.enum(['project', 'always']),
  /** In the agent's own words. */
  rule: z.string(),
  /** False: only in the agent's own program. */
  canUndo: z.boolean(),
});
export type Rule = z.infer<typeof RuleSchema>;
/** One the person wrote. It holds for every agent, whenever that asks: `refuse` goes before `ask`, and `ask` before `allow`. */
export const OwnRuleSchema = z.object({
  id: z.string(),
  /** Null: in every project. */
  projectId: z.string().nullable(),
  of: z.enum(['command', 'file']),
  /** How a command begins, or a file or folder; `*` stands for a part of a name, `**` for folders. */
  text: z.string(),
  how: z.enum(['allow', 'ask', 'refuse']),
  at: z.number(),
});
export type OwnRule = z.infer<typeof OwnRuleSchema>;
export const RulesSchema = z.object({ rules: z.array(RuleSchema), own: z.array(OwnRuleSchema).default([]) });
/** `POST /api/rules` writes one, `DELETE /api/rules/:id` takes one away. Both answer like `GET`. */
export const RuleWishSchema = OwnRuleSchema.pick({ projectId: true, of: true, how: true }).extend({ text: z.string().trim().min(1).max(500) });
export type RuleWish = z.infer<typeof RuleWishSchema>;

/* Drafts put aside */

export const AsideSchema = z.object({ id: z.string(), projectId: z.string(), text: z.string(), files: z.array(AttachmentSchema), at: z.number() });
export type Aside = z.infer<typeof AsideSchema>;
/** `GET /api/asides?project=`, newest first. `POST /api/asides/:id/take` answers one and takes it off the list. */
export const AsidesSchema = z.object({ asides: z.array(AsideSchema) });
/** `POST /api/asides`. */
export const AsideWishSchema = z.object({ projectId: z.string(), text: z.string().max(1_000_000), files: z.array(AttachmentSchema) });

/** `POST /api/chats/:id/mention`: a file for the next message of this chat, with what an agent has to know of another chat, a goal or an issue. Answers `Attachment`. */
export const MentionWishSchema = z.union([z.object({ chatId: z.string() }), z.object({ goalId: z.string() }), z.object({ projectId: z.string(), /** Of the project's repository at GitHub. */ issue: z.number().int().positive() })]);

/** `POST /api/agents`: an agent by its card. With `try` its program is started for one short turn, and it is kept when that went well. */
export const CardWishSchema = z.object({ card: z.record(z.string(), z.unknown()), try: z.boolean().default(false) });
export const CardTriedSchema = z.object({
  id: z.string(),
  label: z.string(),
  /** What would be started; null: it is not there. */
  program: z.string().nullable(),
  /** Without `try` these are empty. */
  broken: z.array(z.string()),
  notes: z.array(z.string()),
  said: z.string(),
  kept: z.boolean(),
});
export type CardTried = z.infer<typeof CardTriedSchema>;

/* Settings */

const FontSchema = z.string().trim().max(80);
/** Each is a sheet of `web/shapes/`, and the palette it was drawn in, in `web/styles/shape-palettes.css`. */
const shapes = ['affect', 'assistant', 'kokonut', 'shadcn', 'cult', 'pierre', 'aion'] as const;
/** The palettes, in the order in which they are offered; the first is ours. What each looks like stands in `web/styles/palettes.css`. */
export const PaletteSchema = z.enum(['cinder', 'cobalt', 'graphite', 'clay', 'indigo', 'slate', 'jade', 'sakura', 'amber', 'mauve', 'magenta', 'sage', 'pine', 'carbon', 'aurora', ...shapes]);
/** The shapes: how a button, a menu, a card are cut, in any palette. The first is ours. */
export const ShapeSchema = z.enum(['cinder', ...shapes]);
/** The page of a new chat, in the order in which they are offered; the first is for a new person, and `none` has no picture. */
export const StartSceneSchema = z.enum(['forge', 'horizon', 'rift', 'track', 'bend', 'lagoon', 'workbench', 'none']);
/** How the subagents of a chat are drawn beside their lines, in the order in which it is offered; the first is for a new person, and `none` draws nothing. */
export const AgentsDrawnSchema = z.enum(['coal', 'line', 'board', 'score', 'none']);

/** Goals that began with little effort, beside those of the same agent and model with one effort from the beginning. `median` null: fewer than ten. `first`: came through on the lowest step. */
export const WorthSchema = z.object({
  unit: z.enum(['share', 'tokens']),
  low: z.object({ goals: z.number().int(), first: z.number().int(), median: z.number().nullable() }),
  before: z.object({ goals: z.number().int(), effort: z.string().nullable(), median: z.number().nullable() }),
});
export type Worth = z.infer<typeof WorthSchema>;

/** So many plans have room at the foot of the list. */
export const mostAtFoot = 3;

/** Every setting by its name. Those of `WaySchema`, `checkMinutes`, `setup`, `cleanup` and `creditLines` may differ in a project, the others hold everywhere. */
export const SettingValuesSchema = WaySchema.extend({
  /** Those the person has laid together. Where one is used (`workflow`) it changes with this list, but not in chats that have begun. */
  workflows: z.array(WorkflowSchema).max(mostWorkflows),
  /** How many minutes a command that proves something may run. */
  checkMinutes: z.number().int().min(1).max(240),
  /** Runs in each new folder that a chat gets for itself, before its agent begins, and before such a folder is taken away. Null: what the repository brings, if that was agreed to. */
  setup: z.string().trim().min(1).max(4000).nullable(),
  cleanup: z.string().trim().min(1).max(4000).nullable(),
  /** Agents may name themselves in commits and pull requests. */
  creditLines: z.boolean(),
  /** Such as `vi` or `pt-BR`; null: as the browser says. */
  language: z.string().regex(/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/).nullable(),
  layout: z.enum(['inline', 'beside', 'track']),
  /** `computer`: as the system of the device has it. */
  colours: z.enum(['night', 'day', 'computer']),
  palette: PaletteSchema,
  shape: ShapeSchema,
  startScene: StartSceneSchema,
  agentsDrawn: AgentsDrawnSchema,
  'text-size': z.enum(['small', 'normal', 'large']),
  /** Of what is said in a chat alone, on top of that: its size, its lines, and how wide it runs. */
  'talk-size': z.enum(['small', 'normal', 'large']),
  'talk-space': z.enum(['tight', 'normal', 'loose']),
  'talk-width': z.enum(['narrow', 'normal', 'wide']),
  /** The id of a face we bring, or the name of one on the device; empty: the one that is meant for this place. */
  'font-app': FontSchema,
  'font-talk': FontSchema,
  'font-code': FontSchema,
  /** Whose plans stand at the foot of the list: that of the agent of the open chat, or those of these agents, in this order; none: only the way to them. */
  usageAtFoot: z.union([z.literal('chat'), z.array(z.string().min(1).max(100)).max(mostAtFoot).refine((ids) => new Set(ids).size === ids.length, 'each once')]),
  /** Of a file one looks at or writes in: its size, the numbers beside its lines, and whether long lines wrap as it opens. */
  'code-size': z.enum(['small', 'normal', 'large']),
  'code-lines': z.boolean(),
  'code-wrap': z.boolean(),
  /** What sends a message: Enter, or only with ⌘ or Ctrl. */
  sendWith: z.enum(['enter', 'mod-enter']),
  /** Keys the person has laid elsewhere, by what they do: the name of its words, such as `keys.does.find`, and a key as `web/frame/keys.ts` writes it. */
  keys: z.record(z.string().max(100), z.string().min(1).max(20)),
  /** The message box takes the keys of vim. */
  vimKeys: z.boolean(),
  /** An agent that can (`suggests`) says after a turn what the person may want to write next. It costs a little of the plan. */
  suggestNext: z.boolean(),
  /** Keep the computer from falling asleep: while agents work, or always. */
  keepAwake: z.enum(['never', 'working', 'always']),
  /** Ask once an hour whether a newer version of CinderTrack is out, and once a day for those of the agents. */
  tellNewer: z.boolean(),
  /** What opens a file from a link, on the computer itself: an id of `GET /api/programs`, or a command with `{file}` and `{line}`; empty: our own page. */
  openIn: z.string().trim().max(1000),
  /** Where a link to an HTML file leads: our own browser, or the one of the computer, for a page on the computer itself. */
  htmlIn: z.enum(['app', 'computer']),
  /** Show what an agent thinks. */
  thoughts: z.boolean(),
  /** Hide the words of a ring on a locked screen. */
  ringsHidden: z.boolean(),
  /** What rings, of every chat. */
  ringsFor: RingsForSchema,
  /** A chat that a limit of the plan stopped goes on by itself. */
  goOnAfterLimit: z.boolean(),
  /** A chat at rest with more than `foldFrom` tokens of context is folded just before its provider forgets it. */
  foldEarly: z.boolean(),
  foldFrom: z.number().int().min(20_000).max(2_000_000),
  /** An agent that can (`notesAhead`) writes its summary in the background before it compacts by itself. It costs a little more of the plan. */
  notesAhead: z.boolean(),
  /** Chats nobody touched for so many days are put away. */
  tidyAfter: z.enum(['never', '7', '14', '30']),
  /** So are those whose goal has landed, or whose pull request was merged. */
  tidyLanded: z.boolean(),
  /** Agents may read the person's shells. */
  agentsReadShells: z.boolean(),
  /** What Stop in a chat does with its helpers: `stop` them with it, or `leave` them at work. */
  helpersOnStop: z.enum(['stop', 'leave']),
  /** A chat gets a name of a few words after its first turn. */
  nameChats: z.boolean(),
  /** Who gives it; null: the agent of the chat, with the model of the chat. A `model` null: the cheapest of this agent. */
  namedBy: z.object({ adapter: z.string(), model: z.string().nullable() }).nullable(),
  /** What agents may do with the other chats of their project: read them, or write to them too. */
  agentsChats: z.enum(['off', 'read', 'write']),
  /** Not only of their project: of every project whose own switch allows the same. */
  agentsChatsWide: z.boolean(),
  /** Agents may open terminals, run commands in them, and read what those print. */
  agentsShells: z.boolean(),
  /** Agents may open pages in the browser of the app, and look at what they changed there before their turn ends. */
  agentsBrowser: z.boolean(),
  agentsLook: z.boolean(),
  /** Agents may use the iOS simulators of this Mac. */
  agentsSimulator: z.boolean(),
  /** Whether agents open pages beside the chat for the person: never, when they are asked to, or whenever it helps. */
  agentsScreen: z.enum(['off', 'asked', 'free']),
  /** The folder new worktrees are made in, from the project's top if it is no whole path; nothing: that of CinderTrack. */
  treesIn: z.string().max(4096).refine((text) => !text.includes('\0'), 'no path'),
  /** What the branch of a new worktree is called; `{name}` stands for its own name, `{type}` for `feat` or `bugfix`. */
  branchNames: z.string().max(200).regex(/^(?![-/])(?!.*(?:\.\.|\/\/|@\{|\/\.|\.lock))(?:\{type\}|[^\s~^:?*[\\{}\p{C}])*\{name\}(?:\{type\}|[^\s~^:?*[\\{}\p{C}])*(?<![/.])$/u, 'no name for a branch'),
});
export type SettingValues = z.infer<typeof SettingValuesSchema>;
export const SettingNameSchema = SettingValuesSchema.keyof();
export type SettingName = z.infer<typeof SettingNameSchema>;

/** What an agent may propose of the settings: how the app looks. Nothing of it holds before the person takes it, and nothing here lets an agent do more. */
export const LookSchema = SettingValuesSchema.pick({
  layout: true, colours: true, palette: true, shape: true, startScene: true, 'text-size': true, 'talk-size': true, 'talk-space': true, 'talk-width': true,
  'font-app': true, 'font-talk': true, 'font-code': true, 'code-size': true, 'code-lines': true, 'code-wrap': true,
}).partial().strict();
export type Look = z.infer<typeof LookSchema>;

/** As a core tells them. One on another computer may be older, and there agents could always open goals. */
const ToldValuesSchema = SettingValuesSchema.extend({
  goals: SettingValuesSchema.shape.goals.default(true),
  workflow: SettingValuesSchema.shape.workflow.default(null),
  workflows: SettingValuesSchema.shape.workflows.default([]),
  htmlIn: SettingValuesSchema.shape.htmlIn.default('app'),
  agentsBrowser: z.boolean().default(false),
  agentsLook: z.boolean().default(false),
  agentsSimulator: z.boolean().default(false),
  agentsScreen: SettingValuesSchema.shape.agentsScreen.default('off'),
  agentsDrawn: AgentsDrawnSchema.default('coal'),
  notesAhead: z.boolean().default(false),
});

/** `GET /api/settings?project=`. */
export const SettingsSchema = z.object({
  /** What holds, for the project if one was named. */
  values: ToldValuesSchema,
  /** What was set in just this scope; anything else comes from `all`, or from the beginning. */
  own: z.array(SettingNameSchema),
  /** What holds without the project, to show beside it; null when none was named. */
  all: ToldValuesSchema.nullable(),
  /** What a new person has. */
  first: ToldValuesSchema,
  /** Those a project may set for itself. */
  perProject: z.array(SettingNameSchema),
  skills: z.array(z.object({
    id: SkillIdSchema,
    /** About how many it costs a chat that has it. */
    tokens: z.number().int(),
    /** The repository's own skill that takes its place, from the top of the project; only when a project was named. */
    replacedBy: z.string().nullable(),
    /** The person's own words stand in place of ours, also where a repository's skill goes before both. Left out: a core from before they could be changed in the app. */
    edited: z.boolean().optional(),
  })),
  /** Always empty: it told what a goal costs at each level, which could not be measured well. A page or a `ct` of an older version still looks for it. */
  costs: z.partialRecord(LevelSchema, z.number()),
  /** Agents that start helpers of their own although delegation is off. */
  helpersLeftOn: z.array(z.string()),
  /** What goals took that climbed. Left out: none has. */
  worth: WorthSchema.optional(),
});
export type SettingsAnswer = z.infer<typeof SettingsSchema>;

/** `POST /api/settings`. Answers like `GET`, with `moved`: what had to change with it, so that the person is told. */
export const SettingsWishSchema = z.object({
  project: z.string().optional(),
  set: SettingValuesSchema.partial().default({}),
  /** These follow `all` again, or in `all` go back to how a new person has them. */
  giveBack: z.array(SettingNameSchema).default([]),
});
export type SettingsWish = z.input<typeof SettingsWishSchema>;
export const SettingsChangedSchema = SettingsSchema.extend({ moved: z.enum(['delegation', 'level', 'wants']).nullable() });

/**
 * `GET /api/settings/skills/:id?project=`: what a skill of ours tells an agent, without the name and the description by which an agent finds it. It holds for all
 * projects: `project` says only on which computer.
 */
export const SkillWordsSchema = z.object({
  text: z.string(),
  version: z.string(),
  /** They are the person's own. */
  edited: z.boolean(),
});
export type SkillWords = z.infer<typeof SkillWordsSchema>;
/** `POST` to the same address. Answers like `GET`. `version`: of the words the person had before them. `text` null: the original again. */
export const SkillWordsWishSchema = z.object({ project: z.string().optional(), version: z.string(), text: z.string().nullable() });
export type SkillWordsWish = z.infer<typeof SkillWordsWishSchema>;

/* Finding */

/** A piece of a text around what was found. `marks`: from and to of each hit in `text`, as JavaScript counts characters. */
export const PieceSchema = z.object({ text: z.string(), marks: z.array(z.tuple([z.number().int(), z.number().int()])) });
export type Piece = z.infer<typeof PieceSchema>;

/** `GET /api/find?words=&project=`, best and most recent first. Marks of Vietnamese do not have to be typed. Less than 2 characters find nothing. */
export const FoundSchema = z.object({
  chats: z.array(z.object({ chatId: z.string(), projectId: z.string(), adapter: z.string(), title: PieceSchema, archived: z.boolean(), changedAt: z.number() })),
  goals: z.array(z.object({
    goalId: z.string(),
    projectId: z.string(),
    chatId: z.string(),
    title: PieceSchema,
    /** Null when the title has it. */
    wish: PieceSchema.nullable(),
    changedAt: z.number(),
  })),
  /** What was asked and answered: the best place of each chat. `itemId` is the row to go to, `places` in how many the words stand. */
  words: z.array(z.object({
    chatId: z.string(),
    projectId: z.string(),
    /** Not there: an older core. */
    adapter: z.string().optional(),
    /** Of the chat. */
    title: z.string(),
    itemId: z.string(),
    who: z.enum(['agent', 'person']),
    at: z.number(),
    archived: z.boolean(),
    piece: PieceSchema,
    /** In so many places of this chat, with this one. */
    places: z.number().int().optional(),
  })),
  /** More chats have the words. `skip` in the address passes over those that were told, here and in `outside`. */
  more: z.boolean().default(false),
  /** What was said in chats begun in the agents' own programs, one place of each; `id` is the agent's own. */
  outside: z.array(z.object({ adapter: z.string(), id: z.string(), title: z.string().nullable(), folder: z.string(), who: z.enum(['agent', 'person']), at: z.number(), piece: PieceSchema, places: z.number().int() })).default([]),
  moreOutside: z.boolean().default(false),
  /** Chats from outside that nobody has opened are read for the search bit by bit: so many of `all` are. `left`: they are found by their name only. Not there: there are none. */
  reading: ReadSoFarSchema.optional(),
});
export type FoundWords = z.infer<typeof FoundSchema>;

/* The plan */

const MeterSchema = z.object({
  /** The provider's own name, such as `five_hour`. */
  id: z.string(),
  /** The time it reckons over; null for one we do not know. */
  span: z.enum(['5h', 'day', 'week', 'month']).nullable(),
  /** The one kind of models it counts, such as `opus`; null: all. */
  only: z.string().nullable(),
  /** From 0 to 1. After `resetsAt` it is 0 until the provider says more. */
  share: z.number(),
  resetsAt: z.number().nullable(),
  blocked: z.boolean(),
  /** When the provider said so: show its age, never pass it off as now. */
  at: z.number(),
});
/** `GET /api/plan`: what each provider last said of its own limits. One that never said anything is not there. */
export const PlanSchema = z.object({
  agents: z.array(z.object({
    adapter: z.string(),
    label: z.string(),
    /** What the provider sells it as, such as "Claude Max". Not there: it did not say. */
    plan: z.string().optional(),
    meters: z.array(MeterSchema),
    /** Chats that wait for a limit to end, and until when; null when nobody knows. */
    held: z.array(z.object({ chatId: z.string(), until: z.number().nullable() })),
    /** Only where the person has several accounts: what stands above is of the first one, and here is each of the others by itself. They are never added up. */
    accounts: z.array(z.object({ id: z.string(), name: z.string(), plan: z.string().optional(), meters: z.array(MeterSchema), held: z.array(z.object({ chatId: z.string(), until: z.number().nullable() })) })).optional(),
    /** How the person calls the first one, where there are others; null: not at all yet. */
    accountName: z.string().nullable().optional(),
  })),
  /**
   * Agents whose provider can be asked without a turn. That is done when somebody asks for this answer and the last reading is older than five minutes; the
   * new one follows, told by `changed`. `at`: whom we ask ourselves, with the agent's own key; null: the agent's program does. `trouble`: why the last try failed.
   */
  asked: z.array(z.object({
    adapter: z.string(), on: z.boolean(), at: z.string().nullable(), trouble: z.string().nullable(),
    /** Only where the plan is reckoned in credits and its provider names no limit of the month: how many the person says there are, null until then, and how many the chats here used since it began. */
    credits: z.object({ month: z.number().nullable(), used: z.number() }).optional(),
  })).optional(),
});
export type Plan = z.infer<typeof PlanSchema>;
/** `POST /api/plan/:agent`: whether it is asked by itself, and how many credits there are in a month; null: nobody knows. What is left out stays. Answers like `GET`. */
export const PlanAskWishSchema = z.object({ on: z.boolean().optional(), credits: z.number().int().min(1).max(100_000_000).nullable().optional() });

/* Who wants in from outside */

/** `GET /api/knocks`: devices with a good code that came over the address open to the internet, and wait for a yes. `closedUntil`: after ten wrong codes no new one gets in that way until then. */
export const KnocksSchema = z.object({
  open: z.array(z.object({ id: z.string(), name: z.string(), /** What stands on its screen too. */ words: z.string(), until: z.number(), /** The first half of the code it came with, which is used up: by it whoever made that code knows it again. */ code: z.string() })),
  closedUntil: z.number().nullable(),
});
export type Knocks = z.infer<typeof KnocksSchema>;
/** `POST /api/knocks/:id`. The first answer holds. Answers like `GET`. */
export const KnockAnswerSchema = z.object({ isLetIn: z.boolean() });

/* The house */

/** `GET /api/house`: the first thing a page asks for. */
export const HouseSchema = z.object({
  version: z.string(),
  /** There is no project and no chat yet. */
  first: z.boolean(),
  language: SettingValuesSchema.shape.language,
  layout: SettingValuesSchema.shape.layout,
  colours: SettingValuesSchema.shape.colours,
  computer: z.object({ name: z.string(), system: z.enum(['mac', 'linux', 'windows', 'other']), home: z.string() }),
  /** The device that asks. */
  device: z.object({ id: z.string(), name: z.string() }),
  /** For one who was invited: whose computer this is. Null: the owner's own. */
  guest: z.object({ of: z.string(), terminal: z.boolean() }).nullable().default(null),
  /** Who sits here: the owner as the account of the computer has them written down, one who was invited as the owner calls them. Empty: not known. */
  person: z.string().default(''),
  hasGit: z.boolean().default(true),
});
export type House = z.infer<typeof HouseSchema>;
