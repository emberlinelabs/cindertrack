import { ArrowRightLeft, BellRing, CircleAlert, Eraser, FolderCheck, Info, Sunrise } from 'lucide-react';
import { memo } from 'react';
import { HelperChat } from '../crew/helper-chat.tsx';
import { toldAs } from '../crew/told-as.ts';
import { Told } from '../crew/told.tsx';
import { useNames } from '../goals/names.ts';
import { Reopen } from '../goals/reopen.tsx';
import { SurfaceHere } from '../layouts/surface-place.tsx';
import { Piece } from '../frame/pieces.tsx';
import { OpenedPages } from './opened-pages.tsx';
import { useChat } from '../live/use-store.ts';
import { said, t } from '../words/words.ts';
import { Acting, Run } from './act-row.tsx';
import { Asking } from './ask-row.tsx';
import { useChatPlace } from './chat-place.tsx';
import { GoalLineHere } from './goal-line-here.tsx';
import { isOpened, type Entry, type Opened } from './entries.ts';
import { Helper, Helpers } from './helper-row.tsx';
import { Steps } from './steps-row.tsx';
import { Tools } from './tools.tsx';
import { Ended, Folded, MarkLine, OpenMark, TurnFiles, TurnFold } from './turn-fold.tsx';
import { Answer, Said, Thought } from './words.tsx';

/** What of the kind stands open until the person says otherwise: a command that failed and stands alone, the list of steps. A plan that waits stands whole over the message box. */
function isFirstOpen({ item, inRun, turn }: Extract<Entry, { kind: 'row' }>): boolean {
  if (item.kind !== 'act') return false;
  const { act, state } = item.body;
  return act.kind === 'plan' ? turn.isLive : !inRun && act.kind === 'run' && state === 'failed';
}

function ModelFromHere({ model }: { model: string }) {
  const chat = useChat(useChatPlace().chatId);
  return <MarkLine icon={ArrowRightLeft}>{t('chat.modelFromHere', { model: useNames()({ adapter: chat?.adapter ?? '', model }) })}</MarkLine>;
}

/** Everything of a page but what was asked (`Head`) and what went with it (`WentWith`). */
export const Row = memo(function Row({ entry, opened, onOpen, later }: { entry: Exclude<Entry, { kind: 'head' | 'attached' }>; opened: Opened; onOpen(id: string, holds: string, open: boolean): void; later: number }) {
  switch (entry.kind) {
    case 'fold':
      return <TurnFold entry={entry} onOpen={() => onOpen(entry.turn.id, entry.id, !entry.isOpen)} />;
    case 'run':
      return <Run entry={entry} onOpen={() => onOpen(entry.id, entry.id, !entry.isOpen)} />;
    case 'helper':
      return <Helper entry={entry} onOpen={() => onOpen(entry.id, entry.id, !entry.isOpen)} />;
    case 'helpers':
      return <Helpers entry={entry} onOpen={() => onOpen(entry.id, entry.id, !entry.isOpen)} />;
    case 'goal':
      return <GoalLineHere title={entry.title} />;
    case 'look':
      return <Piece is="LookProposal" look={entry.look} />;
    case 'page':
      return <OpenedPages acts={[entry.item]} />;
    case 'surface': {
      // It was open while it was written, and stays so until its turn is over.
      const isOpen = isOpened(opened, entry.id, entry.turn.isLive);
      return <SurfaceHere surfaceId={entry.surfaceId} isOpen={isOpen} onOpen={() => onOpen(entry.id, entry.id, !isOpen)} />;
    }
    case 'crew': {
      const isOpen = isOpened(opened, entry.id);
      return <HelperChat helperId={entry.helperId} wanted={entry.wanted} inGroup={entry.inGroup} isOpen={isOpen} onOpen={() => onOpen(entry.id, entry.id, !isOpen)} />;
    }
    case 'woken':
      return <MarkLine icon={BellRing}>{t('chat.woken')}</MarkLine>;
    case 'model':
      return <ModelFromHere model={entry.model} />;
    case 'ended':
      return <Ended row={entry.row} isLast={entry.isLast} />;
    case 'files':
      return <TurnFiles entry={entry} />;
    case 'tools':
      return <Tools entry={entry} later={later} />;
    case 'row': {
      const { item } = entry;
      const isOpen = isOpened(opened, entry.id, isFirstOpen(entry));
      const toggle = () => onOpen(entry.id, entry.id, !isOpen);
      switch (item.kind) {
        case 'words': {
          const told = toldAs(item.body);
          if (told) return <Told item={item} told={told} isOpen={isOpen} onOpen={toggle} />;
          return item.body.who === 'person' ? <Said item={item} /> : <Answer item={item} grows={entry.grows} />;
        }
        case 'thought':
          return <Thought item={item} grows={entry.grows} />;
        case 'act':
          return item.body.act.kind === 'plan' ? <Steps entry={entry} isOpen={isOpen} onOpen={toggle} /> : <Acting entry={entry} isOpen={isOpen} onOpen={toggle} />;
        case 'ask':
          return <Asking entry={entry} isOpen={isOpen} onOpen={toggle} />;
        case 'folded':
          if (item.body.reason === 'fresh') return <MarkLine icon={Sunrise} hint={t('afresh.lineHint')}>{t('afresh.line')}</MarkLine>;
          if (item.body.reason === 'cleared') return <MarkLine icon={Eraser} hint={t('afresh.clearedHint')}>{t('afresh.cleared')}</MarkLine>;
          return <Folded item={item} isOpen={isOpen} onOpen={toggle} />;
        case 'said':
          if (item.body.more) return <OpenMark icon={item.body.level === 'warning' ? CircleAlert : item.itemId.startsWith('folder:') ? FolderCheck : ArrowRightLeft} text={item.body.text} more={item.body.more} isOpen={isOpen} onOpen={toggle} />;
          return <MarkLine icon={item.body.level === 'warning' ? CircleAlert : Info} end={<Reopen itemId={item.itemId} />}>{said(item.body.text)}</MarkLine>;
        case 'turn':
          return null;
      }
    }
  }
});
