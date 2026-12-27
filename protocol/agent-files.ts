import { z } from 'zod';
import { SideSchema } from './begins-as.ts';
import { kinded } from './tagged.ts';

/**
 * The agents' own files, as the screens ask for them under `/api/agent-files/…`. `?project=` (in a wish: `project`) names the project one
 * looks at; without it there is only the person's side. A `version` is that of what was read; with another one a change is refused (`changed`).
 */

export type SideName = z.infer<typeof SideSchema>;
const ToSchema = z.object({ agent: z.string().max(100), side: SideSchema });

/** `GET agents`: what each agent has a way for, on each side. */
export const DeskAgentsSchema = z.array(z.object({
  id: z.string(),
  label: z.string(),
  side: SideSchema,
  instructions: z.boolean(),
  helpers: z.boolean(),
  /** A skill can be switched off for it alone. */
  skillSwitch: z.boolean(),
  plugins: z.boolean(),
  /** How a plugin is called that this agent brings in by its own command, and, where it has such, a place plugins come from. Null: it has no command for that. */
  pluginActs: z.object({ example: z.string(), source: z.string().nullable() }).nullable().default(null),
  /** What a server for it may have, for each place it keeps servers in. */
  servers: z.array(z.object({ file: z.string(), folder: z.boolean(), streams: z.array(z.enum(['sse', 'ws'])).readonly(), fills: z.boolean() })),
}));
export type DeskAgent = z.infer<typeof DeskAgentsSchema>[number];

/* Texts */

/** `GET instructions`: every file that is there, and for each agent without one the place for it. */
export const TextLineSchema = z.object({
  path: z.string(),
  side: SideSchema,
  /** Those that read it now. Another file can stand before it. */
  agents: z.array(z.string()),
  /** Null: it is not there yet, or cannot be read (`there`). */
  version: z.string().nullable(),
  there: z.boolean(),
  bytes: z.number(),
  /** Where it leads, if it is a link. */
  link: z.string().nullable(),
});
export type TextLine = z.infer<typeof TextLineSchema>;

/** `GET text?path=`. */
export const TextSchema = z.object({ path: z.string(), side: SideSchema, agents: z.array(z.string()), link: z.string().nullable(), text: z.string(), version: z.string() });
export type Text = z.infer<typeof TextSchema>;

/** `GET skills`: what is one skill stands here once, whoever reads it and from wherever. */
export const SkillLineSchema = z.object({
  name: z.string(),
  about: z.string(),
  /** Where it is found, the real place first if it is among them. */
  at: z.array(z.object({ path: z.string(), side: SideSchema, link: z.string().nullable() })),
  /** Of its `SKILL.md`. Null: it leads away from the agents' own folders and is not opened. */
  version: z.string().nullable(),
  /** The other files in it, as many as 200. */
  files: z.array(z.string()),
  /** About how many: `listed` every chat pays that has it, `whole` one that uses it. */
  tokens: z.object({ listed: z.number().int(), whole: z.number().int() }),
  agents: z.array(z.object({ id: z.string(), side: SideSchema, on: z.boolean(), canSwitch: z.boolean() })),
});
export type SkillLine = z.infer<typeof SkillLineSchema>;

/** An agent that a program brings along. */
export interface BroughtAgent { name: string; about: string }

/** `GET helpers`. */
export const HelperLineSchema = z.object({
  path: z.string(),
  agent: z.string(),
  side: SideSchema,
  name: z.string(),
  about: z.string(),
  version: z.string().nullable(),
  link: z.string().nullable(),
  on: z.boolean(),
  canSwitch: z.boolean(),
});
export type HelperLine = z.infer<typeof HelperLineSchema>;

/* Tool servers */

