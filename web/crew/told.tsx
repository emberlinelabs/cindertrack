import { BellRing } from 'lucide-react';
import type { ItemOf } from '../../protocol/items.ts';
import { ActLine } from '../chat/act-row.tsx';
import { addressOf } from '../frame/place.ts';
import { moment, t } from '../words/words.ts';
import type { toldAs } from './told-as.ts';
import './told.css';

/** What the app told the agent is one quiet line, which opens to the words the agent got. */
export function Told({ item, told: { line, around, theirs, by }, isOpen, onOpen }: { item: ItemOf<'words'>; told: NonNullable<ReturnType<typeof toldAs>>; isOpen: boolean; onOpen(): void }) {
  return (
    <div className="told">
      <ActLine icon={<BellRing aria-hidden />} isOpen={isOpen} onOpen={onOpen} end={<time>{moment(item.at)}</time>}>{around ? <>{around[0]}<code dir="ltr">{around[1]}</code>{around[2]}</> : <bdi>{line}</bdi>}</ActLine>
      {theirs && <blockquote className="wrote" dir="auto">{theirs}</blockquote>}
      {isOpen && <p dir="auto">{item.body.text}</p>}
      {isOpen && by && <a href={addressOf({ view: 'chat', chatId: by })}>{t('chat.openIts')}</a>}
    </div>
  );
}
