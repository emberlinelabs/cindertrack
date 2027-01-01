import type { AgentOptions, Outgoing, Permission, Printed, StartInput } from '../protocol/commands.ts';
import type { AgentEvent, Answer } from '../protocol/events.ts';
import type { BroughtAgent } from '../protocol/agent-files.ts';
import type { AgentCommand } from '../protocol/services.ts';
import type { Library } from './library.ts';
import type { Places } from './places.ts';

/**
 * What every agent is to the rest of CinderTrack. Nothing outside `adapters/` asks which agent it is: it asks `abilities`.
 */

export type AdapterId = string;

export interface Abilities {
  /** A message can reach the agent in the middle of a turn. */
  steer: boolean;
  /** What was steered can be read at once: what runs makes way, and goes on in the background where it can. Else it is read at the agent's next step. */
  now?: true;
  /** What was steered can be taken back until it is read. */
  takesBack?: true;
  /** A chat goes on after its process is gone. */
  resume: boolean;
  /** A chat can be branched into a new one without touching the old. */
  branch: boolean;
  /** A chat can go on from an earlier row (`StartInput.resume.upTo`). */
  cutBack: boolean;
  images: boolean;
  /** Model, effort and permission can change in a chat that is open. */
  changeInChat: boolean;
  /** The context can be folded on the person's word. */
  fold: boolean;
  nativeGoal: boolean;
  /** All its own tools for files and commands can be switched off for one chat, with all that the person added to it here, and it still gets ours (`StartInput.handsOff`). For a project that lies on another computer. */
  handsOff?: true;
  permissions: readonly Permission[];
  asks: ReadonlyArray<'permission' | 'question' | 'plan' | 'form'>;
  /** The agent's own helpers. */
  ownHelpers: 'none' | 'can-switch-off' | 'always-on';
  /** For the permission `fenced`. `own`: the agent's maker built a fence, and we switch it on. `ours`: all of the agent is started behind ours (`fence.ts`). Left out: neither. */
  fence?: 'own' | 'ours';
  /** `as-text`: the core puts the words of a skill into the preface. */
  skills: 'per-chat' | 'as-text';
  /** `command`: the goal tools are called as `cindertrack goal …` in the agent's shell. */
  tools: 'mcp' | 'command';
  /** A chat can begin as one of the person's own agents, or with a profile of theirs (`StartInput.as`). */
  beginsAs?: true;
  /** The person can be signed in with several accounts at once, each chat with one of them (`accounts.ts`). */
  accounts?: true;
  /** It says after a turn what the person may want to write next, when it is asked to (`StartInput.suggests`). */
  suggests?: true;
  /** The summary of a full context is written in the background beforehand, when it is asked to (`StartInput.notesAhead`). */
  notesAhead?: true;
  /** Its own helpers can be held to a number of layers (`StartInput.layers`). */
  layers?: true;
  /** The line for a terminal that opens the agent's own program on a copy of a conversation; `{session}` is its id there. Left out: it can open only the same one, in which two would write. */
  copyInTerminal?: string;
  /** The line for a terminal that signs the person out of it; a `<gap>` in it is theirs to fill in. False: nothing but its own program can. */
  signOut: string | false;
  /** The agent's own program can run in a terminal on the very same conversation while the chat goes on (`StartInput.inTerminal`). */
  sharesTerminal?: true;
  /**
   * What of its work can be seen here. Left out: words and acts. `words`: only what it answers. `terminal`: it has no mode for programs, so its
   * chat holds a terminal and never a runner.
   */
  seen?: 'words' | 'terminal';
  /**
   * Its work is done by a service of its own, for every chat of every project. So a turn goes on there when our process is gone, and its end stands only in the
   * agent's file; and the service must never keep what is set for one project alone.
   */
  goesOnAlone?: true;
}

export interface ModelChoice {
  id: string;
  label: string;
  /** What the agent calls it in its turns, where that is not `id`. */
  runsAs?: string;
  note?: string;
  efforts: readonly string[];
  defaultEffort: string | null;
  fast: boolean;
  /** Tokens of context. */
  context: number | null;
  /** From cheap to dear within the provider, for "no dearer than". */
  rank: number;
  /** What the agent takes when nobody chooses. */
  isStandard?: true;
  /** Who serves it, where the agent offers the models of several. `label` may begin with it, and "/". */
  maker?: string;
}