const texts = z.record(z.string().min(1).max(200), z.string().max(20_000));
/** A tool server (MCP), said the same way for every agent. A value that comes from the environment is written `${NAME}`; of a secret only dots go out. */
export const ServerSchema = z.strictObject({
  /** A program that is started, with its arguments, its environment and its folder. */
  command: z.string().min(1).max(4096).optional(),
  args: z.array(z.string().max(20_000)).max(200).optional(),
  env: texts.optional(),
  folder: z.string().min(1).max(4096).optional(),
  /** Or an address, with what is sent along. */
  address: z.string().regex(/^https?:\/\/|^wss?:\/\/|^\$\{/).max(8192).optional(),
  headers: texts.optional(),
  /** How the address is spoken to, if not over "Streamable HTTP". */
  stream: z.enum(['sse', 'ws']).optional(),
});
export type Server = z.infer<typeof ServerSchema>;

export const ServerSpotSchema = z.object({
  agent: z.string().max(100),
  side: SideSchema,
  /** An agent may have several places for servers: which of them, from 0. */
  place: z.number().int().nonnegative().default(0),
  name: z.string().min(1).max(200),
});
export type ServerSpot = z.infer<typeof ServerSpotSchema>;
export const ServerLineSchema = ServerSpotSchema.extend({
  file: z.string(),
  /** Of this server alone: the rest of the file may change as it likes. */
  version: z.string(),
  on: z.boolean(),
  canSwitch: z.boolean(),
  /** The switch counts in one project only: without a project there is none. */
  onlyHere: z.boolean(),
  /** What an agent has written into its settings may break our rules for a new one. */
  server: z.object({ ...ServerSchema.shape, command: z.string().optional(), address: z.string().optional(), folder: z.string().optional(), args: z.array(z.string()).optional(), env: z.record(z.string(), z.string()).optional(), headers: z.record(z.string(), z.string()).optional() }),
  /** What is started, or the address, as one line. */
  line: z.string(),
  /** Fields of its agent that are not shown. */
  more: z.array(z.string()),
});
export type ServerLine = z.infer<typeof ServerLineSchema>;
export const TroubleSchema = z.object({
  agent: z.string(),
  side: SideSchema,
  file: z.string(),
  /** Where it cannot be read any more; null: that is not what is wrong. */
  line: z.number().int().nullable(),
  text: z.string(),
});
export type Trouble = z.infer<typeof TroubleSchema>;
/** `GET servers`. */
export const ServersSchema = z.object({ servers: z.array(ServerLineSchema), troubles: z.array(TroubleSchema) });

/** `POST servers/ask`. */
export const HeardSchema = z.object({
  ok: z.boolean(),
  /** Its own name and version. */
  who: z.string().nullable(),
  /** `tokens`: about how many its description costs a chat that has it. */
  tools: z.array(z.object({ name: z.string(), about: z.string(), tokens: z.number().int() })),
  /** Of all of them together. */
  tokens: z.number().int(),
  /** Why not, without the secrets of the server. */
  text: z.string().nullable(),
  needsSignIn: z.boolean(),
});
export type Heard = z.infer<typeof HeardSchema>;

/** `POST servers/read`: what somebody copied from a readme. None: nothing in it is a server. */
export const PastedSchema = z.object({ servers: z.array(z.object({ name: z.string(), server: ServerSchema })) });
export type Pasted = z.infer<typeof PastedSchema>['servers'][number];

/* Plugins and quick commands */

/** `GET plugins`. */
export const PluginLineSchema = z.object({
  id: z.string(),
  name: z.string(),
  version: z.string().nullable(),
  /** Null: the agent does not say. */
  on: z.boolean().nullable(),
  scope: z.string().nullable(),
  agent: z.string(),
  side: SideSchema,
  canSwitch: z.boolean(),
  /** The skills it brings, by name. */
  skills: z.array(z.string()),
});
export type PluginLine = z.infer<typeof PluginLineSchema>;
export const PluginsSchema = z.object({ plugins: z.array(PluginLineSchema), troubles: z.array(z.object({ agent: z.string(), text: z.string() })) });

/** Such as `mod+shift+b`; `mod` is Command on a Mac and Control elsewhere. */
export const shortcutForm = /^(?:(?:mod|ctrl|alt|shift)\+)+(?:[a-z0-9]|f\d{1,2}|enter|space|up|down|left|right)$/;
/** Keys that are the app's own, or that everybody's fingers know: nothing else may lie on them. */
export const ourKeys: ReadonlySet<string> = new Set(['mod+k', 'mod+s', 'mod+z', 'mod+enter', 'mod+c', 'mod+v', 'mod+x', 'mod+a', 'mod+f', 'mod+shift+e', 'mod+shift+enter', 'alt+up', 'alt+down', 'alt+enter']);
/** A browser never gives these away. */
export const browserKeys: ReadonlySet<string> = new Set(['mod+t', 'mod+n', 'mod+w', 'mod+q', 'mod+shift+t', 'mod+shift+n', 'mod+shift+w', 'mod+l', 'mod+r']);
const known = [
  // Of browsers.
  ...'abcdghijmnoprtuvwz'.split('').map((key) => `mod+shift+${key}`), ...'bcfijuw'.split('').map((key) => `mod+alt+${key}`),
  // Of the systems: logging out, pictures of the screen, the dock, looking up a word, a locked or a full screen.
  ...'q3456'.split('').map((key) => `mod+shift+${key}`), ...'dhm8'.split('').map((key) => `mod+alt+${key}`), ...'dfq'.split('').map((key) => `mod+ctrl+${key}`), 'mod+alt+shift+q',
];
/** Whether the file of a project may lay a command on it: a letter or a digit with two keys held, and none that means something already. */
export const isFreeKey = (shortcut: string): boolean => /^(?:(?:mod|ctrl|alt|shift)\+){2,}[a-z0-9]$/.test(shortcut) && !known.includes(shortcut) && !ourKeys.has(shortcut);
/** What hides text, or pushes the rest of it out of sight. */
export const hides = /[\p{Cc}\p{Cf}\u2028\u2029]|\s{20}/u;
/** They stand in `.cindertrack/commands.json` and come with the repository, so what is shown of one has to be all of it. */
export const QuickCommandSchema = z.object({
  name: z.string().trim().min(1).max(60).refine((text) => !hides.test(text)),
  command: z.string().trim().min(1).max(4000).refine((text) => !hides.test(text)),
  shortcut: z.string().regex(shortcutForm).optional(),
});
export type QuickCommand = z.infer<typeof QuickCommandSchema>;
/** In one list. */
export const mostCommands = 100;
/** `GET commands`. */
export const QuickCommandLineSchema = QuickCommandSchema.extend({ version: z.string() });
export type QuickCommandLine = z.infer<typeof QuickCommandLineSchema>;

/** As `hides`, for words of several lines; signs that join letters or pictures are none that hide. */
export const hidesInWords = /[^\P{Cc}\n\t]|(?![\u200c\u200d])\p{Cf}/u;
/** Words for a chat, kept to be said again. They stand in the same file under `prompts`, which a version before them leaves alone. `send`: they go at once, and not into the box first. */
export const QuickPromptSchema = z.object({
  name: QuickCommandSchema.shape.name,
  prompt: z.string().trim().min(1).max(8000).refine((text) => !hidesInWords.test(text)),
  send: z.literal(true).optional(),
  shortcut: QuickCommandSchema.shape.shortcut,
});
export type QuickPrompt = z.infer<typeof QuickPromptSchema>;
/** `GET prompts`. */
export const QuickPromptLineSchema = QuickPromptSchema.extend({ version: z.string() });
export type QuickPromptLine = z.infer<typeof QuickPromptLineSchema>;

/* Copies */

/** `GET copies`: what was there before we changed or deleted it, the newest first; kept for 30 days. */
export const CopyLineSchema = z.object({ id: z.string(), path: z.string(), why: z.enum(['changed', 'deleted']), what: z.enum(['file', 'folder', 'link']), at: z.number(), /** The one it belongs to; null: the person's own. */ project: z.string().nullable() });
export type CopyLine = z.infer<typeof CopyLineSchema>;
/** `GET copies/:id`: the copy beside what stands there now. Settings may hold secrets, so of them only names are told. */
export const CopyDiffersSchema = z.discriminatedUnion('kind', [
  /** Null: there is, or was, no such file. Of a folder it is the `SKILL.md`. */
  kinded('text', { was: z.string().nullable(), now: z.string().nullable() }),
  /** What bringing it back would do to each. `more`: there are others. */
  kinded('names', { names: z.array(z.object({ name: z.string(), how: z.enum(['comes', 'changes', 'goes']) })), more: z.boolean() }),
  /** It cannot be read as text. */
  kinded('none', {}),
]);
export type CopyDiffers = z.infer<typeof CopyDiffersSchema>;

/* Wishes */

const project = z.string().nullable().default(null);
const version = z.string().nullable();
const path = z.string().max(4096);
const named = { name: z.string(), about: z.string().trim().min(1).max(1024), words: z.string().max(1_000_000) };

/** `POST text`; `version` null: a new file. Answers `{ version }`. */
export const TextWishSchema = z.object({ project, path, version, text: z.string() });
/** `POST remove`. Answers `{ copy }`, the way back. */
export const RemoveWishSchema = z.object({ project, path, version });
/** `POST make`. Answers `{ path, version }`. */
export const MakeWishSchema = z.object({ project, kind: z.enum(['skill', 'helper']), to: ToSchema, ...named });
/** `POST copy`. Answers `{ path, left }`; `left`: what stayed behind. */
export const CopyWishSchema = z.object({ project, kind: z.enum(['instructions', 'skill', 'helper']), path, to: ToSchema });
export const MadeSchema = z.object({ path: z.string(), version: z.string().optional(), left: z.array(z.string()).default([]) });
/** `POST turn`. */
export const TurnWishSchema = z.discriminatedUnion('kind', [
  kinded('skill', { project, path, agent: z.string().max(100), side: SideSchema, on: z.boolean() }),
  kinded('helper', { project, path, on: z.boolean() }),
  kinded('server', { project, spot: ServerSpotSchema, on: z.boolean() }),
  kinded('plugin', { project, agent: z.string().max(100), side: SideSchema, id: z.string().max(500), scope: z.string().nullable(), on: z.boolean() }),
]);
/** `POST servers`: a new one (`version` null), a changed one, or none any more (`server` null), which answers `{ back }`. */
export const ServerWishSchema = z.object({ project, spot: ServerSpotSchema, version, server: ServerSchema.nullable() });
/** `POST servers/back`: a server that was taken away stands there again as it was, for as long as the core runs. */
export const ServerBackWishSchema = z.object({ project, back: z.string() });
/** `POST servers/copy`. `shares`: a secret now stands in a file of the project, which may go into Git. */
export const ServerCopyWishSchema = z.object({ project, spot: ServerSpotSchema, to: ToSchema.extend({ name: z.string().optional() }) });
export const ServerCopiedSchema = ServerSpotSchema.extend({ left: z.array(z.string()), shares: z.boolean() });
/** `POST servers/ask`. The version makes sure that what is started is what the person was shown. */
export const ServerAskWishSchema = z.object({ project, spot: ServerSpotSchema, version: z.string() });
export const PasteWishSchema = z.object({ project, text: z.string().max(100_000) });
/** `POST commands`. `was`: the one that is changed or, with `command` null, taken away. */
export const QuickCommandWishSchema = z.object({ project, was: z.object({ name: z.string(), version: z.string() }).nullable(), command: QuickCommandSchema.nullable() });
/** `POST prompts`. */
export const QuickPromptWishSchema = z.object({ project, was: z.object({ name: z.string(), version: z.string() }).nullable(), prompt: QuickPromptSchema.nullable() });
/** `POST copies/:id/back`: puts it back to where it lay. */
export const CopyBackWishSchema = z.object({ project });
/** `POST plugins/run`: the agent's own command does it, in a terminal of which this answers the `ShellLine`. `name`: of a new one or a place, else the id of one that is there. */
export const PluginRunWishSchema = z.object({ project, agent: z.string().max(100), side: SideSchema, act: z.enum(['add', 'source', 'update', 'remove']), name: z.string().trim().min(1).max(500), scope: z.string().nullable().default(null) });
