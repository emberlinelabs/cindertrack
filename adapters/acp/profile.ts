import type { InitializeResponse, McpServer, PermissionOption, RequestPermissionRequest, SessionUpdate, ToolCallUpdate, ToolKind } from '@agentclientprotocol/sdk';

import type { AgentOptions, Permission, StartInput } from '../../protocol/commands.ts';
import type { AgentEvent } from '../../protocol/events.ts';
import type { Abilities, About, Adapter, Beside, LiveAgent, ModelChoice, OutsideChat, PlanSaid } from '../contract.ts';
import type { OwnData } from '../fence.ts';
import type { Happening, Used } from './events.ts';

export type Fields = Record<string, unknown>;

/** A tool call of the agent with everything told about it so far. */
export interface Call {
  id: string;
  name: string | null;
  title: string | null;
  kind: ToolKind | 'todo' | null;
  input: Fields;
  places: string[];
  diffs: { path: string; oldText?: string | null; newText: string }[];
  text: string;
  /** Terminals of ours it runs in. */
  terminals: string[];
  output: unknown;
}

/** What an agent tells beside the protocol, in words `events.ts` understands. */
export type Aside =
  | { type: 'said'; key: string; level: 'info' | 'warning'; text: string }
  | Extract<AgentEvent, { type: 'native-goal' | 'used' | 'limits' }>
  /** As the protocol would have it. */
  | { type: 'update'; update: SessionUpdate }
  /** `callId`: the call that began it, where the agent says so. */
  | { type: 'child'; session: string; title: string; state: 'working' | 'ok' | 'failed'; callId?: string };
/** The turn came to nothing, although the answer to its prompt says that it ended well. `code`: as an error of the protocol has it. */
export interface Failed { type: 'failed'; code: number; text: string }

/** Starts the agent's program with these words and hears what it prints. */
export type Ask = (words: readonly string[]) => Promise<{ code: number | null; said: string }>;

export interface StartContext {
  start: StartInput;
  /** As they are now; `start.options` is how the chat began. */
  options: AgentOptions;
  environment: NodeJS.ProcessEnv;
  /** Nobody has agreed to what the project's folder brings along: the agent is started without it. */
  isBare: boolean;
  /** Writes a file for this process only and gives its path. */
  write(name: string, text: string): string;
}

