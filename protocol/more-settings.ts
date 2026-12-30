import { z } from 'zod';

/**
 * Settings that are more than a value: what the screens ask for over HTTP beside `SettingValuesSchema`, named like everything in `services.ts`.
 */

/* The agents' versions */

/** `GET /api/agents/versions`: of those that are installed. What a newer one is called is asked at most once a day; `changed` says `agents` then. */
export const AgentVersionSchema = z.object({
  id: z.string(),
  version: z.string().nullable(),
  /** The newest there is, by its public source; null: it has none, or could not be asked. */
  newest: z.string().nullable(),
  isOlder: z.boolean(),
  /** What a press types into a shell: the way that belongs to how it was installed. Null: nobody can tell how it was. */
  command: z.string().nullable(),
  /** The last update since the core began. `done`: another version is there now; `same`: it ended well, and the version is the old one. */
  update: z.object({ shellId: z.string(), was: z.string().nullable(), state: z.enum(['running', 'done', 'same', 'failed']) }).nullable(),
  /** It is to be updated: once those before it are through, or once nothing is at work. */
  waits: z.enum(['turn', 'quiet']).nullable().default(null),
  /** Why its last update could not begin; null: it could, or there was none. */
  why: z.string().nullable().default(null),
});
export type AgentVersion = z.infer<typeof AgentVersionSchema>;
export const AgentVersionsSchema = z.object({ agents: z.array(AgentVersionSchema) });
/** `POST /api/agents/:id/update`: runs the command that was shown, in a shell the person sees. Answers `{ shellId }`; null: another agent is being updated, and this one waits its turn. */
export const UpdateWishSchema = z.object({ command: z.string() });
/** `POST /api/agents/versions`: runs these commands, which were shown, one after the other. `quiet`: each once nothing is at work. `never`: none that still waits. */
export const UpdateAgentsWishSchema = z.object({ agents: z.array(UpdateWishSchema.extend({ id: z.string() })), when: z.enum(['now', 'quiet', 'never']).default('now') });
/** `GET /api/agents/newer`: the newer versions a press can bring and nobody has pressed for. Empty too where the person does not want to hear of them. */
export const NewerAgentsSchema = z.object({ agents: z.array(z.object({ id: z.string(), version: z.string() })) });

/* Environment */

/** One name. Its value never leaves the core: `shown` has dots, and the last two letters of a long one. */
export const EnvironmentNameSchema = z.object({ name: z.string(), shown: z.string(), /** With this in its environment an agent may bill a key in place of the plan. */ pays: z.boolean(),
  /** Its value cannot be read any more, because the file with the key of the database is gone: it has to be entered again. */
  lost: z.boolean().optional() });
/** `GET /api/settings/environment?project=` or `?agent=`. Of a project over that of an agent, and both over the person's own shell. */
export const EnvironmentSchema = z.object({
  names: z.array(EnvironmentNameSchema),
  /** Words for the command line of the agent; null for a project. */
  args: z.array(z.string()).nullable(),
  /** Files such as `.env` in the folder of the project, to be looked into. */
  files: z.array(z.string()),
  /** Chats whose agent runs now: for them a change holds from its next start. */
  living: z.number().int(),
  /**
   * Whether an API key may pay for this agent in place of the plan. `name` is set to "1" or "0" for it, and `found` is a key that is there, also in the
   * shell. Left out: a project, or an agent that gets every key as it stands.
   */
  byKey: z.object({ name: z.string(), on: z.boolean(), found: z.string().nullable() }).optional(),
});
export type EnvironmentAnswer = z.infer<typeof EnvironmentSchema>;
/** `POST /api/settings/environment`. What is left out stays. Answers like `GET`. */
export const EnvironmentWishSchema = z.object({
  project: z.string().optional(),
  agent: z.string().optional(),
  set: z.record(z.string(), z.string().max(32_768)).default({}),
  remove: z.array(z.string()).default([]),
  args: z.array(z.string().max(4096)).max(100).optional(),
});
export type EnvironmentWish = z.input<typeof EnvironmentWishSchema>;
/** `GET /api/settings/environment/file?project=&file=`: what would come, before anything does. */
export const EnvironmentFileSchema = z.object({
  rows: z.array(EnvironmentNameSchema.extend({
    /** `other`: there is one with another value, which it would replace. `refused`: it cannot be set here, `why` says it. */
    state: z.enum(['new', 'other', 'same', 'refused']),
    why: z.string().nullable(),
  })),
});
export type EnvironmentFile = z.infer<typeof EnvironmentFileSchema>;
/** `POST /api/settings/environment/file`: takes these names out of it. Answers like `GET /api/settings/environment`. */
export const EnvironmentTakeWishSchema = z.object({ project: z.string(), file: z.string(), take: z.array(z.string()).max(1000) });

