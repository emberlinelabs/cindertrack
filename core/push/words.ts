import type { ChatLine } from '../../protocol/wire.ts';
import type { Item } from '../../protocol/items.ts';
import type { GoalLine } from '../../protocol/goals.ts';
import { plain } from '../plain.ts';
import { tagOf, wordsIn, type CoreKey } from '../words/words.ts';
import type { Matter } from './when.ts';

/** What the service worker is given. Fields are only ever added: the one on a phone may be older than the core. */
export interface Ring {
  version: 1;
  title: string;
  body: string;
  /** A ring takes the place of one with the same tag. */
  tag: string;
  /** What a tap opens; both null: the list. */
  chatId: string | null;
  goalId: string | null;
  /** The number on the icon: only this ring can set it while the app is closed. */
  badge: number;
  /** The question itself, as a row of its chat, where it is short and rings may say what they are about. It is not shown on a locked screen. */
  about?: Item;
}

/** `hidden`: no name and no word of what it is about leaves this computer, not even encrypted. */
export interface Manner {
  language: string;
  hidden: boolean;
}

const app = 'CinderTrack';
/** What an agent asks for has its own words; anything else is a question. */
const wants: Record<string, CoreKey> = {
  plan: 'ring.plan', run: 'ring.run', read: 'ring.read', change: 'ring.change', search: 'ring.search', fetch: 'ring.fetch', helper: 'ring.helper', other: 'ring.tool',
};
const compose = (title: string, body: string, rest: Omit<Ring, 'version' | 'title' | 'body'>): Ring => ({
  version: 1, title: plain(title, 80) || app, body: plain(body, 140), ...rest,
});

export function ringFor(it: Matter, about: { chat: ChatLine | null; goal: GoalLine | null; limitEnds: number | null; badge: number }, manner: Manner): Ring {
  const { tag, goalId } = it;
  const target = { tag, chatId: it.chatId, goalId, badge: about.badge };
  const say = wordsIn(manner.language);
  if (manner.hidden) return compose(app, say('ring.hidden'), target);
  return compose((goalId ? about.goal?.title : about.chat?.title) ?? app, body(), target);

  function body(): string {
    if (it.kind === 'limit' && about.limitEnds) return say('ring.limitUntil', { time: timeOf(about.limitEnds, tagOf(manner.language)) });
    if (it.kind !== 'asks') return say(`ring.${it.kind}`);
    const until = about.goal?.question?.goesOnAt;
    if (goalId && until) return say('ring.goalUntil', { time: timeOf(until, tagOf(manner.language)) });
    if (goalId) return say('ring.goal');
    return say(wants[it.about ?? ''] ?? 'ring.question', { tool: it.tool ?? '' });
  }
}

export function ringForMany(chats: number, badge: number, { language, hidden }: Manner): Ring {
  const say = wordsIn(language);
  return compose(app, hidden ? say('ring.hidden') : say('ring.many', { count: chats }), { tag: 'many', chatId: null, goalId: null, badge });
}

export const firstRing = (badge: number, language: string): Ring => compose(app, wordsIn(language)('ring.on'), { tag: 'on', chatId: null, goalId: null, badge });

/** Words of another part of the core. */
export const ringWith = (title: string, body: string, target: Pick<Ring, 'tag' | 'chatId' | 'badge'>, { language, hidden }: Manner): Ring =>
  hidden ? compose(app, wordsIn(language)('ring.hidden'), { goalId: null, ...target }) : compose(title, body, { goalId: null, ...target });

/** In the time zone of this computer, with the day when it is another one. */
function timeOf(time: number, language: string): string {
  const isToday = new Date(time).toDateString() === new Date().toDateString();
  return new Date(time).toLocaleString(language, { hour: '2-digit', minute: '2-digit', ...(!isToday && { weekday: 'long' }) });
}

/** Chats that wait for the person or have something unread. */
export function badgeOf(chats: ChatLine[], now: number): number {
  return chats.filter((chat) => {
    const isAsleep = chat.sleepsUntil !== null && chat.sleepsUntil > now;
    const needsPerson = chat.parentChatId ? chat.helper?.asks === 'person' : chat.unread || chat.state === 'asking';
    return chat.archivedAt === null && !isAsleep && needsPerson && !isMuted(chat, chats);
  }).length;
}

/** With a chat its helpers are silent too. */
export const isMuted = (chat: ChatLine | null, chats: ChatLine[]): boolean => chat !== null && (chat.muted === true || chats.some(({ id, muted }) => id === chat.parentChatId && muted === true));
