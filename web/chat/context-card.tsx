import type { ReactNode } from 'react';
import type { ContextPart } from '../../protocol/events.ts';
import { ChatStatsSchema } from '../../protocol/stats.ts';
import type { ChatLine } from '../../protocol/wire.ts';
import { toldAs } from '../crew/told-as.ts';
import { useKept } from '../frame/kept.ts';
import { addressOf } from '../frame/place.ts';
import { useNames } from '../goals/names.ts';
import { act } from '../live/act.ts';
import { useAsked } from '../live/use-asked.ts';
import { Badge } from '../parts/badge.tsx';
import { Button } from '../parts/button.tsx';
import { Choice } from '../parts/choice.tsx';
import { Logo } from '../parts/logo.tsx';
import { Notice } from '../parts/notice.tsx';
import { facts, short, t } from '../words/words.ts';
import { byTurn, madeOf, squares, squaresOf, type Slice } from './context-parts.ts';
import { fullnessOf, isAtWork, saidFull } from './context-word.tsx';
import './context-card.css';

export interface ContextCardProps { chat: ChatLine; canFold: boolean; onFold(): void; onTrouble(text: string): void; onClose(): void }

/** So many turns are told by name; the others are one line. */
const mostTurns = 5;
const nearlyFull = 0.85;

interface Line { key: string; /** Which colour it has. */ hue: string; name: ReactNode; href?: string | undefined; tokens: number; of?: ContextPart['of'] }

/** What fills the context of a chat: by what it is made of, where its agent says that, and by the turns that brought it. */
export function ContextCard({ chat, canFold, onFold, onTrouble, onClose }: ContextCardProps) {
  const { value, error, again } = useAsked(ChatStatsSchema, `/api/chats/${encodeURIComponent(chat.id)}/stats`, `${chat.context?.used} ${chat.state}`);
  const nameOfOne = useNames();
  const agent = nameOfOne({ adapter: chat.adapter, model: null });
  const [by, setBy] = useKept<'parts' | 'turns'>('context by', 'parts');
  // It may be cleared while one looks at it.
  if (!chat.context) return null;
  const { used, size } = chat.context;
  const made = value?.context ? madeOf({ ...value.context, used }) : null;
  const slices = value ? byTurn(value, used) : [];
  const shown = made && (by === 'parts' || slices.length === 0) ? 'parts' : 'turns';
  const lines = shown === 'parts' ? made!.map(lineOfPart) : linesOf(slices, chat.id);
  const foldsAt = value?.context?.foldsAt;
  const say = (error: Error) => onTrouble(t('box.notDone', { reason: error.message }));
  const isBusy = isAtWork(chat);
  return (
    <section className="context-card">
      <header>
        <h3 data-first="" tabIndex={-1}>{t('box.contextIs')}</h3>
        <span className="of"><Logo of={chat.adapter} />{nameOfOne({ adapter: chat.adapter, model: value?.model ?? chat.options.model })}</span>
      </header>
      <p className="full">
        <b>{short(used)}</b> <span>{t('context.of', { size: short(size) })}</span>
        <Badge>{fullnessOf(chat)! >= nearlyFull ? t('box.full', { share: saidFull(chat)! }) : saidFull(chat)!}</Badge>
      </p>
      {error && !value && <Notice level="trouble" answers={<Button label={t('state.tryAgain')} onPress={again} />}>{t('stats.failed', { why: error.message })}</Notice>}
      {lines.length > 0 && <Squares lines={lines} size={size} />}
      {made && slices.length > 0 && <Choice name={t('context.by')} value={shown} options={(['parts', 'turns'] as const).map((value) => ({ value, label: t(`context.${value}`) }))} onChange={setBy} />}
      {lines.length > 0 && (
        <ul>
          {lines.map(({ key, hue, name, href, tokens, of }) => (
            <li key={key} data-hue={hue}>
              <i aria-hidden="true" />{href ? <a href={href} onClick={onClose}>{name}</a> : <span>{name}</span>}<b>{short(tokens)}</b>
              {of && <ul>{of.map((one) => <li key={one.name} title={one.name}><span><bdi>{one.name.split('/').slice(-2).join('/')}</bdi></span><b>{short(one.tokens)}</b></li>)}</ul>}
            </li>
          ))}
        </ul>
      )}
      {value && <p className="note">{shown === 'parts' ? t('context.reckoned', { agent }) : lines.length === 0 ? t('context.notNoted') : !made ? t('context.notSaid', { agent }) : t('context.square', { tokens: short(size / squares) })}</p>}
      <footer>
        <p>{facts(t('context.left', { tokens: short(Math.max(0, size - used)) }), foldsAt !== undefined && foldsAt < size && t('context.foldsAt', { tokens: short(foldsAt) }))}</p>
        {isBusy ? canFold && <p>{t('box.foldLater')}</p> : (
          <span>
            {!chat.helper && <Button label={t('context.fresh')} hint={t('afresh.menu')} onPress={() => { onClose(); return act({ type: 'fresh', chatId: chat.id }).catch(say); }} />}
            {canFold && <Button label={t('context.fold')} onPress={() => { onClose(); onFold(); }} />}
          </span>
        )}
      </footer>
    </section>
  );
}

const lineOfPart = ({ kind, tokens, of }: ContextPart): Line => ({ key: kind, hue: kind, name: t(kind === 'other' ? 'context.kinds.unknown' : `context.kinds.${kind}`), tokens, of });

/** The turns that brought the most by name, in the order they came; all the others are one line. */
function linesOf(slices: Slice[], chatId: string): Line[] {
  const turns = slices.filter(({ is }) => is === 'turn').sort((a, b) => b.tokens - a.tokens);
  const named = new Set(turns.length > mostTurns + 1 ? turns.slice(0, mostTurns) : turns);
  const rest = turns.filter((one) => !named.has(one));
  const hues = ['a', 'b', 'c', 'd'];
  const byRank = new Map([...named].map((one, at) => [one, hues[at] ?? 'rest']));
  const lines = slices.flatMap((slice): Line[] => {
    const { is, turn, tokens } = slice;
    if (is === 'turn' && !named.has(slice)) return [];
    const href = turn ? addressOf({ view: 'chat', chatId, itemId: turn.id }) : undefined;
    if (is !== 'turn') return [{ key: is, hue: is, name: t(`context.${is}`), href: is === 'kept' ? undefined : href, tokens }];
    const told = turn!.byApp ? toldAs({ from: 'app', text: turn!.asked! })?.line : turn!.asked;
    return [{ key: turn!.id, hue: byRank.get(slice)!, name: <bdi>{told || t('flow.byApp')}</bdi>, href, tokens }];
  });
  return rest.length === 0 ? lines : [...lines, { key: 'rest', hue: 'rest', name: t('context.rest', { count: rest.length }), tokens: rest.reduce((sum, { tokens }) => sum + tokens, 0) }];
}

/** Each square as many tokens as the others, the empty ones too. What it shows stands under it in words. */
function Squares({ lines, size }: { lines: Line[]; size: number }) {
  const hues = squaresOf(lines.map(({ tokens }) => tokens), size).flatMap((count, at) => Array<string>(Math.max(0, count)).fill(lines[at]!.hue));
  return <div className="squares" aria-hidden="true">{Array.from({ length: squares }, (_, at) => <i key={at} data-hue={hues[at]} />)}</div>;
}