/* Tool servers of a project */

/** `GET /api/settings/servers?project=`: the servers each agent would load there, and which of them our chats of this project do without. No project: those of the person, for what they cost. */
export const ProjectServersSchema = z.object({
  agents: z.array(z.object({
    id: z.string(),
    label: z.string(),
    /** False: this agent has no way to leave one out for our chats alone. */
    can: z.boolean(),
    servers: z.array(z.object({
      name: z.string(),
      side: z.enum(['person', 'project']),
      place: z.number().int(),
      /** For `POST /api/agent-files/servers/ask`, which finds out what it costs. */
      version: z.string(),
      line: z.string(),
      /** Off in the agent's own files: no chat has it. */
      offThere: z.boolean(),
      on: z.boolean(),
      /** About how many tokens its list of tools costs each chat; null: it was never asked, or is another one since. */
      cost: z.object({ tokens: z.number().int(), tools: z.number().int(), at: z.number() }).nullable(),
    })),
  })),
});
export type ProjectServers = z.infer<typeof ProjectServersSchema>;
/** `POST /api/settings/servers`: holds from the next new chat. The agent's own files stay as they are. Answers like `GET`. */
export const ProjectServerWishSchema = z.object({ on: z.boolean(), name: z.string().min(1).max(200), agent: z.string(), project: z.string() });

/* Folders left out */

/** `GET /api/outside/skipped`: folders whose chats, begun in the agents' own programs, are not listed, and how many each hides. */
export const SkippedSchema = z.object({
  folders: z.object({ chats: z.number().int(), folder: z.string() }).array(),
});
/** `POST /api/outside/skipped`: leaves a folder out with all below it, or takes it in again. `~` is understood. Answers like `GET`. */
export const SkipWishSchema = z.object({ on: z.boolean(), folder: z.string().trim().min(1).max(4096) });
export type Skipped = z.infer<typeof SkippedSchema>;

/* Open in */

/**
 * `GET /api/programs`: those found on the computer the core runs on, for the setting `openIn` and for the menus of files and chats. `POST /api/projects/:id/files/open-in` with
 * `{ path, line?, show?, program? }` (and `?chat=`) opens a file or a folder there, in `program` (an id of that list; left out: as the setting says), with `show` its folder in the file manager; only from a page on that same computer, elsewhere our own page shows it.
 */
export const ProgramsSchema = z.object({ programs: z.array(z.object({ id: z.string(), label: z.string() })) });
export type Programs = z.infer<typeof ProgramsSchema>;

/* At login */

/** `GET /api/at-login`: whether the server starts by itself when the person signs in to the computer. */
export const AtLoginSchema = z.object({
  /** False: not on this system yet. */
  can: z.boolean(),
  /** `blocked`: the system was told not to start it, or what it would start is gone. `other`: it is on for another data folder. */
  state: z.enum(['on', 'off', 'blocked', 'other']),
  /** This server was started that way. */
  isSo: z.boolean(),
  /** To be offered now, once: a phone was joined, and nobody has said yes or no. */
  offer: z.boolean(),
  /** What it wrote when it was started that way, the end of it; null: nothing yet. */
  log: z.string().nullable(),
  logFile: z.string(),
});
export type AtLogin = z.infer<typeof AtLoginSchema>;
/** `POST /api/at-login`. `on` left out: the person does not want it now, and is not asked again. Answers like `GET`. */
export const AtLoginWishSchema = z.object({ on: z.boolean().optional() });
/** `command`: what brings it, where that is known; else the page has it. */
export const ReleaseSchema = z.object({ version: z.string(), page: z.string(), command: z.string().nullable() });
export type Release = z.infer<typeof ReleaseSchema>;
/**
 * `GET /api/restart`. `needed`: an update has taken the place of the files this server runs from. `can` false: not from here on this system.
 * `waits`: it starts anew as soon as nothing is at work. `newer`: a version that is out and not here. `POST` starts it anew; the agents go on.
 */
