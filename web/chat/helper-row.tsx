import { Bot, ChevronRight } from 'lucide-react';
import { memo, type ReactNode } from 'react';
import type { ItemOf } from '../../protocol/items.ts';
import { movedOn, workedIn } from '../../protocol/worked.ts';
import { ownBeside } from '../crew/where.ts';
import { useClock } from '../list/clock.ts';
import { stopInBackground } from '../list/own.ts';
import type { Saying } from '../list/saying.ts';
import { addressOf } from '../frame/place.ts';
import { useChat, useLists } from '../live/use-store.ts';
import { Button } from '../parts/button.tsx';
import { Logo } from '../parts/logo.tsx';
import { Mark, type MarkState } from '../parts/mark.tsx';
import { Tip } from '../parts/tip.tsx';
import { around, duration, lowerFirst, t, took } from '../words/words.ts';
import { ActLine } from './act-row.tsx';
import { howCut, lineOf } from './act-words.ts';
import { useChatPlace } from './chat-place.tsx';
import { Clock } from './clock.tsx';
import type { Entry } from './entries.ts';
import { plain } from './printed.ts';
import { helperOf } from './turns.ts';
import './helper-row.css';

type ActRow = ItemOf<'act'>;
/** So long without a sign is worth a word. */
export const quietAfter = 2 * 60_000;

/** An agent that works for this one, without a chat: it leads to its page beside the talk, and opens to its course here. What it is at stands in the tray at the end of the talk (`Background`), and what came of it here. */
export const Helper = memo(function Helper({ entry, onOpen }: { entry: Extract<Entry, { kind: 'helper' }>; onOpen(): void }) {
  const { chatId, adapter, isPart } = useChatPlace();
  const chat = useChat(chatId);
  const { part: { item }, isOpen, turn } = entry;
  const { act: made, state, output, endedAt } = item.body as ActRow['body'] & { act: Extract<ActRow['body']['act'], { kind: 'helper' }> };
  const mine = turn.items.filter((one) => one.parent === item.itemId);
  const acts = mine.filter((one): one is ActRow => one.kind === 'act');
  const background = chat?.background.find(({ itemId }) => itemId === item.itemId);
  // An answer to the launch alone is no end: the agent works on behind it.
  const isLive = state === 'running' || background !== undefined;
  const now = acts.findLast(({ body }) => body.state === 'running');
  const result = !isLive && (firstLine(output?.text) || firstLine(mine.findLast((one) => one.kind === 'words')?.body.text));
  const lasted = endedAt === null ? 0 : workedIn(item.at, endedAt, turn.pauses);
  const waits = mine.some(({ itemId }) => turn.waits.has(itemId));
  const isWrong = !isLive && (state === 'failed' || state === 'lost');
  // The page of a helper has no tray, and an older core does not tell of each one.
  const isInTray = background !== undefined && !isPart;
  return (
    <HelperLook
      look="line" inGroup={entry.inGroup} href={chatId ? addressOf(ownBeside(chatId, item.itemId)) : undefined}
      logo={adapter} title={made.title} gist={made.model ?? made.agent} isWrong={isWrong} isOpen={isOpen} onOpen={onOpen} mark={isLive ? (waits ? 'asks' : 'working') : isWrong ? 'failed' : 'done'}
      now={!isInTray && (
        <>
          {waits ? <span className="waits">{t('act.isWaiting')}</span> : isLive && (now ? <Now row={now} /> : <span>{t('crew.works')}</span>)}
          {isLive && !now && !turn.waits.size && <Quiet since={mine.at(-1)?.at ?? item.at} />}
          {isWrong && <span className="why">{state === 'failed' ? t('act.failed') : howCut(turn.row)}</span>}
          {!isLive && (result ? <At before={result} /> : !isWrong && <span>{t('crew.how.done')}</span>)}
        </>
      )}
      end={!isInTray && (
        <>
          {!isLive && acts.length > 0 && <span>{t('act.tools', { count: acts.length })}</span>}
          {isLive ? !waits && <Clock since={movedOn(item.at, turn.pauses)} /> : lasted >= 1000 && <time>{took(lasted)}</time>}
        </>
      )}
      acts={!isInTray && background?.canStop && <Button kind="bare" label={t('chat.stop')} hint={t('act.helperStops')} onPress={() => stopInBackground(chatId, background.id)} />}
      wish={made.wish}
    />
  );
});

