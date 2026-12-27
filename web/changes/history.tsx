import { Ellipsis, GitBranchPlus, Undo2 } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import type { Commit, History } from '../../protocol/git.ts';
import { keep } from '../frame/kept.ts';
import { tell } from '../list/way-back.ts';
import { chatThere } from '../live/not-yet.ts';
import { askCore } from '../panels/ask-core.ts';
import { Back, Head, Nothing } from '../panels/head.tsx';
import { Button } from '../parts/button.tsx';
import { Menu, type MenuItem } from '../parts/menu.tsx';
import { Row } from '../parts/row.tsx';
import { facts, moment, t } from '../words/words.ts';
import { useAnswer } from './answer.ts';
import { useFolderChanges } from './changes-here.ts';
import type { MoreProps } from './more.tsx';
import { CommitPage } from './commit-page.tsx';
import { setMessage, useMessage } from './remarks.ts';
import { Stopped } from './stopped.tsx';
import { stopOf, type Stop } from './stuck.ts';
import { graphOf, type GraphRow } from './graph.ts';
import './history.css';

/** `refs/heads/a/b` is `a/b`, `refs/remotes/origin/a` is `origin/a`. */
export const shortName = (ref: string): string => ref.replace(/^refs\/(?:heads|remotes|tags)\//, '');

/** The commits of a branch, page by page, and one of them with its files. */
export function HistoryPage({ of, wayOf, onView, branch, commit }: MoreProps & { branch: string | undefined; commit?: Commit | undefined }) {
  const { answer, error, again } = useAnswer<History>(of, wayOf('history', { of: branch, chat: chatThere(of.chatId) }));
  const [older, setOlder] = useState<{ tip: string; commits: Commit[]; more: boolean } | null>(null);
  const [failed, setFailed] = useState('');
  const [open, setOpen] = useState<Commit | null>(commit ?? null);
  const { changes } = useFolderChanges(of);
  const onto = (changes?.state === 'here' && changes.branch) || '';
  // What is on this branch already cannot be taken over into it.
  const isOther = onto !== '' && branch !== undefined && shortName(branch) !== onto;
  const [stop, setStop] = useState<Stop | null>(null);
  const leave = () => {
    setStop(null);
    setOpen(null);
  };
  async function takeOver(commit: string): Promise<void> {
    setStop(null);
    try {
      const { state } = await askCore<{ state: 'done' | 'half' | 'nothing' }>(wayOf('pick'), { method: 'POST', body: { commit } });
      // One that stopped half way waits above the files, with what can be done.
      if (state === 'half') return onView(null);
      tell(() => t(state === 'done' ? 'change.tookOver' : 'change.takenAlready', { branch: onto }));
    } catch (thrown) {
      setStop(stopOf(thrown));
    }
  }
  const top = changes?.state === 'here' ? changes.top : '';
  const typed = useMessage(top);
  async function takeBack({ id, subject }: Commit): Promise<void> {
    setStop(null);
    try {
      // Its words wait in the box for the next one, unless the person has begun others.
      const { message } = await askCore<{ message: string }>(wayOf(`history/${id}`));
      await askCore(wayOf('commit/take-back'), { method: 'POST', body: { commit: id } });
      if (!typed.trim()) setMessage(top, message);
      keep(`changes scope ${of.chatId}`, { is: 'folder' });
      onView(null);
      tell(() => t('change.tookBack', { name: subject }));
    } catch (thrown) {
      setStop(stopOf(thrown));
    }
  }
  const actsOf = (one: Commit): MenuItem[] => [
    ...(isOther ? [{ label: t('change.takeOver', { branch: onto }), icon: GitBranchPlus, onPress: () => takeOver(one.id) }] : []),
    ...(answer?.loose && one.id === answer.tip ? [{ label: t('change.takeBackCommit'), icon: Undo2, onPress: () => takeBack(one) }] : []),
  ];
  const menuOf = (one: Commit, hint: string) => {
    const items = actsOf(one);
    return items.length > 0 && <Menu button={<Button kind="bare" icon={Ellipsis} hint={hint} />} items={items} />;
  };
  const stopped = stop && <Stopped stop={stop} chatId={of.chatId} onClose={() => setStop(null)} />;
  const tip = answer?.tip ?? null;
  // They were read from where the branch was before: a page of a branch that has moved would leave a hole.
  useEffect(() => setOlder(null), [tip]);
  const rest = older?.tip === tip ? older : null;
  const commits = [...(answer?.commits ?? []), ...(rest?.commits ?? [])];
  const graph = useMemo(() => graphOf(commits), [answer, rest]);
  const more = async () => {
    setFailed('');
    try {
      const next = await askCore<History>(wayOf('history', { of: tip!, skip: commits.length, chat: chatThere(of.chatId) }));
      setOlder({ tip: tip!, commits: [...(rest?.commits ?? []), ...next.commits], more: next.more });
    } catch (thrown) {
      setFailed(stopOf(thrown).text);
    }
  };
  return (
    <>
      <div className="panel-page history-page" hidden={open !== null}>
        {branch && <Head><Back name={shortName(branch)} hint={t('frame.back')} onBack={() => onView({ is: 'branches' })} /></Head>}
        {!open && stopped}
        {error && <Nothing name={t('change.cannotRead')} act={<Button label={t('state.tryAgain')} onPress={again} />}>{stopOf(error).text}</Nothing>}
        {answer && commits.length === 0 && <Nothing name={t('change.noCommits')} />}
        <ul className="git-rows">
          {commits.map((one, index) => (
            <li key={one.id} className={graph ? 'in-graph' : undefined}>
              {graph && <GraphPart row={graph.rows[index]!} columns={graph.columns} />}
              <Row name={one.subject} under={<CommitFacts commit={one} />} end={<>{one.own && <span className="own">{t('change.ofChat')}</span>}{answer?.loose && one.id === tip && menuOf(one, t('change.commitActs', { name: one.subject }))}</>} onPress={() => setOpen(one)} />
            </li>
          ))}
          {(rest ?? answer)?.more && <li className="more"><Button label={t('change.moreCommits')} onPress={more} /></li>}
          {failed && <li className="more" role="alert">{failed}</li>}
        </ul>
      </div>
      {open && (
        <CommitPage
          of={of} wayOf={wayOf} id={open.id} name={open.subject} about={<CommitFacts commit={open} />} onBack={leave}
          acts={menuOf(open, t('shell.more'))}
        >
          {stopped}
        </CommitPage>
      )}
    </>
  );
}

/** So many columns are drawn; what lies further out goes into the last one. */
const mostColumns = 6;
const step = 12;
const x = (column: number) => Math.min(column, mostColumns - 1) * step + step / 2;

/** The piece of the graph beside one commit. The pieces stand on each other without a gap. */
function GraphPart({ row: { at, isMerge, by, up, down }, columns }: { row: GraphRow; columns: number }) {
  return (
    <svg className="graph" width={Math.min(columns, mostColumns) * step} aria-hidden="true">
      {by.map((column) => <line key={`by ${column}`} x1={x(column)} y1="0" x2={x(column)} y2="100%" />)}
      {up.map((column) => <line key={`up ${column}`} x1={x(column)} y1="0" x2={x(at)} y2="50%" />)}
      {down.map((column) => <line key={`down ${column}`} x1={x(at)} y1="50%" x2={x(column)} y2="100%" />)}
      <circle cx={x(at)} cy="50%" r="3.5" data-merge={isMerge || undefined} />
    </svg>
  );
}

const CommitFacts = ({ commit: { author, at, refs } }: { commit: Commit }) => <span>{facts(...[moment(at), author, ...refs.map(shortName)].map((one) => `\u2068${one}\u2069`))}</span>;
