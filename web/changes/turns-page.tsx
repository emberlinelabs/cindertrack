import { Ellipsis } from 'lucide-react';
import { useMemo, useState } from 'react';
import { TurnsSchema, type Turns } from '../../protocol/stats.ts';
import { useBackHere } from '../chat/back-here.tsx';
import { filesOf, linesOf, netOf, type ChangedFile } from '../chat/files.ts';
import { within } from '../chat/links.ts';
import { toldAs } from '../crew/told-as.ts';
import { addressOf } from '../frame/place.ts';
import { useAsked } from '../live/use-asked.ts';
import { useChat } from '../live/use-store.ts';
import { Nothing } from '../panels/head.tsx';
import { Seek } from '../panels/seek.tsx';
import { Button } from '../parts/button.tsx';
import { Counts } from '../parts/counts.tsx';
import { FileSign } from '../parts/file-sign.tsx';
import { Fold } from '../parts/fold.tsx';
import { Menu } from '../parts/menu.tsx';
import { Pane } from '../parts/pane.tsx';
import { Loading } from '../parts/skeleton.tsx';
import { facts, moment, number, said, t, took } from '../words/words.ts';
import './turns-page.css';

export interface TurnsPageProps { chatId: string }

interface Step { at: number; id: string; itemId: string | null; text: string; from: number; to: number | null; byApp: boolean; how: Turns['turns'][number]['how']; files: ChangedFile[]; lines: { added: number; removed: number } | null }

/** So many at first, and in the drawing; of more there is a field to find one. */
const most = 40;
const few = 8;

/** Every turn of a chat with what it was asked for and what it left in the files, the last one first, and from each the ways back that its message has. */
export function TurnsPage({ chatId }: TurnsPageProps) {
  const chat = useChat(chatId);
  const { value, error, again } = useAsked(TurnsSchema, `/api/chats/${encodeURIComponent(chatId)}/turns`, `${chat?.state} ${chat?.cursor.epoch}`);
  const [text, setText] = useState('');
  const [isAll, setAll] = useState(false);
  /** The turn whose step the pointer is at. */
  const [over, setOver] = useState<number | null>(null);
  const steps = useMemo(() => value?.turns.map((turn, at): Step => {
    const files = netOf(filesOf(turn.changes), turn.counts);
    const asked = turn.byApp ? toldAs({ from: 'app', text: turn.asked! })?.line : turn.asked;
    return { at, id: turn.id, itemId: turn.itemId, text: asked || t('flow.byApp'), from: turn.at, to: turn.to, byApp: turn.byApp ?? false, how: turn.how, files, lines: linesOf(files) };
  }), [value]);
  if (error && !steps) return <Nothing name={t('chat.couldNot', { why: said(error.message) })} act={<Button label={t('state.tryAgain')} onPress={again} />} />;
  if (!steps) return <div className="git-reading"><Loading name={t('change.reading')} /></div>;
  if (steps.length === 0) return <Nothing name={t('stats.noTurns')} />;

  const drawn = steps.slice(-most);
  const highest = Math.max(1, ...drawn.map(({ lines }) => Math.max(lines?.added ?? 0, lines?.removed ?? 0)));
  const wanted = text.trim().toLocaleLowerCase();
  const found = (wanted ? steps.filter((step) => step.text.toLocaleLowerCase().includes(wanted)) : steps).toReversed();
  const shown = isAll || wanted ? found : found.slice(0, most);
  const pointed = over === null ? undefined : drawn[over];
  const height = (lines: number) => ({ blockSize: lines === 0 ? 0 : `max(2px, ${(Math.sqrt(lines / highest) * 100).toFixed(1)}%)` });
  return (
    <div className="panel-page turns-page">
      {steps.length > few && <Seek name={t('byTurn.find')} value={text} onChange={setText} focus={false} onClose={() => setText('')} />}
      <div className="scrolls">
        <Pane name={t('byTurn.name')} note={number(steps.length)} end={pointed && <><bdi className="pointed">{facts(number(pointed.at + 1), pointed.text)}</bdi>{pointed.lines && <Counts {...pointed.lines} />}</>}>
          {drawn.length > 1 && drawn.some(({ lines }) => lines && lines.added + lines.removed > 0) && (
            <div className="steps" aria-hidden="true" onPointerLeave={() => setOver(null)}>
              {drawn.map(({ id, lines }, at) => <span key={id} data-over={at === over || undefined} onPointerEnter={() => setOver(at)}><i style={height(lines?.added ?? 0)} /><i data-gone style={height(lines?.removed ?? 0)} /></span>)}
            </div>
          )}
          <ol reversed>
            {shown.map((step) => <Line key={step.id} chatId={chatId} step={step} later={steps.length - step.at} isOver={pointed?.id === step.id} />)}
          </ol>
          {found.length === 0 && <p className="none">{t('chat.find.none')}</p>}
          {found.length > shown.length && <Button kind="bare" label={t('flow.more', { count: found.length - shown.length })} onPress={() => setAll(true)} />}
        </Pane>
      </div>
    </div>
  );
}

function Line({ chatId, step: { at, itemId, text, from, to, byApp, how, files, lines }, later, isOver }: { chatId: string; step: Step; later: number; isOver: boolean }) {
  const chat = useChat(chatId);
  const [isOpen, setOpen] = useState(false);
  const { branchItem, folderItems, backItems, asks } = useBackHere(chatId, itemId, later);
  const isBusy = chat?.state === 'working' || chat?.state === 'asking';
  const canGo = chat && itemId !== null && !byApp && !isBusy;
  return (
    <li data-over={isOver || undefined} data-how={how}>
      <p className="asked">{itemId === null ? <bdi>{text}</bdi> : <a href={addressOf({ view: 'chat', chatId, itemId })}><bdi>{text}</bdi></a>}</p>
      <small>{facts(number(at + 1), moment(from), to !== null && took(to - from), how !== 'done' && t(`flow.how.${how}`))}</small>
      {canGo && <span className="ways"><Menu button={<Button kind="bare" icon={Ellipsis} hint={t('chat.moreMessage')} />} items={[...(at > 0 ? [branchItem, ...folderItems] : []), ...backItems]} />{asks}</span>}
      {files.length === 0 ? <small className="none">{how !== 'running' && t('byTurn.none')}</small> : (
        <Fold name={<>{t('goal.filesCount', { count: files.length })} {lines && <Counts {...lines} />}</>} open={isOpen} onOpen={setOpen}>
          <ul>
            {files.map((file) => <li key={file.path} data-gone={file.how === 'delete' || undefined}><FileSign path={file.path} /><bdi title={file.path}>{within(file.path, chat?.folder ?? undefined)}</bdi>{file.added !== null && file.removed !== null && <Counts added={file.added} removed={file.removed} />}</li>)}
          </ul>
        </Fold>
      )}
    </li>
  );
}
