import type { McpServer, ToolKind } from '@agentclientprotocol/sdk';

import type { AgentOptions, Permission, StartInput } from '../../protocol/commands.ts';
import type { AgentEvent } from '../../protocol/events.ts';
import type { Abilities, About, Adapter, OutsideChat, PlanSaid } from '../contract.ts';
import type { OwnData } from '../fence.ts';
import type { Happening } from './events.ts';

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
  | Extract<AgentEvent, { type: 'native-goal' }>
  | { type: 'child'; session: string; title: string; state: 'working' | 'ok' | 'failed' };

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
  /** `free`: with no account, and it works without one. */
  signedIn?: { words: string[]; read(exitCode: number, said: string): boolean | 'free' | null };
  /** `Adapter.readLimits` and `limitsAt`. */
  limits?: { read(environment: NodeJS.ProcessEnv): Promise<PlanSaid>; at?: string };
  /** Older ones cannot be used. */
  oldest?: string;
  /** False: starting it only to ask what it can does harm. */
  mayProbe: boolean;
  /** Prints the models, one a line, for an agent that may not be probed. */
  modelWords?: string[];
  /** The mode that stands for a permission. An agent that does not offer it is not given a message. */
  modes: Partial<Record<Permission, string>>;
  /** With `abilities.fence` "ours": what of the person's home it has to write. `fenced` has the mode of `free` then. */
  ownData?(where: { home: string; environment: NodeJS.ProcessEnv }): OwnData;
  /** Modes of its own an agent can change to by itself, and what they mean. */
  standsFor?: Record<string, Permission>;
  /** The modes are given to it at its start. On a busy computer it answers before it has read them, and tells of them afterwards. */
  modesComeLate?: true;
  /** Tool servers of the person that the agent does not load by itself here. `leftOut`: those that cannot start. */
  ownServers?(context: StartContext): { servers: McpServer[]; leftOut: string[] };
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
  /** It is given the further folders by `start`, not with the session. */
  foldersAtStart?: boolean;
  /** Called first, before any session. */
  authenticate?: string;
  capabilities?: Fields;
  sessionMeta?(servers: string[]): Fields;
  /** `request`: a method of its own, if `initialize` says so. `prompt`: a second prompt goes into the running turn. */
  steer?: 'request' | 'prompt';
  /** The message that folds the context. */
  fold?: string;
  /** We carry out its requests for files and terminals. */
  hands: boolean;
  /** Its store can be read by `session/list`, with names, and going on with a chat from there keeps to our permissions. */
  outside: boolean;
  /** In the place of that: its chats by its own files. No program is started. */
  files?: Required<Pick<Adapter, 'outsideChats' | 'outsideFolders' | 'openOutside'>>;
  /**
   * A second store of the same program, which opens a chat of it only when it is started with `words`. `chats` reads its list from its files, so also
   * while one of them is open.
   */
  otherStore?: { words: readonly string[]; holds(session: string, environment: NodeJS.ProcessEnv): boolean; chats(since: number, environment: NodeJS.ProcessEnv): OutsideChat[] };
  /** The sessions that are open somewhere, where it tells; null: it did not say. While there is one it is not started to list the others. */
  openNow?(ask: Ask): Promise<Set<string> | null>;
  /**
   * What was said in a session, where the agent does not tell that by `session/load` or tells less: from its own files, or as its program answers
   * these words. Throws with the code `no-export` where only the protocol is left.
   */
  past?(session: string, environment: NodeJS.ProcessEnv, ask: Ask): AsyncIterable<{ at: number; happening: Happening }>;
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
  /** The call went well, and its result says how the agent's own goal stands. */
  goalIn?(call: Call): Extract<Aside, { type: 'native-goal' }> | null;
  aside?(meta: Fields): Aside[];
  childNote?(method: string, params: Fields): Aside[];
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

export const aboutOf = ({ id, label, mark, meters, places, home, installBy, signIn, untried, note }: Profile): About =>
  ({ id, label, mark, meters, places, install: home ? { ...(installBy && { command: installBy }), address: home } : undefined, signIn, untried, note });
