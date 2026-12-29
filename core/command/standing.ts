import type { Ask } from '../../protocol/events.ts';
import type { Way } from '../../protocol/goals.ts';
import type { Release } from '../../protocol/more-settings.ts';
import type { GoalNow } from '../goals/book.ts';
import { carriesOn } from '../goals/levels.ts';
import type { Store } from '../store/open.ts';
import { plain } from '../plain.ts';
import { version } from '../version.ts';

/** As many as there are keys with a number. */
const mostLast = 9;

/** `GET /api/state`: what a person wants to know of a core without opening it. For the command line, and for programs over SSH: fields are only added. */
export interface Standing {
  name: 'cindertrack';
  version: string;
  address: string;
  home: string;
  pid: number;
  /** Whether the desktop app has started it, with its own programs. */
  inApp: boolean;
  /** Of the person, null until they chose one. */
  language: string | null;
  /** Chats in which an agent or something it began is at work. */
  working: { chatId: string; title: string; project: string }[];
  /** The chats something happened in last, that one first. */
  last: { chatId: string; title: string; project: string }[];
  /** A version that is out and not here. */
  newer: Release | null;
  /** Others on this computer who have something at work, and how much; never what. */
  people: { name: string; working: number }[];
  /** `asks`: nothing goes on without the person. `ready`: a goal to look at. The longest waiting first. */
  waiting: { what: 'asks' | 'ready'; chatId: string; goalId: string | null; title: string; project: string; text: string | null; since: number }[];
}

/** `GET /api/wishes/:id`: how a goal stands for somebody who waits for it. */
export interface GoalStanding {
  state: 'working' | 'ready' | 'asks' | 'failed';
  text: string | null;
  options: string[];
}

export function standingOf(store: Store, place: Pick<Standing, 'address' | 'home'>): Omit<Standing, 'people' | 'newer'> {
  const projects = new Map(store.projects.list().map(({ id, name }) => [id, name]));
  const chats = new Map(store.shown.only(store.chats.lines()).filter((chat) => chat.archivedAt === null).map((chat) => [chat.id, chat]));
  const of = ({ title, projectId }: { title: string; projectId: string }) => ({ title, project: projects.get(projectId) ?? '' });
  const asks: Standing['waiting'] = store.asks.listOpen().flatMap(({ chatId, ask, askedAt }) => {
    const chat = chats.get(chatId);
    return chat ? [{ what: 'asks' as const, chatId, goalId: null, ...of(chat), text: wordsOf(ask), since: askedAt }] : [];
  });
  const goals: Standing['waiting'] = store.shown.only(store.goals.list()).flatMap((goal) => {
    if (goal.state !== 'needs-you' && goal.state !== 'ready') return [];
    const what = goal.state === 'ready' ? 'ready' : 'asks';
    return [{ what, chatId: goal.leadChatId, goalId: goal.id, ...of(goal), text: goal.question && plain(goal.question.text, 200), since: goal.changedAt }];
  });
  return {
    name: 'cindertrack', version, ...place, pid: process.pid, inApp: Boolean(process.env.CINDERTRACK_IN_APP),
    language: (store.settings.get('all', 'push-manner') as { language?: string } | null)?.language ?? null,
    working: [...chats.values()].filter(({ state, background }) => state === 'working' || background.length > 0).map((chat) => ({ chatId: chat.id, ...of(chat) })),
    last: [...chats.values()].filter(({ parentChatId }) => parentChatId === null).sort((a, b) => b.changedAt - a.changedAt).slice(0, mostLast).map((chat) => ({ chatId: chat.id, ...of(chat) })),
    waiting: [...asks, ...goals].sort((a, b) => a.since - b.since),
  };
}

export function goalStandingOf(store: Store, goalId: string): GoalStanding | null {
  const goal = store.goals.get(goalId);
  if (!goal) return null;
  const stands = (state: GoalStanding['state'], text: string | null = null, options: string[] = []): GoalStanding => ({ state, text, options });
  const { question } = goal as GoalNow;
  // The app asks the person how to go on; to whoever waits it is over.
  const isLeft = question?.about?.kind === 'left';
  if (question && !isLeft) return stands('asks', question.text, question.options);
  if (goal.state === 'dropped') return stands('failed', 'The goal was dropped.');
  if (goal.state !== 'working' && !isLeft) return stands('ready');
  const chatId = goal.leadChatId;
  const chat = store.chats.get(chatId)!;
  if (chat.state === 'asking') return stands('asks', wordsOf(store.asks.listOpen().find((one) => one.chatId === chatId)?.ask));
  if (chat.state === 'working' || chat.background.length > 0 || chat.goesOnAt !== null || store.outbox.awaitsTurn(chatId)) return stands('working');
  const [line] = store.chats.lines([chatId]);
  if (line!.queue.length > 0 && !chat.queueHeld) return stands('working');
  const last = store.olderRows(chatId, Number.MAX_SAFE_INTEGER, 60).items.findLast((item) => item.kind === 'turn');
  if (last?.kind !== 'turn') return stands('working');
  // In a moment it is reminded.
  const [way, reminded] = ['way', 'reminded'].map((name, at) => store.settings.get(at ? goalId : chatId, name)) as [Pick<Way, 'delegation'> | null, { round: number } | null];
  if (!isLeft && last.body.how === 'done' && way && carriesOn(way) && reminded?.round !== goal.round) return stands('working');
  if (last.body.how === 'done') return stands('failed', 'The agent ended its turn without saying that the goal is ready.');
  return stands('failed', last.body.error?.text ?? (last.body.how === 'stopped' ? 'The agent was stopped.' : 'The turn of the agent failed.'));
}

/** Never the command itself, as in a ring: it can hold a password. */
function wordsOf(ask: Ask | undefined): string {
  if (ask?.kind === 'question') return plain(ask.questions.map(({ text }) => text).join(' '), 200);
  if (ask?.kind === 'plan') return 'Has a plan for you to agree to';
  if (ask?.kind === 'form') return plain(ask.text, 200);
  return 'Wants your permission';
}