/** What `initialize` leaves out or gets wrong about one agent. Everything that is not here comes from its own answers. */
export interface Profile extends Omit<About, 'install'> {
  /** The first whose program is there is taken. */
  commands: ReadonlyArray<readonly [program: string, ...words: string[]]>;
  /** What it could do when it was last tried. The answer to `initialize` corrects `steer`, `resume`, `branch` and `images`. */
  abilities: Abilities;
  /** Where a person gets the program; empty: nobody knows. */
  home: string;
  /** The command its maker gives for that. */
  installBy?: string;
  /** `free`: with no account, and it works without one. `ask`: for a program that has no command for it. */
  signedIn?:
    | { words: string[]; read(exitCode: number, said: string): boolean | 'free' | null; /** As whom, where it says so. */ who?(said: string): string | null }
    | { ask(environment: NodeJS.ProcessEnv): Promise<{ how: boolean | 'free' | null; who: string | null }> };
  /** `Adapter.readLimits`, `limitsAt` and `credit`. */
  limits?: { read(environment: NodeJS.ProcessEnv): Promise<PlanSaid>; at?: string; credit?: number };
  /** Older ones cannot be used. */
  oldest?: string;
  /** False: starting it only to ask what it can does harm. */
  mayProbe: boolean;
  /** Prints the models, one a line, for an agent that may not be probed. */
  modelWords?: string[];
  /** The mode that stands for a permission. An agent that does not offer it is not given a message. */
  modes: Partial<Record<Permission, string>>;
  /**
   * Beside the mode, for an agent that has a setting of its own (category `permissions`) for what it may do unasked: its value for a permission. `otherwise`: it asks
   * about everything, as it also does where this setting is not offered.
   */
  leaves?: Partial<Record<Permission, string>> & { otherwise: string };
  /** With `abilities.fence` "ours": what of the person's home it has to write. `fenced` has the mode of `free` then. */
  ownData?(where: { home: string; environment: NodeJS.ProcessEnv }): OwnData;
  /** Modes of its own an agent can change to by itself, and what they mean. */
  standsFor?: Record<string, Permission>;
  /** The modes are given to it at its start. On a busy computer it answers before it has read them, and tells of them afterwards. */
  modesComeLate?: true;
  /** Tool servers of the person that the agent does not load by itself here. `leftOut`: those that cannot start. */
  ownServers?(context: StartContext): { servers: McpServer[]; leftOut: string[] };
  /** With `abilities.sharesTerminal`: opens the chat with the agent's own program beside it, where the protocol has no way for that. */
  openShared?(profile: Profile, start: StartInput, tell: (event: AgentEvent) => void, beside: Beside): Promise<LiveAgent>;
  start?(context: StartContext): { words?: string[]; environment?: Record<string, string | undefined> };
  /** `start` and `ownServers` heed `isBare`. Left out: this agent takes all that a folder brings, and is not started where nobody has agreed to that. */
  canBeBare?: true;
  /** Further words for a start beside all chats, so that nothing of it stays in the agent's store. `folder` is thrown away afterwards. */
  besideWords?(folder: string, write: StartContext['write']): string[];
  /**
   * The permission a session keeps from its birth in the agent's own program, in that program's words, where it is another than the chosen one: nothing we
   * say at its start changes it. Null: it takes ours.
   */
  keepsOther?(session: string, options: AgentOptions, environment: NodeJS.ProcessEnv): Promise<string | null>;
  /** What the agent takes only when it starts: a change needs a new process, which goes on with the session. */
  onlyAtStart?: ReadonlyArray<'model' | 'permission'>;
  /** It is given the further folders by `start`, not with the session, or works in every folder without being told. */
  foldersAtStart?: boolean;
  /** Called first, before any session. */
  authenticate?: string;
  capabilities?: Fields;
  sessionMeta?(servers: string[]): Fields;
  /** `request`: a method of its own, if `initialize` says so. `prompt`: a second prompt goes into the running turn. */
  steer?: 'request' | 'prompt';
  /** The message that folds the context. */
  fold?: string;
  /** It says nothing of a fold: the turn ends, and that is all. Nor does it say how full the context is after one, wherever that is heard. */
  foldsSilently?: true;
  /** We carry out its requests for files and terminals. */
  hands: boolean;
  /** Its store can be read by `session/list`, with names, and going on with a chat from there keeps to our permissions. */
  outside: boolean;
  /** In the place of that: its chats by its own files. No program is started. */
  files?: Required<Pick<Adapter, 'outsideChats' | 'outsideFolders' | 'openOutside'>> & Pick<Adapter, 'outsideChat'>;
  /**
   * A second store of the same program, which opens a chat of it only when it is started with `words`. `chats` reads its list from its files, so also
   * while one of them is open.
   */
  otherStore?: { words: readonly string[]; holds(session: string, environment: NodeJS.ProcessEnv): boolean; chats(since: number, environment: NodeJS.ProcessEnv): OutsideChat[] };
  /** The sessions that are open somewhere, where it tells; null: it did not say. While there is one it is not started to list the others. */
  openNow?(ask: Ask): Promise<Set<string> | null>;
  /**
   * What was said in a session, where the agent does not tell that by `session/load` or tells less: from its own files, or as its program answers
   * these words. Throws with the code `no-export` where only the protocol is left. `place`: where it stands, as `size` of `files.outsideChat` counts; left
   * out: its number.
   */
  past?(session: string, environment: NodeJS.ProcessEnv, ask: Ask): AsyncIterable<{ at: number; place?: number; happening: Happening }>;
  /**
   * For an agent whose work is done by a service of its own, which goes on when the process here is gone: a turn that still runs there, or that was lost with
   * that service. Until a lost one is given up, it takes no message and no change. With such an agent a session is closed after a stop and before its process
   * goes, or the work would go on; and model, effort and mode are set with a message, when the person can answer what it asks about them.
   */
  turnLeft?(session: string, environment: NodeJS.ProcessEnv): 'running' | 'lost' | null;
  /** The session was begun in the agent's own program, where edits never ask: it takes neither a mode nor tool servers from us. */
  editsFreely?(session: string, environment: NodeJS.ProcessEnv): boolean;
  /** Its models by its own files, or asked in a way of its own, for one that may not be probed and does not print them. */
  models?(environment: NodeJS.ProcessEnv): ModelChoice[] | Promise<ModelChoice[]>;
  /** Whether it has an account, by its answer to `initialize`. */
  hasAccount?(answer: InitializeResponse): boolean;
  /** It takes a tool server by its address, although it does not say so. */
  takesAddresses?: true;
  /** `Adapter.longestCall`. */
  longestCall?: number;
  /** What it says when it has a session no longer. Left out: every refusal to open one means that. */
  gone?: RegExp;
  /** What a session has used up to now, for an agent that counts the whole session in each answer. */
  usedSoFar?(session: string, environment: NodeJS.ProcessEnv): Used | null;
  /** It tells of each request to a model by `childNote`, and the count in its answers is not looked at: that one is of the whole process. */
  tellsEachUse?: true;
  /** An update as the protocol would have it, where the agent says it in words; null: it is not for the person. `isFolding`: the person has asked for that. `isPast`: a chat is read, and nothing but these updates tells of it. */
  heard?(update: Fields, isFolding: boolean, isPast?: boolean): Fields | null;
  /**
   * For an agent whose requests for leave have a name of their own and whose forms have none: the call that one is about, with what the request says of it. `open`:
   * the calls that run and about which nothing is asked yet. `options`: the answers a request for leave offers. Null: it is about none of them.
   */
  about?(request: Fields, open: readonly Call[], options?: readonly PermissionOption[]): ToolCallUpdate | null;
  /** The places a request for leave is about, where the agent writes several as one. Null: it is about one, or none. */
  manyPlaces?(request: Fields): readonly string[] | null;
  /**
   * But for `free`, no request of it is answered with yes here: by no rule we keep, and by nothing agreed to beforehand. What may go in `edits` it lets go itself.
   * The core still goes by the rules the person has written for files, and by those that refuse (`core/permissions/judge.ts`).
   */
  onlyPerson?: true;
  /** With `onlyPerson`: whether a request asks for leave, which `free` gives. Every other is for the person there too, such as one to pay, or of a kind nobody here knows. */
  isLeave?(request: RequestPermissionRequest): boolean;
  /** It makes one text of a message and of what we tell ahead of it, and finds an order such as "/compact" only at the beginning. So that waits for the next message that is none. */
  oneText?: true;
  /** What it says when a turn runs in the session, or was lost, and it takes no change (`turnLeft`). */
  busy?: RegExp;
  /** With `steer: "prompt"`: the word before such a message. It carries no files, and what comes with it the agent takes for the person's will. */
  steerWord?: string;
  /** A file that is no picture is named among the words. Of a link the agent would put all that is in the file into the chat. */
  namesFiles?: true;
  /** Orders to the agent's own program that are given here in another way. */
  notPassed?: RegExp;
  /** What a call is called where its own name says nothing of what it does. */
  named?(call: Call): string | undefined;
  /** What its tools are, where it does not say so itself. */
  tools?: Record<string, NonNullable<Call['kind']>>;
  /** It has to ask for every command, unless everything is allowed. */
  asksForCommands?: true;
  /** Fields of a call that ask for more rights. They are shown first. */
  widens: readonly string[];
  /** Its own tool for questions, where it ends the turn when one is refused: one that is passed over is sent back empty. */
  questionTool?: string;
  /** The field with the agent's own reason. */
  reason?: string;
  /** Takes notes for the model out of a result. */
  tidy?(text: string): { text: string; exitCode?: number };
  /** The name a person knows a helper by, where we gave it another one. */
  helperName?(agent: string): string;
  /** Its result says that the file it wrote was not there before, where no difference tells that. */
  madeNew?(call: Call): boolean;
  /** The call has ended, but what it began goes on. */
  background?(call: Call): { id: string; kind: 'command' | 'helper'; pid?: number } | null;
  /** A count of what was used with this `_meta` ends an answer of its model, and the calls of that answer come after it. The turn waits for what an earlier one left open. */
  endsAnswer?(meta: Fields): boolean;
  /** The file in which the agent gathers what such a command prints. */
  printsTo?(backgroundId: string, environment: NodeJS.ProcessEnv): string | undefined;
  /** The call went well, and its result says how the agent's own goal stands. */
  goalIn?(call: Call): Extract<Aside, { type: 'native-goal' }> | null;
  aside?(meta: Fields): Aside[];
  childNote?(method: string, params: Fields): (Aside | Failed)[];
  /** The session of the helper an update belongs to. */
  childOf?(meta: Fields): string | null;
  /** Where it writes a plan down, outside the project: the person is shown what stands there. */
  planFile?: RegExp;
  /** Words can come this long after the answer to a prompt. */
  tailMs?: number;
  /** Why its provider did not let it in since then, from the agent's own files, where over the protocol it only says that it is so. */
  whyNotLetIn?(session: string, since: number, environment: NodeJS.ProcessEnv): string | null;
  /** Told with a turn that failed. */
  afterFailure?: string;
}

export const fieldsOf = (value: unknown): Fields => (value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Fields) : {});
export const trouble = (code: string, text: string): Error & { code: string } => Object.assign(new Error(text), { code });

export const aboutOf = ({ id, label, mark, meters, places, home, installBy, signIn, signInAway, untried, note }: Profile): About =>
  ({ id, label, mark, meters, places, install: home ? { ...(installBy && { command: installBy }), address: home } : undefined, signIn, ...(signInAway && { signInAway }), untried, note });