export const RestartSchema = z.object({
  needed: z.boolean(), can: z.boolean(), waits: z.boolean().default(false), newer: ReleaseSchema.nullable().default(null),
  /** When GitHub last said which version is the newest, null: not yet. `POST /api/releases` asks it now, and answers once it has. Null: nobody asks here, for it is a checkout or switched off. */
  checked: z.object({ at: z.number().nullable() }).nullable().default(null),
  /** `POST /api/update` brings `newer`. False: the person does it, with its `command` or from its `page`. */
  press: z.boolean().default(false),
  /** Another version is about to take the place of this one: npm fetches it, it is tried with a copy of the data, or this one ends for it. */
  under: z.object({ version: z.string(), step: z.enum(['fetching', 'trying', 'going']) }).nullable().default(null),
  /** The last one that did not come to stay. `why`: what it said before anything was changed; null: it had taken over, did not hold, and this one was started again. `isBare`: with the data of before it. */
  failed: z.object({ version: z.string(), at: z.number(), why: z.string().nullable(), isBare: z.boolean() }).nullable().default(null),
  /** The version that `POST /api/update` can go back to. */
  before: z.string().nullable().default(null),
});
export type Restart = z.infer<typeof RestartSchema>;
/** `POST /api/update`: answers at once; how far it is, `GET /api/restart` tells. */
export const UpdateToSchema = z.object({ to: z.enum(['newer', 'before']) });
/** `quiet`: once nothing is at work. `never`: not any more. */
export const RestartWishSchema = z.object({ when: z.enum(['now', 'quiet', 'never']).default('now') });

/** `bytes`: with everything it has begun; null where nobody can tell. */
const weight = { bytes: z.number().nullable(), since: z.number().nullable() };
/**
 * `GET /api/running`: what of ours runs on this computer now. `chats`: those whose agent is there, at work or resting; `POST /api/running/:id/stop`
 * ends just that one, and the chat stays. A shell is closed, and what listens on a port is stopped, by the ways the page of the shells has; `pid`
 * null: that is not stopped from here. `log`: the end of what the server has complained of since it began.
 */
export const RunningSchema = z.object({
  /** `load`: how many of its `cores` were wanted in the last minute; more than there are: some waited. Windows cannot say it. */
  computer: z.object({ load: z.number(), cores: z.number() }).optional(),
  core: z.object(weight),
  chats: z.array(z.object({ id: z.string(), title: z.string(), adapter: z.string(), isBusy: z.boolean(), ...weight })),
  shells: z.array(z.object({ id: z.string(), name: z.string(), program: z.string().nullable(), ...weight })),
  servers: z.array(z.object({ port: z.number(), program: z.string(), projectId: z.string(), chatId: z.string().nullable(), pid: z.number().nullable(), ...weight })),
  log: z.string(),
});
export type Running = z.infer<typeof RunningSchema>;
/**
 * `GET /api/report`: what an issue about the app needs besides the person's words, in English. `about`: versions, a line for each. `log`: the last errors
 * without folders, names, addresses and keys; empty: none. It is only told to the page, where the person reads and changes it.
 */
export const ReportSchema = z.object({ about: z.string(), log: z.string() });
export type Report = z.infer<typeof ReportSchema>;
/** `POST /api/stop`: ends the server after the answer. The agents go on, and the next one takes them up. */

/* Space */

/**
 * What takes space on this computer: `chats` (our database), `files` (pictures and files of messages, and our bin), `logs` (of runners), `worktrees`,
 * `steps` (states kept in Git so that a turn can be taken back), `browser` (its profile) and `agents` (the agents' own files of chats begun outside).
 */
