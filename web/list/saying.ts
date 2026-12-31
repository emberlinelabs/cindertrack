import type { Act, Ask, Doing } from '../../protocol/events.ts';
import type { ChatLine } from '../../protocol/wire.ts';
import { visible } from '../../protocol/visible.ts';
import { ownDoing } from '../chat/own-tools.ts';
import { around, facts as beside, lowerFirst, t, withMore, type WordKey } from '../words/words.ts';
import type { Crew, Family } from './order.ts';
import { asksParent, isUnderWay, stateOf } from '../crew/state.ts';
import { clockOf } from './times.ts';

/** What matters now of a chat, in a few words; `code` stands between `before` and `after` in the face of code, `words` in their own direction. */
export interface Saying {
  before: string;
  code?: string;
  /** What somebody said. */
  words?: string;
  after?: string;
  /** The person is asked something. */
  asks?: true;
}
const plain = (before: string): Saying => ({ before });
const asking = (saying: Saying): Saying => ({ ...saying, asks: true });
/** A line of the list is one line, whatever somebody wrote. */
const inOneLine = (text: string) => text.replace(/[\s\x85]+/g, ' ').trim();

function withCode(key: WordKey, what: string): Saying {
  const [before, after] = around(key, 'what');
  return { before, code: inOneLine(visible(what)), after };
}

function withWords(say: (what: string) => string, words: string): Saying {
  const [before = '', after = ''] = say('\n').split('\n');
  return { before, words: inOneLine(words), ...(after && { after }) };
}

const inWords = new Set<Act['kind']>(['helper', 'plan']);
const nameOf = (path: string) => path.split(/[\\/]/).filter(Boolean).at(-1) ?? path;
type Group = 'wants' | 'doing' | 'wantsOne';
const keyOf = (group: Group, kind: Act['kind']): WordKey => `list.${group}.${kind === 'other' ? 'unknown' : kind}`;

function act(group: Group, kind: Act['kind'], text: string): Saying {
  const own = ownDoing({ kind, text });
  if (own) return plain(group === 'doing' ? own : withMore(t('list.wantsOne.unknown'), own));
  if (inWords.has(kind)) return plain(t(keyOf(group, kind), { what: text }).trim());
  return withCode(keyOf(group, kind), kind === 'read' || kind === 'change' ? beside(...text.split(', ').map(nameOf)) : text);
}

export const nowAt = ({ kind, text }: Doing): Saying => (kind === 'fold' ? plain(lowerFirst(t('chat.folding'))) : act('doing', kind, text));

/** The act of a permission, as the list of what an agent does tells it. */
function wanted(ask: Extract<Ask, { kind: 'permission' }>): { kind: Act['kind']; text: string } {
  const { act: wish } = ask;
  switch (wish.kind) {
    case 'run': return { kind: 'run', text: wish.command };
    case 'read': return { kind: 'read', text: wish.path };
    case 'change': return { kind: 'change', text: wish.files.map(({ path }) => path).join(', ') };
    case 'search': return { kind: 'search', text: wish.query };
    case 'fetch': return { kind: 'fetch', text: wish.address };
    case 'helper': return { kind: 'helper', text: wish.title };
    case 'plan': return { kind: 'plan', text: '' };
    case 'other': return { kind: 'other', text: wish.name };
  }
}

/** `ask` is undefined until it is known what the chat waits for. */
export function askSaying(ask: Ask | undefined, isShort = false): Saying {
  if (ask?.kind === 'permission') {
    const { kind, text } = wanted(ask);
    return asking(isShort ? plain(t(keyOf('wantsOne', kind))) : act('wants', kind, text));
  }
  // On a phone it stands whole under the line.
  if (ask?.kind === 'question') return asking(isShort ? plain(t('crew.asksYou')) : withWords((what) => t('list.asks', { what }), ask.questions[0]?.text ?? ''));
  if (ask?.kind === 'form') return asking(withWords((what) => t('list.asks', { what }), ask.text));
  return asking(plain(t(ask ? 'list.hasPlan' : 'list.waits')));
}