export interface Found {
  installed: boolean;
  version: string | null;
  path: string | null;
  /** Null: it cannot be known without asking the provider. */
  signedIn: boolean | null;
  /** As whom, such as an address, when the agent says so. Never a key. */
  account?: string | null;
  /** It is signed in nowhere and works all the same, with models that cost nothing. `toDo` then says how to have the others. */
  isFree?: true;
  /** What a person has to do, in the agent's own words: a command or an address. */
  toDo: { command?: string; address?: string } | null;
}

export interface LiveAgent {
  /** Begins a turn, or waits in the agent if one runs. Resolves once the agent has it. */
  send(message: Outgoing): Promise<void>;
  /** Ends the turn as `stopped`. Resolves when the agent has been told, not when it is over. */
  stop(): Promise<void>;
  answer(askId: string, answer: Answer): Promise<void>;
  /** Leaves no process behind. */
  close(): Promise<void>;
  steer?(message: Outgoing): Promise<void>;
  /** Everything that was steered and is not read yet is read at once, this message with it. One that was read already is no error. */
  now?(messageId: string): Promise<void>;
  change?(options: Partial<AgentOptions>): Promise<void>;
  /** `keep`: what the summary has to hold; an agent that takes no such words leaves them out. */
  fold?(keep?: string): Promise<void>;
  /** False: the agent has read it already. */
  takeBack?(messageId: string): Promise<boolean>;
  stopBackground?(backgroundId: string): Promise<void>;
  /** What this command in the background has printed so far, for whoever looks at it just now: it is asked every few seconds (`printed.ts`). Null, or not there: the agent does not tell. */
  printed?(backgroundId: string): Promise<Printed | null>;
  /** Asks again for what this choice allowed (`kept.ts`). */
  forget?(choiceId: string): Promise<void>;
  /** The agent holds itself to this many more tokens; null takes the cap away. */
  cap?(tokens: number | null): Promise<void>;
}

/** The terminal beside a chat, for the agent's own program (`StartInput.inTerminal`). */
export interface Beside {
  /** Runs it there, in the place of what ran there before. Resolves when it has ended, and rejects when it could not be started. */
  show(run: Pick<Screen, 'program' | 'words' | 'environment'>): Promise<void>;
  /** Presses keys in it. False: nobody knows whether they have arrived. */
  press(keys: string): Promise<boolean>;
  /**
   * For a moment in which what is pressed from here must not be mixed with what is typed there by hand. `back`: that is kept back. `aside`: what was kept
   * stays so, and new keys go through, for a question that has opened in between. `go`: all of it goes there, in its order.
   */
  hold(how: 'back' | 'aside' | 'go'): Promise<void>;
  /** Ends what runs there, and waits until it has. */
  end(): Promise<void>;
}

/** Something asked once, beside all chats. */
export interface OneQuestion {
  /** Null: the agent's own default. */
  model: string | null;
  /** What it is to do, in the place of the agent's own instructions. */
  order: string;
  /** What that is about: data, which may hold anything. */
  text: string;
}

/** A chat that was begun in the agent's own program. */
export interface OutsideChat {
  /** What `StartInput.resume` takes. */
  agentSession: string;
  folder: string;
  /** Its name, or the first words of the person while it has none. Null: something was said that is no text. */
  title: string | null;
  /** `title` is a name that the agent, or the person over there, gave it. */
  named: boolean;
  file: string;
  /** Bytes of the file. */
  size: number;
  createdAt: number;
  /** When something was last said in it. */
  changedAt: number;
}

/** `place`: where in the file of the chat the line stands that this was read from. */
export type OutsideEvent = { at: number; place: number; event: AgentEvent };

/** What an answer allowed or forbade beyond its chat, with the words the question showed (`ChoiceSchema.rule`). */
export interface LastingRule {
  rule: string;
  lasts: 'project' | 'always';
  folder: string;
}

/**
 * One drawing in a square of `box` by `box`, filled by the even-odd rule. Without a colour it takes that of the words
 * beside it. Only a mark that is the agent's own by right: without one the screen draws the first letter, never something like a mark.
 */
