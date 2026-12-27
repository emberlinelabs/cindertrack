import { lazy, Suspense, useState } from 'react';
import { machineOf } from '../../protocol/machines.ts';
import type { ChatLine } from '../../protocol/wire.ts';
import { late } from '../frame/late.ts';
import { Items, move as stepIn } from '../parts/menu.tsx';
import { t } from '../words/words.ts';
import { Beside } from './beside.tsx';
import { move } from './own.ts';
import { useProjectItems } from './project-picker.tsx';

const MoveFolder = lazy(() => late(() => import('../start/move-folder.tsx')));

/** The other projects of the same computer or any of its folders, and before them what a move means. */
export default function MovePage({ chat, onClose }: { chat: ChatLine; onClose: () => void }) {
  const [isPicking, setPicking] = useState(false);
  const { items, find } = useProjectItems({ only: ({ id, missing }) => !missing && id !== chat.projectId && machineOf(id) === machineOf(chat.id), onPick: (id) => void move(chat.id, id) });
  if (isPicking) return <Beside name={t('move.head')} onClose={onClose}><p className="none">{t('move.tells')}</p><Suspense><MoveFolder chat={chat} onClose={onClose} /></Suspense></Beside>;
  const hasNone = items.every((item) => item === 'line');
  return (
    <Beside name={t('move.head')} onClose={onClose} onKeyDown={(event) => stepIn(event, Boolean(find))}>
      <h3>{t('move.head')}</h3>
      <p className="none">{t('move.tells')}</p>
      {hasNone && <p className="none">{t('move.none')}</p>}
      <Items items={items} find={find} close={onClose} />
      <hr />
      <button type="button" role="menuitem" data-first={hasNone ? '' : undefined} onClick={() => setPicking(true)}><bdi>{t('frame.otherFolder')}</bdi></button>
    </Beside>
  );
}