export type Facts = Pick<Family, 'heat' | 'goals' | 'helpersAsking' | 'helpersWorking'> & { /** Its helpers, as long as their own lines do not stand under it. */ crew?: Crew | undefined };

/** What goes on although its turn is over. */
function inBackground({ background }: ChatLine): Saying {
  if (background.some(({ kind }) => kind === 'helper')) return plain(t('list.waitsForHelpers'));
  return background.length === 1 ? withCode('list.backgroundOne', background[0]!.title) : plain(t('list.background', { count: background.length }));
}

/** A helper speaks for itself: what it asks, what it does, or how it stands. */
export function helperSaying(chat: ChatLine, ask: Ask | undefined): Saying | null {
  if (asksParent(chat)) return plain(stateOf(chat));
  if (chat.state === 'asking') return askSaying(ask);
  if (chat.state === 'working') return chat.doing ? nowAt(chat.doing) : plain(t(chat.writing ? 'list.answers' : 'list.thinks'));
  if (chat.isBeginning && !isUnderWay(chat)) return plain(t('crew.begins'));
  if (chat.background.length > 0 && chat.helper?.state !== 'waiting') return inBackground(chat);
  if (isUnderWay(chat)) return plain(chat.helper!.state === 'waiting' ? stateOf(chat) : t('crew.begins'));
  // That one is done is said by its mark.
  return chat.helper?.how === 'done' && chat.state === 'resting' ? null : plain(stateOf(chat));
}

/** The one thing that presses most: who waits, then what is done, then what is new. Null: nothing but the project. */
export function sayingOf(chat: ChatLine, facts: Facts, ask: Ask | undefined, heldUntil?: number | null): Saying | null {
  const { goals } = facts;
  const review = goals.ready === 0 ? '' : beside(t('goal.toReview', { count: goals.ready }), goals.decided ? t('goal.decidedAlone', { count: goals.decided }) : '');
  if (chat.state === 'asking') return askSaying(ask);
  if (heldUntil !== undefined && chat.state !== 'working') return plain(heldUntil === null ? t('list.plan.full') : t('list.plan.fullUntil', { time: clockOf(heldUntil, Date.now()) }));
  if (goals.asking > 0) {
    if (goals.question) return asking(withWords((what) => (goals.asking === 1 ? t('list.asks', { what }) : withMore(t('list.goalsAsk', { count: goals.asking }), what)), goals.question));
    return asking(plain(beside(t('list.goalsAsk', { count: goals.asking }), chat.state === 'working' ? t('list.runs') : review)));
  }
  const { crew } = facts;
  if (crew && crew.asking > 0) return asking(plain(t('list.goalsAsk', { count: crew.asking })));
  // Before what still runs for it: this is why it stands among those that wait for the person.
  if (review && chat.state === 'resting' && !chat.doing) return plain(review);
  // Rather than what it does itself: they are why it is at work.
  if (crew?.only) return { before: '', words: inOneLine(crew.only) };
  if (crew && crew.working + crew.waiting > 0) return plain(beside(crew.working > 0 && t('crew.underWay', { count: crew.working }), crew.waiting > 0 && t(crew.working > 0 ? 'crew.waiting' : 'crew.allWait', { count: crew.waiting })));
  // Some agents fold their context between two turns.
  if (chat.state === 'working' || chat.doing?.kind === 'fold') {
    if (chat.doing) return nowAt(chat.doing);
    return plain(t(chat.writing ? 'list.answers' : 'list.thinks'));
  }
  if (chat.isBeginning) return plain(t('crew.begins'));
  // Who, stands on the lines under this one.
  if (facts.helpersAsking + facts.helpersWorking > 0) return plain(t('list.waitsForHelpers'));
  if (chat.background.length > 0) return inBackground(chat);
  if (chat.state === 'lost') return plain(t('list.lost'));
  if (crew && crew.wrong > 0) return plain(t('crew.wrong', { count: crew.wrong }));
  if (goals.left) return plain(t('goal.left'));
  if (crew && crew.unseen > 0) return plain(t('list.newInHelpers', { count: crew.unseen }));
  if (chat.note) return { before: '', words: chat.note };
  return facts.heat === 'unseen' ? plain(t('list.answered')) : null;
}