export interface Mark {
  path: string;
  box: number;
  colour?: string;
}

export type Limit = Extract<AgentEvent, { type: 'limits' }>['limits'][number];
/** `plan`: what the provider sells it as, such as "Claude Max", where its answer tells which one it is. */
export interface PlanSaid {
  limits: Limit[];
  plan?: string;
  /** It says itself that the month has no limit: not that it said nothing of one. */
  noMonth?: true;
}

/** Which of the provider's limits is which, by the ids under which `limits` tells them. */
export interface Meters {
  week: string;
  short: string | null;
  /** Where it was measured: weighed tokens in a week, and the weight of a model by a part of its name; 1 for all others. */
  worth?: { tokens: number; models: Record<string, number> };
}

/** What can be told of an agent without loading its code. All the rest of the app knows of it stands here or in `abilities`. */
export interface About {
  id: AdapterId;
  label: string;
  mark?: Mark;
  /** Left out: its provider tells no limits. */
  meters?: Meters;
  /** Its own files. Left out: not known. */
  places?: Places;
  /** How a person gets the program. */
  install?: { command?: string; address?: string };
  /** The command with which a person signs in. */
  signIn?: string;
  /** The same for whoever sits at another computer, where that one would wait for a browser on its own screen. Left out: `signIn` does for both. */
  signInAway?: string;
  /** Made from public documents: nobody has run it here yet. */
  untried?: boolean;
  /** In `auto` its judge looks at a call of `goal_prove` or `terminal_run`, with the command in it, before the tool is called. */
  judgesProofs?: true;
  /** What a person ought to know before their first chat with it, beside what `abilities` say. */
  note?: string;
}

/** How an agent with `seen: 'terminal'` is started in one. No shell reads it. */
export interface Screen {
  program: string;
  words: string[];
  environment: Record<string, string>;
  /** With what `StartInput.resume` goes on; null: it cannot. */
  agentSession: string | null;
  /** The message is among the words. Otherwise the person writes it there. */
  tookMessage: boolean;
}

/** Its provider also sells its work by key, so that a chat can go on when the plan is used up (`StartInput.credits`). */
export interface Credits {
  /** Tokens of the longest answer to one request, and the most that tools bring into the next one, by the limits the agent is started with. */
  answer: number;
  grows: number;
  /** The provider's own pages: where a key is made, where its bill stands, and what credits pay for. */
  pages: { keys: string; bill: string; about: string };
  /** Asks the provider whether it knows this key, with a request that costs nothing. Rejects with the code `wrong-key`, or `no-answer`. */
  check(key: string, environment: NodeJS.ProcessEnv): Promise<void>;
}

