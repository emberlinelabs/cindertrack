import { useState } from 'react';
import type { BroughtBack, KeptStep } from '../../protocol/git.ts';
import { tell } from '../list/way-back.ts';
import { askCore } from '../panels/ask-core.ts';
import { About, Back, Head, Nothing } from '../panels/head.tsx';
import { Button } from '../parts/button.tsx';
import { Dialog } from '../parts/dialog.tsx';
import { Row } from '../parts/row.tsx';
import { facts, list, moment, t } from '../words/words.ts';
import { useAnswer } from './answer.ts';
import { useFolderChanges } from './changes-here.ts';
import { CommitPage } from './commit-page.tsx';
import type { MoreProps } from './more.tsx';
import { Stopped } from './stopped.tsx';
import { stopOf, type Stop } from './stuck.ts';
import './history.css';

/** What was put aside, to look at, to take back on its branch, or to throw away. */
export function AsidePage({ of, wayOf, onView }: MoreProps) {
  const { answer, error, again } = useAnswer<{ aside: KeptStep[] }>(of, wayOf('aside'));
  const changes = useFolderChanges(of).changes;
  const here = changes?.state === 'here' ? changes : null;
  const [openId, setOpen] = useState<string | null>(null);
  const [asked, setAsked] = useState<KeptStep | null>(null);
  const [stop, setStop] = useState<Stop | null>(null);
  const all = answer?.aside ?? [];
  const open = all.find(({ id }) => id === openId) ?? null;

  const trying = async (work: () => Promise<void>) => {
    setStop(null);
    try {
      await work();
    } catch (thrown) {
      setStop(stopOf(thrown));
    }
    await again();
  };
  const bring = (id: string) => trying(async () => {
    const done = await askCore<BroughtBack>(wayOf(`aside/${id}/back`), { method: 'POST' });
    if (done.state === 'conflict') return setStop({ text: t('change.asideConflict', { files: list(done.files.slice(0, 5)) }), said: '', forAgent: true, why: 'conflict' });
    setOpen(null);
    tell(() => t('change.asideBack'));
  });
  const putAll = () => trying(async () => {
    const { aside: id } = await askCore<{ aside: string | null }>(wayOf('aside'), { method: 'POST' });
    if (id) tell(() => t('change.asideDone'), () => bring(id));
  });
  const factsOf = (one: KeptStep) => facts(moment(one.at), one.branch === null ? t('change.noBranchShort') : t('change.asideFrom', { branch: one.branch }));
  const nameOf = (one: KeptStep) => `${facts(...one.files.slice(0, 2).map((file) => file.split('/').at(-1)))}${one.files.length > 2 ? '…' : ''}`;
  const dialog = (
    <Dialog
      name={t('change.dropAsk')} open={asked !== null} onClose={() => setAsked(null)}
      answers={<><Button label={t('panel.no')} onPress={() => setAsked(null)} /><Button label={t('change.dropNow')} onPress={() => {
        const { id } = asked!;
        setAsked(null);
        return trying(async () => {
          await askCore(wayOf(`aside/${id}/drop`), { method: 'POST' });
          setOpen(null);
        });
      }} /></>}
    >
      <p>{t('change.dropWhy', { files: list(asked?.files.slice(0, 5) ?? []) })}</p>
    </Dialog>
  );
  const stopped = stop && <Stopped stop={stop} chatId={of.chatId} onClose={() => setStop(null)}>{stop.why === 'conflict' && <Button label={t('change.see')} onPress={() => onView(null)} />}</Stopped>;
  if (open) {
    const isHere = open.branch === (here?.branch ?? null);
    return (
      <CommitPage
        of={of} wayOf={wayOf} id={open.commit} name={nameOf(open)} about={factsOf(open)} isKept onBack={() => setOpen(null)}
        acts={<><Button kind="bare" label={t('change.dropOne')} onPress={() => setAsked(open)} /><Button label={t('change.takeBack')} off={!isHere} hint={isHere ? undefined : t('change.asideElsewhere', { branch: open.branch ?? '' })} onPress={() => bring(open.id)} /></>}
      >
        {stopped}
        {dialog}
      </CommitPage>
    );
  }
  return (
    <div className="panel-page changes-page git-page">
      <Head>
        <Back name={t('change.asideList')} hint={t('frame.back')} onBack={() => onView(null)} />
        <About />
        {Boolean(here?.total) && <Button label={t('change.putAllAside')} onPress={putAll} />}
      </Head>
      {stopped}
      {error && <Nothing name={t('change.cannotRead')} act={<Button label={t('state.tryAgain')} onPress={again} />}>{stopOf(error).text}</Nothing>}
      {answer && all.length === 0 && <Nothing name={t('change.noAside')}>{t('change.asideHint')}</Nothing>}
      <ul className="git-rows">
        {all.map((one) => <li key={one.id}><Row name={nameOf(one)} under={<span>{factsOf(one)}</span>} end={t('file.count', { count: one.files.length })} onPress={() => setOpen(one.id)} /></li>)}
      </ul>
      {dialog}
    </div>
  );
}