/** Many helpers called one after the other: how many, and how many of them came to nothing. */
export const Helpers = memo(function Helpers({ entry: { part: { inside }, isOpen }, onOpen }: { entry: Extract<Entry, { kind: 'helpers' }>; onOpen(): void }) {
  const { chats } = useLists();
  const isWrong = (how: string | null | undefined) => how === 'failed' || how === 'lost';
  const wrong = inside.filter((part) => (part.kind === 'helper' ? isWrong(part.item.body.state) : part.kind === 'row' && isWrong(chats.find(({ id }) => id === helperOf(part.item))?.helper?.how)));
  return (
    <div className="act-row">
      <ActLine icon={<Bot aria-hidden />} tone="quiet" isOpen={isOpen} onOpen={onOpen} end={wrong.length > 0 && <span className="why">{t('crew.wrong', { count: wrong.length })}</span>}>
        {t('list.helpers', { count: inside.length })}
      </ActLine>
    </div>
  );
});

function Now({ row }: { row: ActRow }) {
  const { before, what, after, isCode } = lineOf(row);
  return <At before={lowerFirst(before)} {...(isCode ? { code: what } : { words: what })} after={after} />;
}

/** What it is at, or what came of it: one line, cut where it ends. */
export const At = ({ before, code, words, after }: Saying) => <span className="at"><bdi>{before}{code !== undefined && <code>{code}</code>}{words}{after}</bdi></span>;

/** How long nothing was heard of one that works, once that is worth a word. */
export function Quiet({ since }: { since: number }) {
  // In whole minutes, as it is said.
  const quiet = useClock((time) => Math.floor((time - since) / 60_000) * 60_000);
  return quiet >= quietAfter && <span>{t('act.quiet', { time: duration(quiet) })}</span>;
}

interface HelperLookProps {
  /** One line, without what it runs on, which stands in what opens: `line` in the talk, `many` in a tray of many, where a phone has two all the same. Left out: two lines. */
  look?: 'line' | 'many';
  /** It stands in the open line of many helpers. */
  inGroup?: boolean | undefined;
  /** Where the line leads; without it a press opens. */
  href?: string | undefined;
  mark: MarkState;
  logo: string;
  title: string;
  /** What it runs on. */
  gist?: string | false | undefined;
  isWrong?: boolean;
  isOpen: boolean;
  /** Left out: there is nothing to open. */
  onOpen?: (() => void) | undefined;
  /** What it is at or what came of it. False: only that it was called. */
  now: ReactNode;
  end?: ReactNode;
  acts?: ReactNode;
  wish?: string | undefined;
  /** What stands in it when it is open. */
  children?: ReactNode;
}

/** A helper, whether the agent has it of its own or it has a chat, in the talk and in the tray. */
export function HelperLook({ look, inGroup, href, mark, logo, title, gist, isWrong, isOpen, onOpen, now, end, acts, wish, children }: HelperLookProps) {
  const [before, after] = now ? [] : around('act.did.helper', 'what');
  const leads = (className: string, line: ReactNode) => (href ? <a className={className} href={href}>{line}</a> : <button type="button" className={className} aria-expanded={isOpen} onClick={onOpen}>{line}</button>);
  const name = <span className="name">{before}<bdi>{title}</bdi>{after}{!look && gist && <span className="gist">{gist}</span>}</span>;
  const state = now && <span className="now"><Mark state={mark} />{now}</span>;
  const details = href && onOpen && <Tip text={t('crew.details', { name: title })}><button type="button" className="unfold" aria-expanded={isOpen} aria-label={t('crew.details', { name: title })} onClick={onOpen}><ChevronRight aria-hidden /></button></Tip>;
  return (
    <div className={look === 'line' ? 'act-row helper-row' : 'helper-row'} data-look={look}>
      {look === 'line' ? (
        // A line of work like any other (`ActLine`), so that each style draws it as those; only that it leads somewhere and opens too.
        <div className="act-line" data-tone={isWrong ? 'failed' : inGroup ? undefined : 'quiet'}>
          <Logo of={logo} />
          {leads('said-of', <>{name}{state}</>)}
          <span className="end">{end}{acts}</span>
          {details}
        </div>
      ) : (
        <div className="line">
          {leads('who', <>{name}<Logo of={logo} />{state}<span className="end">{end}</span></>)}
          {acts}
          {details}
        </div>
      )}
      {isOpen && gist && <p className="runs-on">{gist}</p>}
      {isOpen && wish && <p className="wish"><span>{t('act.wish')}</span> <bdi>{wish}</bdi></p>}
      {isOpen && children}
    </div>
  );
}

export const firstLine = (text: string | undefined) => text && plain(text).split('\n').map((line) => line.replaceAll(/[*_#`]/g, '').trim()).find(Boolean);
