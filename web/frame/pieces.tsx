import { createElement, isValidElement, lazy, Suspense, useEffect, useMemo, useRef, type ComponentType, type ReactNode } from 'react';
import { Box, NewBox } from '../chat/composer.tsx';
import { ChatList } from '../list/chat-list.tsx';
import { Finder } from '../list/finder.tsx';
import { Usage } from '../list/usage.tsx';
import { t } from '../words/words.ts';
import type { Reply } from '../../protocol/reply.ts';
import type { Agent, Look } from '../../protocol/services.ts';
import type { ProjectLine } from '../../protocol/wire.ts';
import type { Draft } from '../chat/draft.ts';
import type { QueuedProps } from '../chat/queue.tsx';
import type { ChatMenuProps } from '../list/chat-menu.tsx';
import type { HitsProps } from '../list/finder-hits.tsx';
import type { RunsOnProps } from '../list/helper-look.tsx';
import type { AgentPlan } from '../list/plans.ts';
import type { MenuItem } from '../parts/menu.tsx';
import type { FilesOf } from '../live/looks.ts';
import { Held } from './held.tsx';
import { late } from './late.ts';
import type { PanelView } from './place.ts';

/** The screens and pieces of the other folders, by the names they are exported with. */
interface Pieces {
  Transcript: { chatId: string };
  SubAgent: { chatId: string; helperId: string; itemId?: string | undefined };
  AgentPage: { chatId: string; path: string | undefined; itemId: string | undefined; isAlone: boolean };
  Box: { chatId: string };
  NewBox: { projectId: string; ownFolder: boolean; from?: string; folder?: string; folders?: string[]; canSplit?: boolean; onOwnFolder?: ((isOwn: boolean) => void) | undefined; place?: ReactNode; aside?: ReactNode; onAddFolder?: () => void };
  Asks: { chatId: string };
  Queued: QueuedProps;
  QuotesHere: { box: string; text: string };
  AsReply: { name: string; draft: Draft & { reply: Reply }; onBack(): void };
  TrustCard: { of: FilesOf; isReviewing?: boolean; onDone?: () => void };
  ChatGoals: { chatId: string };
  GoalMention: { goalId: string };
  GoalBody: { goalId: string };
  GoalMenu: { goalId: string };
  LandBar: { goalId: string };
  AllGoals: object;
  Track: { chatId: string; openId: string | null; isPhone: boolean; head: (at: HTMLElement | null) => void };
  GoalOnTrack: { goalId: string; chatId: string };
  Compare: { id: string };
  Settings: { page: string | undefined };
  ChatWorkflow: { of: string };
  Schedules: { id: string | undefined; change: boolean | undefined };
  ChatList: object;
  MarkedBar: { isAway: boolean };
  Knocks: object;
  UpdateCard: object;
  FirstStart: { onBegun: () => void };
  Finder: object;
  Hits: HitsProps;
  ChatMenu: { chatId: string; button: ReactNode };
  ChatMenuOf: ChatMenuProps;
  HelperRunsOn: RunsOnProps;
  Usage: { chatId: string | null };
  UsagePanel: { agents: AgentPlan[]; now: number };
  BeginIn: { button: ReactNode; value?: string | null; also?: MenuItem[] };
  Bench: { projectId: string };
  ProjectMenu: { project: ProjectLine };
  Changes: { chatId: string; path: string | undefined };
  LookProposal: { look: Look };
  Files: { chatId: string; path: string | undefined };
  /** `path`: the shell this page is for; without one, the one looked at last. */
  Terminal: { chatId: string; path: string | undefined };
  /** One that belongs to no project, with nothing around it. */
  OneShell: { id: string };
  AgentLacks: { agent: Agent | null; beside: string };
  ChatTerminal: { chatId: string };
  TerminalFoot: { chatId: string; agent: string };
  Browser: { chatId: string; path: string | undefined };
  Simulator: { chatId: string; path: string | undefined };
  Flow: { chatId: string; path?: string };
  ChatStats: { chatId: string; path: string | undefined };
  OutsideChat: { adapter: string; id: string };
  SurfaceView: { surfaceId: string; in: 'talk' | 'panel' | 'full' | 'goal'; onFold?: () => void };
}
type Name = keyof Pieces;
type Module = Partial<Record<Name, ComponentType<never>>>;

