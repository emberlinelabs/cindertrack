import { useEffect, useState } from 'react';
import { z } from 'zod';
import { CopyDiffersSchema, CopyLineSchema, type CopyDiffers, type CopyLine } from '../../../protocol/agent-files.ts';
import { DiffView } from '../../chat/diff-view.tsx';
import { go } from '../../frame/place.ts';
import { tell } from '../../list/way-back.ts';
import { Button } from '../../parts/button.tsx';
import { Notice } from '../../parts/notice.tsx';
import { Row } from '../../parts/row.tsx';
import { moment, t } from '../../words/words.ts';
import { Part } from '../pieces.tsx';
import { askDesk, nameOf, useDesk, useShort, whyOf } from './ask.ts';
import { FindField, Inner, Loaded, Missing, open, Outer, plain, useDeskAct } from './shared.tsx';
import { differenceOf } from '../../../protocol/two-texts.ts';

const most = 100;

/** What was kept before something was changed or deleted here, and the way back to it. */
export function Copies({ at }: { at?: string }) {
  const copies = useDesk('copies', z.array(CopyLineSchema));
  if (at) return <Loaded answer={copies}>{(all) => <Found key={at} id={at} copy={all.find(({ id }) => id === at)} />}</Loaded>;
  return <Outer name={t('desk.copies.name')} note={t('desk.copies.note')}><Loaded answer={copies}>{(all) => <AllCopies copies={all} />}</Loaded></Outer>;
}
const Found = ({ id, copy }: { id: string; copy: CopyLine | undefined }) => (copy ? <OneCopy copy={copy} /> : <Missing page="copies" back={t('desk.copies.name')} name={id} />);

const whatOf = ({ why, what }: CopyLine) => t(why === 'changed' ? 'desk.copies.changed' : `desk.copies.deleted.${what}`);

function AllCopies({ copies }: { copies: CopyLine[] }) {
  const [typed, setTyped] = useState('');
  const short = useShort();
  const shown = copies.filter(({ path }) => plain(path).includes(plain(typed.trim())));
  if (copies.length === 0) return <p className="desk-empty">{t('desk.copies.none')}</p>;
  return (
    <section className="leaf-part">
      {copies.length > 10 && <FindField label={t('desk.copies.find')} value={typed} onChange={setTyped} />}
      {shown.length === 0 && <p className="desk-empty">{t('desk.nothingFound', { words: typed.trim() })}</p>}
      {shown.slice(0, most).map((copy) => (
        <Row key={copy.id} name={nameOf(copy.path)} under={<><span>{whatOf(copy)}</span><code>{short(copy.path)}</code></>} end={<time dateTime={new Date(copy.at).toISOString()}>{moment(copy.at)}</time>} onPress={() => open('copies', copy.id)} />
      ))}
      {shown.length > most && <p className="leaf-sum">{t('desk.copies.more', { count: shown.length - most })}</p>}
    </section>
  );
}

function OneCopy({ copy }: { copy: CopyLine }) {
  const { id, path, at, project } = copy;
  const short = useShort();
  const { act, trouble } = useDeskAct();
  const [differs, setDiffers] = useState<CopyDiffers | null>(null);
  const [why, setWhy] = useState<string | null>(null);
  useEffect(() => {
    askDesk(CopyDiffersSchema, `copies/${id}`, project).then(setDiffers, (error) => setWhy(whyOf(error)));
  }, [id, project]);

  async function bring(): Promise<void> {
    if (!(await act(z.unknown(), `copies/${id}/back`, { project }))) return;
    tell(() => t('desk.copies.back', { name: nameOf(path) }));
    go({ view: 'settings', page: 'copies' }, { replace: true });
  }
  return (
    <Inner page="copies" back={t('desk.copies.name')} name={nameOf(path)} note={<><span>{whatOf(copy)}, {moment(at)}</span><code>{short(path)}</code></>}>
      {trouble}
      {why !== null && <Notice level="trouble">{t('desk.edit.notRead', { why })}</Notice>}
      <Part name={t('desk.copies.would')} aside={<Button kind="main" label={t('desk.copies.bring')} onPress={bring} />}>
        {!differs && why === null && <p className="desk-empty" role="status">{t('settings.loading')}</p>}
        {differs && <Differs path={path} differs={differs} />}
        <p className="leaf-sum">{t('desk.copies.safe')}</p>
      </Part>
    </Inner>
  );
}

function Differs({ path, differs }: { path: string; differs: CopyDiffers }) {
  if (differs.kind === 'none') return <p className="desk-empty">{t('desk.copies.unread')}</p>;
  if (differs.kind === 'names') {
    if (differs.names.length === 0) return <p className="desk-empty">{t('desk.copies.same')}</p>;
    return (
      <>
        <p className="desk-empty">{t('desk.copies.whole')}</p>
        <ul className="tools-of">{differs.names.map(({ name, how }) => <li key={name}><code>{name}</code><output>{t(`desk.copies.how.${how}`)}</output></li>)}</ul>
        {differs.more && <p className="desk-empty">{t('desk.copies.andMore')}</p>}
      </>
    );
  }
  if (differs.now === null) return <><p className="desk-empty">{t('desk.copies.comes')}</p><DiffView path={path} diff={differenceOf('', differs.was ?? '')} /></>;
  const diff = differenceOf(differs.now, differs.was ?? '');
  return diff ? <DiffView path={path} diff={diff} /> : <p className="desk-empty">{t('desk.copies.same')}</p>;
}