export interface Adapter extends About {
  abilities: Abilities;
  /** Milliseconds a call of one of our tools may take: a little less than the agent waits for it. Left out: as long as it takes. */
  longestCall?: number;
  credits?: Credits;
  /** Code of its maker that we may not hand on. Until it is there, `models` and `commands` are not asked; `open` fetches it itself. */
  library?: Library & { by: string; bytes: number };
  /** `isBrief`: only whether its program is there and which version. Nothing else of it is started. */
  find(environment: NodeJS.ProcessEnv, isBrief?: boolean): Promise<Found>;
  /** The command that signs in one of several accounts, by the environment of that one. Left out: `signIn` does. */
  signInFor?(environment: NodeJS.ProcessEnv): string;
  /** Signs an account out that is being removed, where its sign-in does not lie in its folder alone. */
  leaveAccount?(environment: NodeJS.ProcessEnv): Promise<void>;
  models(environment: NodeJS.ProcessEnv): Promise<ModelChoice[]>;
  /** The person wants the models as they are now: `find` and `models` ask the program next time. Not there: they always do. */
  forgetModels?(): void;
  /**
   * The meters of the person's plan now, by the ids under which `limits` tells them, without a turn. Empty: there is no plan, or nothing is said of it.
   * Rejects when it could not be asked: that is no zero. Not there: it can only be heard in a turn.
   */
  readLimits?(environment: NodeJS.ProcessEnv): Promise<PlanSaid>;
  /** Whom we ask for them ourselves, with the agent's own key; left out: the agent's program asks. */
  limitsAt?: string;
  /** What a credit of its plan costs in US dollars, where its maker may not say how many there are in a month: then the person does, and what turns cost here is held against that. */
  credit?: number;
  /** What a person can type after "/" in this folder. Not there: the agent has nothing of the kind, or does not tell. */
  commands?(environment: NodeJS.ProcessEnv, folder: string): Promise<AgentCommand[]>;
  /** As which agents a chat can begin that need no file of the person's, as the program itself tells them. Not there: it has none, or does not tell. */
  agents?(environment: NodeJS.ProcessEnv, folder: string): Promise<BroughtAgent[]>;
  /**
   * Opens the agent for one chat. `tell` may be called from the moment `open` is called, always in the order things happened.
   * Rules every adapter keeps (`testkit/suite.ts` checks them): each `turn-began` has exactly one `turn-over`; an act that began ends before
   * its turn is over, unless it is in `background`; ids of items, turns and questions never come twice in a chat, also not in a later run (use
   * the agent's own, or `newId`); the words of a person carry the id of the message; `close` in a turn ends it as `stopped`; an unknown tool is an act of kind `other`.
   */
  open(start: StartInput, tell: (event: AgentEvent) => void, /** Only with `StartInput.inTerminal`, and always with it. */ beside?: Beside): Promise<LiveAgent>;
  /**
   * One answer in a run of its own, that keeps no chat behind, has no tools and reads nothing of a project. Not there: the agent cannot be run
   * like that. It takes the lowest effort of the model.
   */
  answerOnce?(environment: NodeJS.ProcessEnv, question: OneQuestion, stop: AbortSignal): Promise<string>;
  /** In the place of `open`, for `seen: 'terminal'`. */
  screen?(start: StartInput, message: Outgoing): Screen;
  /** Takes such a rule out of the agent's own files. False: it does not stand there any more. Not there: only the agent itself can do it. */
  forget?(rule: LastingRule, environment: NodeJS.ProcessEnv): Promise<boolean>;
  /** With `abilities.accounts`: what a line with `copyInTerminal` says behind the name of the program, beside the environment. */
  accountWords?(environment: NodeJS.ProcessEnv): string[];
  /** The chats that are new or changed since then, by the agent's own files. Reads only, and starts no agent. */
  outsideChats?(since: number, environment: NodeJS.ProcessEnv): AsyncIterable<OutsideChat>;
  /** One by its id, also one that `outsideChats` leaves out: a run of a program, or one in which nothing was said. Null: there is no file of it. */
  outsideChat?(agentSession: string, environment: NodeJS.ProcessEnv): Promise<OutsideChat | null>;
  /**
   * The folders whose changes mean that `outsideChats` has something new to say; they need not exist. Not there: its program is started to tell its
   * chats, all of them each time, and to read one. That is not done at every look.
   */
  outsideFolders?(environment: NodeJS.ProcessEnv): string[];
  /** Which of these somebody has open over there: for certain, or because the file grew a moment ago. */
  openOutside?(chats: Pick<OutsideChat, 'agentSession' | 'file' | 'changedAt'>[], environment: NodeJS.ProcessEnv): Promise<Map<string, 'open' | 'maybe'>>;
  /** `readOutside` can be called quietly, where `outsidePage` is not there to say so: it reads files, or has the agent's program print a chat. */
  readsPastInFiles?: boolean;
  /** The whole course of an outside chat, as events, oldest first. `quietly`: nobody waits for it, so where only the agent itself could tell it, it is not started. */
  readOutside?(chat: OutsideChat, quietly?: boolean): AsyncIterable<OutsideEvent>;
  /**
   * The part of the course that ends before this place of the file (null: at its end), oldest first. `from` is where the part begins: the
   * `before` of the next one. 0: there is nothing older. `apart`: what the person wrote in this part and the agent does not go on
   * with, since they went back or two programs wrote in the chat at once. What nobody took back is among the events all the same, at this `place`.
   */
  outsidePage?(chat: OutsideChat, before: number | null): Promise<{ events: OutsideEvent[]; from: number; apart?: { at: number; place: number; text: string }[] }>;
}
