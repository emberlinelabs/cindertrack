import type { SDKActiveGoalMessage, SDKMessage, SDKTaskNotificationMessage, SessionCronSummary } from '@anthropic-ai/claude-agent-sdk';

import type { Outgoing } from '../../protocol/commands.ts';
import type { Act, AgentEvent, Context, ContextPart } from '../../protocol/events.ts';
import type { Fields } from './acts.ts';
import { newBackground, type Background } from './background.ts';
import type { Trouble, Turn } from './turn.ts';

/** What the adapter itself has to say, in one course with the messages of the SDK. */
export type Note =
  /** Handed to Claude. Without a message it is something of the adapter's own, such as `/compact`. */
  | { type: 'handed'; uuid: string; message: Outgoing | null }
  /** Taken back while it waited. */
  | { type: 'taken-back'; uuid: string }
  | { type: 'stop-asked' }
  /** The turn is about to be cut short for what waits. */
  | { type: 'gives-way' }
  /** Told by hooks, which know more than the messages. */
  | { type: 'waits'; crons: SessionCronSummary[] }
  | { type: 'window'; size: number; parts?: ContextPart[]; foldsAt?: number }
  /** The process has ended: `closed` by us, or by itself, with a reason if it gave one. */
  | { type: 'gone'; closed: boolean; error: Trouble | null };

/** The end of a task; `output` is what its command has printed. */
export type TaskOver = SDKTaskNotificationMessage & { output?: string };
export type Heard = SDKMessage | SDKActiveGoalMessage | TaskOver | Note;

export type Tokens = Pick<Extract<AgentEvent, { type: 'used' }>, 'input' | 'cacheRead' | 'cacheWritten' | 'output'>;
export type Speech = 'words' | 'thought';
export interface Running {
  name: string;
  input: Fields;
  act: Act;
  parent?: string;
  /** It ends well with its turn, whatever was told of it: a list, or work that was only begun here. */
  settled: boolean;
}

/** All that has to be remembered from one message to the next. */
export interface Course {
  turn: Turn | null;
  /** Handed over and not read yet. */
  waiting: Map<string, Outgoing | null>;
  session: string | null;
  /** What this run has cost, and the sum of the session it was reckoned from: that one goes on where an earlier run left it. Null: it is not told. */
  cost: { paid: number; sum: number } | null;
  /** A request is out and no answer has begun. Null: the program has not said yet when it asks. */
  isAsking: boolean | null;
  model: string | null;
  /** The reply that is being written: its blocks by their index. */
  reply: { id: string; at: number; model: string; usage: Fields; blocks: Map<number, { itemId: string; type: Speech; told: boolean }>; /** Inputs that are told in pieces, by the index of their block. */ writes: Map<number, { itemId: string; tool: string; length: number }> } | null;
  acts: Map<string, Running>;
  /** Calls that are shown in another way, and as an act only when they fail. */
  quiet: Map<string, { name: string; input: Fields; parent?: string }>;
  refused: Set<string>;
  /** Acts whose work left the list. Either news of its end comes next, or none does. */
  left: Set<string>;
  /** What each message of this turn became, for the case that it is taken back. */
  made: Map<string, Array<{ itemId: string; type: Speech }>>;
  steps: Map<string, { text: string; state: Step['state'] }>;
  background: Background;
  /** The last list that was told, as text. */
  listed: string;
  /** How much the context may hold before Claude folds it. */
  window: number | null;
  contextUsed: number | null;
  /** What Claude said last of what fills it, and where it compacts, until that is told. */
  filled: Pick<Context, 'parts' | 'foldsAt'> | null;
  filledTold: string;
  contextTold: string;
  /** The line of a fold whose summary has not come yet. */
  folded: Extract<AgentEvent, { type: 'folded' }> | null;
  /** How long the provider keeps what it was sent: an hour on a plan, five minutes with a key. Null: no reply has said it yet. */
  cacheLife: number | null;
  /** Tokens told so far, by model: the SDK only gives sums over the whole process. Null: an old chat, whose sum is not known yet. */
  counted: Map<string, Tokens> | null;
  /** Undefined: an old chat, of whose goal Claude says nothing when it opens. */
  goal: { text: string } | null | undefined;
  /** This Claude tells of its goal by itself. */
  goalIsTold: boolean;
}

export type Step = Extract<Act, { kind: 'plan' }>['steps'][number];

export const newCourse = (resumed: boolean): Course => ({
  turn: null, waiting: new Map(), session: null, cost: null, isAsking: null, model: null, reply: null,
  acts: new Map(), quiet: new Map(), refused: new Set(), left: new Set(), made: new Map(), steps: new Map(),
  background: newBackground(), listed: '[]',
  window: null, contextUsed: null, filled: null, filledTold: '', contextTold: '', folded: null, cacheLife: null, counted: resumed ? null : new Map(),
  goal: resumed ? undefined : null, goalIsTold: false,
});

/** Who asks, when it is a helper. */
export const helperNamed = (course: Course, agentId: string | undefined): string | undefined =>
  agentId ? course.background.tasks.get(agentId)?.title : undefined;
