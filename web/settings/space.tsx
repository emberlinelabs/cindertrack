import { useEffect, useState } from 'react';
import { z } from 'zod';
import { SpaceGoneSchema, SpacePiecesSchema, SpaceSchema, type Space, type SpaceKind, type SpacePieces } from '../../protocol/more-settings.ts';
import { CopyButton } from '../chat/copy.tsx';
import { putAnswer, useAnswer } from '../live/answers.ts';
import { ask } from '../live/ask.ts';
import { Button } from '../parts/button.tsx';
import { Tick } from '../parts/checkbox.tsx';
import { Dialog } from '../parts/dialog.tsx';
import { Fold } from '../parts/fold.tsx';
import { Logo } from '../parts/logo.tsx';
import { Notice } from '../parts/notice.tsx';
import { isThisComputer } from '../start/code.ts';
import { moment, number, said as inWords, t } from '../words/words.ts';
import { Leaf, Line, Part, useAttempt } from './pieces.tsx';
import { sizeOf } from './size.ts';

const where = '/api/space';
type Kind = Space['kinds'][number];
type Piece = SpacePieces['pieces'][number];

const nameOf = (kind: SpaceKind, { id, name }: Pick<Piece, 'id' | 'name'>) => name ?? t(id === 'bin' ? 'settings.space.bin' : kind === 'browser' ? 'settings.space.kind.browser' : 'settings.space.unnamed');

/** What would go, by name and size. Nothing is chosen before a hand chooses it. */
function Pieces({ kind, canComeBack, onCleared }: { kind: SpaceKind; /** Some of it was cleared and still lies below. */ canComeBack: boolean; onCleared: () => void }) {
  const address = `${where}/${kind}`;
  const { value, error, again } = useAnswer(SpacePiecesSchema, address);
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const [isAsking, setAsking] = useState(false);
  const [said, setSaid] = useState<{ gone: number; left: { name: string; why: string }[] } | null>(null);
  const { trouble, attempt } = useAttempt();
  if (!value) return error ? <Notice level="trouble">{error.message} <Button kind="bare" label={t('state.tryAgain')} onPress={again} /></Notice> : <p className="leaf-words">{t('settings.loading')}</p>;
  const mine = value.pieces.filter(({ id }) => chosen.has(id));
  const size = sizeOf(mine.reduce((sum, { bytes }) => sum + bytes, 0));
  const turn = (id: string) => setChosen((now) => { const next = new Set(now); if (!next.delete(id)) next.add(id); return next; });
  const clear = () => attempt(async () => {
    const names = new Map(mine.map((piece) => [piece.id, nameOf(kind, piece)]));
    const { gone, left, ...now } = await ask(SpaceGoneSchema, address, { method: 'POST', body: { ids: mine.map(({ id }) => id) } });
    putAnswer(address, now);
    setChosen(new Set());
    setSaid({ gone: gone.length, left: left.map(({ id, why }) => ({ name: names.get(id) ?? id, why })) });
    onCleared();
  });
  return (
    <div className="space-pieces">
      <p className="leaf-words">{t(`settings.space.tells.${kind}`)}</p>
      {value.pieces.length > 1 && (
        <label className="space-piece">
          <Tick checked={mine.length === value.pieces.length} some={mine.length > 0 && mine.length < value.pieces.length} onChange={({ target }) => setChosen(new Set(target.checked ? value.pieces.map(({ id }) => id) : []))} />
          <span>{t('settings.space.all')}</span>
        </label>
      )}
      {value.pieces.map((piece) => (
        <label key={piece.id} className="space-piece">
          <Tick checked={chosen.has(piece.id)} onChange={() => turn(piece.id)} />
          {piece.adapter && <Logo of={piece.adapter} />}
          <span><bdi>{nameOf(kind, piece)}</bdi></span>
          {piece.at !== null && <small>{moment(piece.at)}</small>}
          <output>{sizeOf(piece.bytes)}</output>
        </label>
      ))}
      {value.pieces.length === 0 && <p className="leaf-sum">{t('settings.space.nothing')}</p>}
      {value.stays > 0 && <p className="leaf-sum">{t('settings.space.stays', { count: value.stays })}</p>}
      {value.pieces.length > 0 && (
        <div className="leaf-acts">
          <Button label={t('settings.space.chosen', { size })} off={mine.length === 0} onPress={() => setAsking(true)} />
        </div>
      )}
      {said && canComeBack && <Notice level="info" onClose={() => setSaid(null)}>{t('settings.space.cleared', { count: said.gone })}</Notice>}
      {said?.left.slice(0, 5).map(({ name, why }, at) => <Notice key={at} level="trouble">{t('settings.space.left', { name, why: inWords(why) })}</Notice>)}
      {said && said.left.length > 5 && <p className="leaf-sum">{t('stats.more', { count: said.left.length - 5 })}</p>}
      {trouble}
      <Dialog
        name={t('settings.space.ask', { count: mine.length, size })} open={isAsking} onClose={() => setAsking(false)}
        answers={<><Button label={t('settings.space.keep')} onPress={() => setAsking(false)} /><Button label={t('settings.space.chosen', { size })} onPress={async () => { await clear(); setAsking(false); }} /></>}
      >
        <p>{t(`settings.space.tells.${kind}`)}</p>
      </Dialog>
    </div>
  );
}

