import type { AdapterId } from './contract.ts';
import type { ServerForm } from './server-forms.ts';

/** Where an agent keeps what a person may tell it: for the person in all projects, and for one project. */

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type Fields = Record<string, unknown>;

export interface SettingsFile {
  file: string;
  format: 'json' | 'toml';
}
export interface Thing {
  name: string;
  /** Links followed. Of a skill: its folder. */
  path: string;
}
/** How a settings file says that one thing is off. `at` is the way to the value that says it. */
export type Switch = SettingsFile & { at: string[] } & (
    | { kind: 'key'; on: Json; off: Json }
    /** The last row that says something about the thing counts. */
    | { kind: 'rows'; row(thing: Thing, on: boolean): Json; says(row: unknown, thing: Thing): boolean | null }
  );
export interface Switches {
  /** All that have a say, the strongest first. */
  read: Switch[];
  write: Switch;
}

export interface HelperPlace {
  folder: string;
  format: 'md' | 'toml';
  /** What a new one needs besides its name, its description and its words. */
  always?: Record<string, string>;
  /** The field of its own file that switches it off. */
  offField?: string;
  switches?: Switches;
}

export interface ServerPlace extends SettingsFile {
  at: string[];
  form: ServerForm;
  /** Its names stand in a list of what is off. Without it the server's own field says so, if the form has one. */
  offList?: Switch;
  /** The list counts in this project only. */
  onlyHere?: boolean;
}

export interface Plugin {
  id: string;
  name: string;
  version: string | null;
  /** Null: the agent does not say. */
  on: boolean | null;
  folder: string | null;
  scope: string | null;
}
export type PluginPlace =
  | {
      kind: 'command';
      program(environment: NodeJS.ProcessEnv): string | null | undefined;
      list: string[];
      read(row: Fields): Plugin | null;
      turn(plugin: Plugin, on: boolean): string[];
    }
  | (SettingsFile & {
      kind: 'settings';
      at: string[];
      /** `key`: its name, or its place in a list. */
      read(key: string, row: unknown): Plugin | null;
      /** The row as it has to be; null: it cannot be said. */
      turn(row: unknown, on: boolean): Json | null;
    });

/** Where an agent keeps its hooks, below `hooks` of each file: for each event groups with a pattern, and in each what is run. */
export interface HookPlace {
  /** In place of `hooks` the file has names a person gives, each with events of its own and `enabled`; at an event without a pattern stands what is run, without a group. */
  isNamed?: true;
  /** A new one goes into the first; all are read. */
  files: SettingsFile[];
  /** What it tells of. `matches`: a pattern chooses among them. */
  events: readonly { name: string; matches: boolean }[];
  /** Any of these says that no hook runs. */
  allOff: (SettingsFile & { at: string[]; value: Json })[];
  /** The variable that holds the project's folder. */
  folderAs?: string;
  /** It runs a new or changed one only once the person agreed to it with this command in its own terminal. */
  asksWith?: string;
}
/** Settings of an agent's own that a person may want to change without opening its file. Each stands at `at` there; nothing there is the agent's own choice. */
export interface Habits {
  file: SettingsFile;
  /** How it speaks and works, by a name. `names`: those the installed program offers. `over`: files of the project that beat this one, the strongest first. */
  style?: { at: string[]; over?: SettingsFile[];names(environment: NodeJS.ProcessEnv): Promise<string[]> };
  /** Its commands run in bounds that the system keeps. */
  sandbox?: { at: string[] };
  /** Tokens at which it folds the context by itself. */
  foldAt?: { at: string[]; least: number };
  /** Models that take over when the chosen one is not to be had, the first first. */
  reserve?: { at: string[] };
  /** Of the sandbox: what runs in it needs no yes (so without a word of the person), and commands that stay out of it. */
  sandboxMore?: { auto: string[]; excluded: string[] };
  /** How much of its reasoning it tells, by the agent's own words. */
  summary?: { at: string[]; names: readonly string[] };
  /** It writes code that calls its tools. `on` stands there then. */
  codeMode?: { at: string[]; on: Json };
}
/** Permission rules of the agent's own. `lists`: below `at` one list for each of deny, ask and allow. `ordered`: one list of action, resource and effect, of which the last that fits counts. */
export type RulePlace = SettingsFile & { kind: 'lists' | 'ordered'; at: string[] };

/** Events that all agents with hooks have. */
export const commonEvents = [
  ...['PreToolUse', 'PermissionRequest', 'PostToolUse'].map((name) => ({ name, matches: true })), { name: 'UserPromptSubmit', matches: false }, { name: 'Stop', matches: false },
  ...['SessionStart', 'SessionEnd', 'SubagentStart', 'SubagentStop', 'PreCompact', 'PostCompact'].map((name) => ({ name, matches: true })),
];

/** Its own commands for bringing plugins in and taking them away. They run in a terminal the person sees. */
export interface PluginActs {
  program: string;
  /** How one is called, to show the way. */
  example: string;
  add(name: string): string[];
  update(plugin: Pick<Plugin, 'id' | 'scope'>): string[];
  remove(plugin: Pick<Plugin, 'id' | 'scope'>): string[];
  /** A place more from which plugins come. */
  source?: { example: string; add(address: string): string[] };
}

/** What an agent starts from a project, or takes for leave, before anybody is asked (`brings.ts`). */
export interface Starts {
  /** Every key in them counts, as a new version may give any of them a meaning, but for the `harmless` ones. Servers are told by `servers`. */
  settings?: { file: string; harmless?: readonly string[] }[];
  /** Files, or folders with files, that count by what is in them, but for what lies beside a skill, and texts without a command or leave in them. */
  code?: string[];
  /** Folders of texts, in which nothing else counts. */
  texts?: string[];
}

export interface Side {
  /** Each group is read as one: the first file of it that is there. */
  instructions: string[][];
  /** Where a new one goes. */
  newInstructions?: string;
  /** Folders of more instructions, a file each. */
  notes?: { folder: string; ending: string }[];
  /** A new one goes into the first; the others are read too. */
  skills: string[];
  skillSwitches?: Switches;
  helpers?: HelperPlace;
  /** Named sets of settings with which the agent can be started: a file of TOML for each, called by the name and this ending. */
  profiles?: { folder: string; ending: string };
  /** A new one goes into the first. */
  servers: ServerPlace[];
  plugins?: PluginPlace;
  hooks?: HookPlace;
  /** Of a person. */
  habits?: Habits;
  rules?: RulePlace[];
  /** Of a person: its own command that looks over its installation and settings, and prints what it found. */
  checkup?: { program(environment: NodeJS.ProcessEnv): string | null | undefined; words: string[] };
  pluginActs?: PluginActs;
  /** Of a person: work that runs at the agent's maker, by its own command. */
  cloud?: {
    program(environment: NodeJS.ProcessEnv): string | null | undefined;
    /** Starts a command that stays until the task is done. `given`: what it is started with. */
    begin(wish: { environment: string; task: string }, given: NodeJS.ProcessEnv): string[];
    /** The id of the task, once what the command printed says that it runs there. From then on it needs the command no more. */
    begunIn(printed: string): string | null;
    /** Why it did not begin, as words for a person. */
    troubleIn(printed: string): string;
  };
  /** Of a project. */
  starts?: Starts;
}

export interface Where {
  home: string;
  environment: NodeJS.ProcessEnv;
  /** The folder of the project one looks at. */
  project: string | null;
}
export interface Places {
  id: AdapterId;
  label: string;
  person(where: Where): Side;
  project(folder: string, where: Where): Side;
}