const atOnce = { Box, NewBox, ChatList, Finder, Usage };
const talk = () => late(() => import('./talk-pieces.ts'), 1);
const press = () => late(() => import('./press-pieces.ts'), 1);
const track = () => late(() => import('../layouts/track.tsx'), 1);
/** Each comes when it is first wanted. */
const later: Record<Exclude<Name, keyof typeof atOnce>, () => Promise<Module>> = {
  Transcript: talk, Asks: talk, Queued: talk, QuotesHere: talk, AsReply: talk, ChatGoals: talk, GoalMention: talk, GoalBody: talk, GoalMenu: talk, LandBar: talk, AllGoals: talk,
  ChatMenu: press, ChatMenuOf: press, HelperRunsOn: press, Hits: press, UsagePanel: press, BeginIn: press, ProjectMenu: press, MarkedBar: press, TrustCard: press, Knocks: press, UpdateCard: press,
  Track: track, GoalOnTrack: track,
  Settings: () => late(() => import('../settings/settings.tsx')),
  ChatWorkflow: () => late(() => import('../settings/chat-workflow.tsx')),
  FirstStart: () => late(() => import('../start/first-start.tsx')),
  Bench: () => late(() => import('../start/homes/workbench/workbench.tsx')),
  Compare: () => late(() => import('../compare/page.tsx')),
  Schedules: () => late(() => import('../schedules/schedules.tsx')),
  Changes: () => late(() => import('../changes/page.tsx')),
  LookProposal: () => late(() => import('../settings/look-proposal.tsx')),
  Files: () => late(() => import('../files/page.tsx')),
  Terminal: () => late(() => import('../shells/page.tsx')),
  OneShell: () => late(() => import('../shells/page.tsx')),
  AgentLacks: () => late(() => import('../chat/agent-lacks.tsx')),
  ChatTerminal: () => late(() => import('../shells/chat-terminal.tsx')),
  TerminalFoot: () => late(() => import('../shells/chat-terminal.tsx')),
  Browser: () => late(() => import('../browser/page.tsx')),
  Simulator: () => late(() => import('../simulator/page.tsx')),
  Flow: () => late(() => import('../flow/flow.tsx')),
  ChatStats: () => late(() => import('../stats/board/chat-stats.tsx')),
  OutsideChat: () => late(() => import('../outside/chat.tsx')),
  SubAgent: () => late(() => import('../crew/sub-agent.tsx')),
  AgentPage: () => late(() => import('../crew/agent-page.tsx')),
  SurfaceView: () => late(() => import('../surfaces/surface.tsx')),
};

/** Those that are there. What has come once is drawn at once, without waiting for a promise again. */
const known = new Map<Name, ComponentType<never>>(Object.entries(atOnce) as [Name, ComponentType<never>][]);
function take(its: object): void {
  for (const [name, piece] of Object.entries(its)) if (name in later) known.set(name as Name, piece);
}
function find(name: Name): ComponentType<never> {
  return known.get(name) ?? lazy(async () => {
    take(await later[name as keyof typeof later]());
    return { default: known.get(name) as ComponentType<object> };
  });
}

/** Most of the time there is nothing of them to see, so nobody misses them. */
const seldomThere: ReadonlySet<Name> = new Set(['AgentLacks', 'Asks', 'ChatWorkflow', 'Queued', 'QuotesHere', 'AsReply', 'GoalMention', 'GoalMenu', 'LandBar', 'Usage', 'ProjectMenu', 'MarkedBar', 'TrustCard', 'Track', 'Knocks', 'UpdateCard']);

/** Before anybody presses a button or opens a chat, so that what comes of it then stands there at once. */
export async function fetchAhead(): Promise<void> {
  await press().catch(() => {});
  await fetchTalk();
  // They take the place of the whole view, on their way they would leave the window empty; and a subagent is looked at in passing.
  for (const name of ['Settings', 'ChatWorkflow', 'SubAgent', 'AgentPage'] as const) await later[name]().then((its) => known.set(name, its[name]!), () => {});
}
/** At once, where the address asks for a chat. */
export async function fetchTalk(): Promise<void> {
  // Whoever opens a chat asks for it again, and hears of it then.
  take(await talk().catch(() => ({})));
}
/** Before anything is drawn for whoever wears that layout: the head of a chat stands on its line, and would jump there. `patience`: without a connection it may never come. */
export async function fetchTrack(patience = 3000): Promise<void> {
  take(await Promise.race([track(), new Promise<object>((resolve) => setTimeout(resolve, patience, {}))]).catch(() => ({})));
}

/** The piece that draws each page of the panel. */
export const pieceOf = { changes: 'Changes', files: 'Files', terminal: 'Terminal', browser: 'Browser', simulator: 'Simulator', flow: 'Flow', stats: 'ChatStats', agent: 'AgentPage' } as const satisfies Record<PanelView, Name>;

/** The button of a piece that is still on its way. A press on it is no lost one: the piece opens when it is there. */
function Early({ button }: { button: ReactNode }) {
  const place = useRef<HTMLSpanElement>(null);
  const wasPressed = useRef(false);
  useEffect(() => {
    const parent = place.current!.parentElement!;
    const at = [...parent.children].indexOf(place.current!);
    return () => {
      if (wasPressed.current) setTimeout(() => { if (parent.isConnected) parent.children[at]?.querySelector('button')?.click(); });
    };
  }, []);
  return <span className="over-of" ref={place} onClick={() => { wasPressed.current = true; }}>{button}</span>;
}

export function Piece<K extends Name>({ is, ...props }: { is: K } & Pieces[K]) {
  // One that is on its way stays the one that is drawn here, also when others find it there already: another one would begin anew.
  const found = useMemo(() => find(is), [is]);
  const button = 'button' in props ? props.button as ReactNode : null;
  const waits = button ? <Early button={button} /> : seldomThere.has(is) ? null : <p className="hollow on-its-way" role="status">{t('goal.loading')}</p>;
  return <Held button={button} of={JSON.stringify([is, props], (_, value) => (isValidElement(value) ? undefined : value))}><Suspense fallback={waits}>{createElement(found as ComponentType<object>, props)}</Suspense></Held>;
}