/** What was cleared and has its days yet. */
function ClearedPart({ all, again }: { all: Space['cleared']; again: () => void }) {
  const [asked, setAsked] = useState<string | null>(null);
  const { trouble, attempt } = useAttempt();
  const press = (id: string, method: 'POST' | 'DELETE') => attempt(async () => {
    await ask(z.unknown(), `${where}/cleared/${id}${method === 'POST' ? '/back' : ''}`, { method });
    again();
  });
  const one = all.find(({ id }) => id === asked);
  const name = (its: Space['cleared'][number]) => nameOf(its.kind, { id: its.piece, name: its.name });
  return (
    <Part name={t('settings.space.clearedName')}>
      {all.map((its) => (
        <Line key={its.id} name={<bdi>{name(its)}</bdi>} note={`${t(`settings.space.kind.${its.kind}`)}, ${sizeOf(its.bytes)}, ${t('settings.space.goes', { when: moment(its.goesAt) })}`}>
          <Button label={t('settings.space.back')} onPress={async () => void (await press(its.id, 'POST'))} />
          <Button kind="bare" label={t('settings.space.now')} onPress={() => setAsked(its.id)} />
        </Line>
      ))}
      {trouble}
      <Dialog
        name={t('settings.space.askNow', { name: one ? name(one) : '' })} open={one !== undefined} onClose={() => setAsked(null)}
        answers={<><Button label={t('settings.space.keep')} onPress={() => setAsked(null)} /><Button label={t('settings.space.now')} onPress={async () => { await press(asked!, 'DELETE'); setAsked(null); }} /></>}
      >
        <p>{t('settings.space.forGood', { size: sizeOf(one?.bytes ?? 0) })}</p>
      </Dialog>
    </Part>
  );
}

function sumOf({ state, bytes, canGo }: Kind): string {
  if (state === 'waiting' || (state === 'measuring' && bytes === 0)) return t('settings.space.measuring');
  const size = state === 'cut' ? t('settings.space.atLeast', { size: sizeOf(bytes) }) : sizeOf(bytes);
  return canGo > 0 ? `${t('settings.space.canGo', { size: sizeOf(canGo) })}, ${size}` : size;
}

/** Where all of it lies, to copy the path of and, before the computer itself, to open. */
function DataFolder({ folder }: { folder: string }) {
  const { trouble, attempt } = useAttempt();
  return (
    <Part name={t('settings.space.folder')}>
      <Line name={<code dir="ltr">{folder}</code>} note={t('settings.space.backup')}>
        <CopyButton text={folder} label={t('file.copyPath')} />
        {isThisComputer() && <Button label={t('panel.open')} onPress={async () => void (await attempt(() => ask(z.unknown(), `${where}/folder/open`, { method: 'POST' })))} />}
      </Line>
      {trouble}
    </Part>
  );
}

export function SpacePage() {
  const { value, error, again } = useAnswer(SpaceSchema, where);
  const [opened, setOpened] = useState<SpaceKind | null>(null);
  const isMeasuring = value?.kinds.some(({ state }) => state === 'waiting' || state === 'measuring') ?? false;
  // The core says when a size has come; should that word be lost, one more look now and then costs nothing.
  useEffect(() => {
    if (!isMeasuring) return;
    const looks = setInterval(again, 3000);
    return () => clearInterval(looks);
  }, [isMeasuring, again]);
  return (
    <Leaf name={t('settings.space.name')} note={t('settings.space.note')}>
      {value?.folder && <DataFolder folder={value.folder} />}
      <Part
        name={t('settings.space.takes')}
        aside={<Button kind="bare" label={t('settings.space.again')} busy={isMeasuring && t('settings.space.measuring')} onPress={async () => putAnswer(where, await ask(SpaceSchema, `${where}?again=1`))} />}
      >
        {error && !value && <Notice level="trouble">{t('settings.loadFailed', { why: error.message })} <Button kind="bare" label={t('state.tryAgain')} onPress={again} /></Notice>}
        {value?.kinds.map((kind) => (
          <Fold key={kind.id} name={t(`settings.space.kind.${kind.id}`)} sum={sumOf(kind)} open={opened === kind.id} onOpen={(open) => setOpened(open ? kind.id : null)}>
            {opened === kind.id && <Pieces kind={kind.id} canComeBack={value.cleared.some((one) => one.kind === kind.id)} onCleared={again} />}
          </Fold>
        ))}
      </Part>
      {value && value.cleared.length > 0 && <ClearedPart all={value.cleared} again={again} />}
    </Leaf>
  );
}
