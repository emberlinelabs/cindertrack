import { Archive, ChevronDown, CircleCheck, Search, TextAlignStart, WifiOff } from 'lucide-react';
import { useFinding } from '../frame/finding.ts';
import { keyOf, keyWords } from '../frame/keys.ts';
import { Piece } from '../frame/pieces.tsx';
import { go } from '../frame/place.ts';
import { useLineState, useLists, useOlder } from '../live/use-store.ts';
import { Mark } from '../parts/mark.tsx';
import { Menu } from '../parts/menu.tsx';
import { useReconnecting } from '../start/away.tsx';
import { t } from '../words/words.ts';
import { Archived, Chats, useOrder } from './list.tsx';
import { useMarked } from './marked.ts';
import { archivedOf } from './order.ts';
import { useRemembered } from './remembered.ts';
import { Tidied } from './tidied.tsx';
import '../layouts/list.css';

/** Finding, and how the list is laid out. */
function Seek() {
  const { chats } = useLists();
  const [by, setBy] = useOrder();
  const [, setFinding] = useFinding();
  const [, setAway] = useRemembered('list.away', false);
  const { state } = useOlder({ of: 'away', projectId: null }, false);
  return (
    <div className="list-seek">
      <button type="button" onClick={() => setFinding(true)}><Search /><span>{t('list.find')}</span><kbd aria-hidden="true" dir="ltr">{keyWords(keyOf('keys.does.find'))}</kbd></button>
      <div className="list-order">
        <Menu
          button={<button type="button" aria-description={t('list.orderBy')}><TextAlignStart /><span>{t(by === 'heat' ? 'list.byHeat' : 'list.byProject')}</span><ChevronDown /></button>}
          items={[
            { label: t('list.byHeat'), on: by === 'heat', onPress: () => setBy('heat') },
            { label: t('list.byProject'), on: by === 'project', onPress: () => setBy('project') },
            'line',
            { label: t('frame.allGoals'), icon: CircleCheck, onPress: () => go({ view: 'all' }) },
            { label: t('list.archive'), ...(state === 'all' && { fact: String(archivedOf(chats).length) }), icon: Archive, onPress: () => setAway(true) },
          ]}
        />
      </div>
    </div>
  );
}

/** Every chat, the ones that need the person first. On a phone this is the first page. */
export function ChatList() {
  const line = useLineState();
  const isTrying = useReconnecting();
  const [isAway, setAway] = useRemembered('list.away', false);
  const marked = useMarked();
  return (
    <div className="chat-list">
      {marked.size > 0 ? <Piece is="MarkedBar" isAway={isAway} /> : <Seek />}
      {(isTrying || (line.is === 'away' && !line.trying)) && (
        // Beside a chat its notice is read aloud already.
        <p className="list-old" role={matchMedia('(width < 760px)').matches ? 'status' : undefined}>{isTrying ? <><Mark state="working" />{t('frame.reconnecting')}</> : <><WifiOff />{t('state.away')}</>}</p>
      )}
      {!isAway && <Tidied />}
      {isAway ? <Archived onBack={() => setAway(false)} /> : <Chats />}
    </div>
  );
}
