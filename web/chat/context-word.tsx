import { FoldVertical, Sunrise } from 'lucide-react';
import type { ReactNode } from 'react';

import type { ChatLine } from '../../protocol/wire.ts';
import { Own, useOwn } from '../frame/own.tsx';
import { act } from '../live/act.ts';
import { Over } from '../parts/over.tsx';
import { number, share, t } from '../words/words.ts';
import type { ContextCardProps } from './context-card.tsx';
import './context-word.css';

/** From 0 to 1; null when the agent does not tell. */
export const fullnessOf = ({ context }: Pick<ChatLine, 'context'>): number | null => (context && context.size > 0 ? Math.min(1, context.used / context.size) : null);
/** In whole percent, never more than it is. */
export function saidFull(chat: Pick<ChatLine, 'context'>): string | null {
  const full = fullnessOf(chat);
  return full === null ? null : share(Math.floor(full * 100) / 100);
}
export const foldChat = (chatId: string): Promise<unknown> => act({ type: 'fold', chatId });
export const isAtWork = ({ state }: ChatLine): boolean => state === 'working' || state === 'asking';

const nearlyFull = 0.85;

/** How full the memory of the agent is, as a small ring with its number. A press asks whether to fold it, or tells why that cannot be now. */
export function ContextWord({ chat, canFold, onFold, onTrouble }: { chat: ChatLine; canFold: boolean; onFold(): void; onTrouble(text: string): void }): ReactNode {
  const full = fullnessOf(chat);
  const hasCard = useOwn('ContextCard');
  if (full === null) return null;
  const said = saidFull(chat)!;
  const facts = factsOf(chat);
  const mayFold = canFold && !isAtWork(chat);
  const button = (
    <button type="button" className="context-word" data-nearly={full >= nearlyFull || undefined} aria-label={t('box.full', { share: said })} title={facts} {...(mayFold && !hasCard && { 'aria-haspopup': 'dialog', onClick: onFold })}>
      <svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6.5" /><circle cx="8" cy="8" r="6.5" pathLength="100" strokeDasharray={`${Math.floor(full * 100)} 100`} transform="rotate(-90 8 8)" /></svg>
      {said}
    </button>
  );
  if (mayFold && !hasCard) return button;
  return (
    <Over key={String(hasCard)} kind="dialog" name={facts} focus="by-key" button={button} fills={hasCard || undefined}>
      {(close) => <AboutContext chat={chat} canFold={canFold} onFold={onFold} onTrouble={onTrouble} onClose={close} />}
    </Over>
  );
}
const factsOf = ({ context }: ChatLine) => t('box.context', { used: number(context!.used), size: number(context!.size) });

/** What is behind it, also behind the plus of the box. `onFold` asks first. */
export const AboutContext = (props: ContextCardProps) => <Own is="ContextCard" {...props} instead={<ContextFacts {...props} />} />;

/** How much stands in it, and what helps. */
function ContextFacts({ chat, canFold, onFold, onTrouble, onClose }: ContextCardProps): ReactNode {
  // It may be cleared while one looks at it.
  if (!chat.context) return null;
  const say = (error: Error) => onTrouble(t('box.notDone', { reason: error.message }));
  const isBusy = isAtWork(chat);
  return (
    <>
      <p>{factsOf(chat)}</p>
      {canFold && (isBusy ? <p>{t('box.foldLater')}</p> : (
        <button type="button" role="menuitem" data-first="" onClick={() => { onClose(); onFold(); }}>
          <span className="lead"><FoldVertical /></span><bdi>{t('box.fold')}</bdi>
        </button>
      ))}
      {!isBusy && !chat.helper && (
        <button type="button" role="menuitem" data-first={canFold ? undefined : ''} onClick={() => { onClose(); act({ type: 'fresh', chatId: chat.id }).catch(say); }}>
          <span className="lead"><Sunrise /></span><bdi>{t('afresh.menu')}</bdi>
        </button>
      )}
    </>
  );
}