export const SpaceKindSchema = z.enum(['chats', 'files', 'logs', 'worktrees', 'steps', 'browser', 'agents']);
export type SpaceKind = z.infer<typeof SpaceKindSchema>;
/** `GET /api/space`: answers at once with what is known and measures what is old; with `?again=1` all of it. `changed` says `space` as sizes come. */
export const SpaceSchema = z.object({
  kinds: z.array(z.object({
    id: SpaceKindSchema,
    bytes: z.number(),
    /** `cut`: it took too long, and there is more than `bytes`. */
    state: z.enum(['waiting', 'measuring', 'known', 'cut']),
    /** How much of it could go, and in how many pieces. */
    canGo: z.number(),
    pieces: z.number().int(),
    at: z.number().nullable(),
  })),
  /** What was cleared and is still here, the newest first: until `goesAt` it can be brought back. */
  cleared: z.array(z.object({ id: z.string(), kind: SpaceKindSchema, piece: z.string(), name: z.string().nullable(), bytes: z.number(), goesAt: z.number() })).default([]),
  /** The data folder, which `POST /api/space/folder/open` opens on the computer itself. Left out for one who was invited. */
  folder: z.string().optional(),
});
export type Space = z.infer<typeof SpaceSchema>;
/** `GET /api/space/:kind`: what would go, by name, the largest first. What holds work or belongs to a living chat is only counted. */
export const SpacePiecesSchema = z.object({
  pieces: z.array(z.object({
    id: z.string(),
    /** Null: it has none, and the kind says what it is. */
    name: z.string().nullable(),
    bytes: z.number(),
    at: z.number().nullable(),
    /** The agent it belongs to, of `agents`. */
    adapter: z.string().optional(),
  })),
  stays: z.number().int(),
});
export type SpacePieces = z.infer<typeof SpacePiecesSchema>;
/** `GET /api/room`: that the disk gets full, before it is. Null: there is room, or the person has been told today (`POST /api/room/seen`). `waits`: nothing begins by itself until there is more. */
export const RoomSchema = z.object({ low: z.object({ free: z.number(), waits: z.boolean() }).nullable() });
export type Room = z.infer<typeof RoomSchema>;
/**
 * `POST /api/space/:kind`: only what was named goes, and only if it still may. `agents`: into the bin of the system, all else for seven days to where
 * `POST /api/space/cleared/:id/back` brings it back from. `DELETE /api/space/cleared/:id`: for good, now.
 */
export const SpaceWishSchema = z.object({ ids: z.array(z.string()).min(1).max(2000) });
export const SpaceGoneSchema = SpacePiecesSchema.extend({
  gone: z.array(z.string()),
  left: z.array(z.object({ id: z.string(), why: z.string() })),
});

/* Keeping the computer awake */

/**
 * `GET /api/awake`: what holds it awake now. Set by the setting `keepAwake`. At a time when nothing runs only `always` holds it: a schedule that is
 * due then waits for the computer. A laptop that is closed sleeps whatever is set.
 */
export const AwakeSchema = z.object({
  setting: z.enum(['never', 'working', 'always']),
  /** `cannot`: nothing on this computer does it, so it falls asleep whatever is set. */
  state: z.enum(['held', 'free', 'cannot']),
  by: z.object({
    chats: z.array(z.object({ id: z.string(), title: z.string() })),
    /** Rings that wait to be sent. */
    rings: z.number().int(),
    /** Runs of schedules that have begun and have no chat yet. */
    runs: z.array(z.object({ id: z.string(), name: z.string() })),
    /** How much of this the other people on this computer have. */
    people: z.number().int().default(0),
  }),
});
export type Awake = z.infer<typeof AwakeSchema>;

/* Put away by themselves */

/** `GET /api/tidied`: chats that were put away because nobody touched them, or their work came home (`SettingValues.tidyAfter`), until the person has seen that. */
export const TidiedSchema = z.object({ chats: z.array(z.object({ id: z.string(), title: z.string() })) });
export type Tidied = z.infer<typeof TidiedSchema>;
/** `POST /api/tidied`: `back` brings all of them back; false: they are well where they are. Answers like `GET`. */
export const TidyWishSchema = z.object({ back: z.boolean() });
