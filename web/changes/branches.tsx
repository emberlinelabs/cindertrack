import { Ellipsis, GitBranch, GitCompare, Trash2 } from 'lucide-react';
import { useDeferredValue, useState } from 'react';
import type { Branch, Deleted, Fetched, Switched } from '../../protocol/git.ts';
import { dropAll, tell } from '../list/way-back.ts';
import { askCore } from '../panels/ask-core.ts';
import { Back, Head, Nothing } from '../panels/head.tsx';
import { Seek } from '../panels/seek.tsx';
import { Button } from '../parts/button.tsx';
import { Dialog } from '../parts/dialog.tsx';
import { Menu, type MenuItem } from '../parts/menu.tsx';
import { Row } from '../parts/row.tsx';
import { facts, list, moment, number, t } from '../words/words.ts';
import { useAnswer } from './answer.ts';
import { BranchName } from './branch-name.tsx';
import { useFolderChanges } from './changes-here.ts';
import type { MoreProps } from './more.tsx';
import { Stopped } from './stopped.tsx';
import { stopOf, troubleOf, type Stop } from './stuck.ts';
import './history.css';

type Asked = Extract<Deleted, { state: 'ask' }> & { name: string };

interface BranchesPageProps extends MoreProps {
  /** One is chosen here to compare with, and a press on it does that. */
  toCompare?: boolean | undefined;
  onCompare: (ref: string) => void;
}

/** All branches, those of this computer first: their history, how they stand to the server, and what can be done with them. */
export function BranchesPage({ of, wayOf, onView, toCompare = false, onCompare }: BranchesPageProps) {
  const { answer, error, again } = useAnswer<{ branches: Branch[] }>(of, wayOf('branches', { counted: 1 }));
  const changes = useFolderChanges(of).changes;
  const here = changes?.state === 'here' ? changes : null;
  const [text, setText] = useState('');
  const wanted = useDeferredValue(text.trim().toLowerCase());
  const [stop, setStop] = useState<Stop | null>(null);
  const [asked, setAsked] = useState<Asked | null>(null);
  const [isNaming, setNaming] = useState(false);
  const branches = (answer?.branches ?? []).filter((one) => one.name.toLowerCase().includes(wanted) && !(toCompare && one.ref === `refs/heads/${here?.branch}`));

  const trying = async (work: () => Promise<void>) => {
    setStop(null);
    try {
      await work();
    } catch (thrown) {
      setStop(stopOf(thrown));
    }
    await again();
  };
  const remove = (name: string, agreed?: string) => trying(async () => {
    const done = await askCore<Deleted>(wayOf('branches/delete'), { method: 'POST', body: { name, agreed } });
    if (done.state === 'ask') return setAsked({ ...done, name });
    tell(() => t('change.branchDeleted', { name, commit: done.was.slice(0, 8) }));
  });
  const switchTo = (ref: string) => trying(async () => {
    const done = await askCore<Switched>(wayOf('branches/switch'), { method: 'POST', body: { ref } });
    // The line at the foot of the changes asks what to do with them.
    if (done.state === 'in-the-way') return setStop({ text: t('change.inTheWay', { count: done.files.length, files: list(done.files.slice(0, 3)) }), said: '', forAgent: false, why: 'dirty' });
    dropAll();
  });
  const fetchAll = () => trying(async () => {
    const done = await askCore<Fetched>(wayOf('fetch'), { method: 'POST', body: {} });
    if (done.state === 'failed') setStop(troubleOf(done.trouble));
    else tell(() => t('change.fetched'));
  });
  const make = (name: string) => trying(async () => {
    await askCore(wayOf('branches'), { method: 'POST', body: { name } });
    dropAll();
  });
  const menuOf = ({ name, ref, remote, folder }: Branch): (MenuItem | 'line')[] => [
    ...(ref === `refs/heads/${here?.branch}` ? [] : [
      { label: t('change.switchTo'), icon: GitBranch, onPress: () => void switchTo(ref) },
      { label: t('change.compareWith'), icon: GitCompare, onPress: () => onCompare(ref) },
    ]),
    ...(remote === null
      ? ['line' as const, { label: t('change.deleteBranch'), icon: Trash2, danger: true, onPress: () => void (folder ? setStop({ text: folder === here?.top ? t('change.branchIsOpen', { name }) : t('change.branchHasTree', { name, folder }), said: '', forAgent: false, why: 'other' }) : remove(name)) }]
      : []),
  ];
  const rowOf = (one: Branch) => {
    const place = one.folder && (one.folder === here?.top ? t('change.isOpen') : t('change.elsewhere'));
    return (
      <Row
        name={one.remote ? `${one.remote}/${one.name}` : one.name} onPress={() => (toCompare ? onCompare(one.ref) : onView({ is: 'history', of: one.ref }))}
        under={<span>{facts(place, Boolean(one.ahead) && t('change.ahead', { count: one.ahead! }), Boolean(one.behind) && t('change.behind', { count: one.behind! }), moment(one.at), `\u2068${one.subject}\u2069`)}</span>}
        end={!toCompare && <Menu button={<Button kind="bare" icon={Ellipsis} hint={t('change.branchActs', { name: one.name })} />} items={menuOf(one)} />}
      />
    );
  };
  const groups = [['change.onThisComputer', branches.filter(({ remote }) => remote === null)], ['change.onServer', branches.filter(({ remote }) => remote !== null)]] as const;
  return (
    <div className="panel-page git-page">
      <Head>
        {toCompare ? <Back name={t('change.whichBranch')} hint={t('frame.back')} onBack={() => onView(null)} />
          : isNaming ? <BranchName onDone={(name) => { setNaming(false); if (name) void make(name); }} />
          : <><Button label={t('change.newBranch')} onPress={() => setNaming(true)} />{changes?.state === 'here' && changes.remote?.state !== 'no-server' && <Button kind="bare" label={t('change.fetch')} onPress={fetchAll} />}</>}
      </Head>
      {(answer?.branches.length ?? 0) > 10 && <Seek name={t('change.findBranch')} value={text} onChange={setText} onClose={() => setText('')} focus={false} />}
      {stop && <Stopped stop={stop} chatId={of.chatId} onClose={() => setStop(null)} />}
      {error && <Nothing name={t('change.cannotRead')} act={<Button label={t('state.tryAgain')} onPress={again} />}>{stopOf(error).text}</Nothing>}
      {answer && branches.length === 0 && <Nothing name={t(wanted ? 'frame.nothingFound' : 'change.noCommits')} />}
      <div className="git-rows">
        {groups.map(([name, group]) => group.length > 0 && (
          <section key={name} aria-label={t(name)}>
            <h3>{t(name)} <span>{number(group.length)}</span></h3>
            <ul>{group.map((one) => <li key={one.ref}>{rowOf(one)}</li>)}</ul>
          </section>
        ))}
      </div>
      <Dialog
        name={t('change.deleteAsk', { name: asked?.name ?? '' })} open={asked !== null} onClose={() => setAsked(null)}
        answers={<><Button label={t('panel.no')} onPress={() => setAsked(null)} /><Button label={t('change.deleteAnyway')} onPress={() => { const { name, tip } = asked!; setAsked(null); return remove(name, tip); }} /></>}
      >
        {Boolean(asked?.commits) && <p>{t('change.commitsLost', { count: asked!.commits })}</p>}
        {Boolean(asked?.aside) && <p>{t('change.asideLost', { count: asked!.aside })}</p>}
      </Dialog>
    </div>
  );
}
