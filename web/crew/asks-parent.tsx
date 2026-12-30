import type { ItemOf } from '../../protocol/items.ts';
import type { ChatLine } from '../../protocol/wire.ts';
import { Clock } from '../chat/clock.tsx';
import { WhatIsAsked } from '../chat/permission.tsx';
import { AskedText } from '../parts/asked-text.tsx';
import { Button } from '../parts/button.tsx';
import { Mark } from '../parts/mark.tsx';
import { t } from '../words/words.ts';

/** A question of a helper that its parent is to answer. The person sees it, and may be first. */
export function AsksParent({ row, chat, agent, onTake }: { row: ItemOf<'ask'>; chat: ChatLine; agent: string; onTake(): void }) {
  const { ask } = row.body;
  return (
    <section className="ask-card" data-kind="parent" aria-label={t('crew.asking', { name: chat.title })}>
      <header>
        <Mark state="working" />
        <h2>{t('crew.asking', { name: chat.title })}</h2>
        <Clock since={row.at} />
      </header>
      {ask.kind === 'question' && ask.questions.map(({ id, text }) => <AskedText key={id} text={text} />)}
      {ask.kind === 'permission' && <WhatIsAsked ask={ask} agent={agent} chatId={chat.id} />}
      <div className="answers"><Button label={t('crew.take')} onPress={onTake} /></div>
    </section>
  );
}
