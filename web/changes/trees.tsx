import { Ellipsis, GitMerge, MessageSquarePlus, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { Branch, Loss, Removed } from '../../protocol/git.ts';
import { useDevice } from '../frame/device.ts';
import { useKept } from '../frame/kept.ts';
import { Own } from '../frame/own.tsx';
import { go } from '../frame/place.ts';
import { tell } from '../list/way-back.ts';
import { useLists } from '../live/use-store.ts';
import { askCore, wayTo } from '../panels/ask-core.ts';
import { Head, Nothing } from '../panels/head.tsx';
import { Button } from '../parts/button.tsx';
import { Dialog } from '../parts/dialog.tsx';
import { Menu, type MenuItem } from '../parts/menu.tsx';
import { Row } from '../parts/row.tsx';
import { facts, megabytes, moment, t } from '../words/words.ts';
import { useAnswer } from './answer.ts';
import type { MoreProps } from './more.tsx';
import { Stopped } from './stopped.tsx';
import { BringHome, canGo, CleanUp, isDone, nameOf, NewTree, type One } from './tree-acts.tsx';
import { halfDone, stopOf, type Stop } from './stuck.ts';
import './history.css';

/** The worktrees of the repository: who works in each, what it takes, and what is in it that is nowhere else. */
export function TreesPage({ of, wayOf, onView }: MoreProps) {
  // Each one is looked through for this, so not again at every change of a file.
  const { answer, error, again } = useAnswer<{ worktrees: One[] }>(of, wayOf('worktrees'), { watched: false });
  const branches = useAnswer<{ branches: Branch[] }>(of, wayOf('branches')).answer?.branches ?? [];
  const [asked, setAsked] = useState<{ tree: One; loss: Loss } | null>(null);
  const [stop, setStop] = useState<Stop | null>(null);
  const known = useLists().chats;
  /** What is open over the list. */
  const [doing, setDoing] = useState<{ is: 'new' | 'clean' } | { is: 'home'; tree: One } | null>(null);
  const [, setWhere] = useDevice<'project' | 'own' | 'there'>('where', 'project');
  const [, setFolder] = useKept<string | null>(`new folder ${of.projectId}`, null);
  const begin = (folder: string) => {
    setWhere('there');
    setFolder(folder);
    go({ view: 'new', projectId: of.projectId });
  };
  /** Does it and closes what was asked with; what stops it is said over the list. */
  async function act(work: () => Promise<unknown>, said: () => string, then?: () => unknown): Promise<void> {
    setStop(null);
    setDoing(null);
    try {
      await work();
      tell(said);
    } catch (thrown) {
      setStop(stopOf(thrown));
      then = undefined;
    }
    await (then ? then() : again());
  }

  async function remove(tree: One, agreed?: string, keepsBranch?: boolean): Promise<void> {
    setStop(null);
    const helper = tree.chats.find((chat) => !chat.isAway && chat.isEndedHelper);
    // What a helper left behind is taken away by whoever made it, who has to know that it is gone.
    const way = helper ? `/api/helpers/${encodeURIComponent(helper.id)}/remove-folder` : wayTo({ projectId: of.projectId }, 'git/worktrees/remove', { folder: tree.folder });
    try {
      const done = await askCore<Removed>(way, { method: 'POST', body: { agreed, ...(keepsBranch && { keepsBranch }) } });
      if (!done.gone) return setAsked({ tree, loss: done.loss });
      tell(() => (done.branch ? t('change.treeGone', { name: nameOf(tree.folder), branch: done.branch.name }) : t('change.treeGoneOnly', { name: nameOf(tree.folder) })));
    } catch (thrown) {
      setStop(stopOf(thrown));
    }
    await again();
  }
  const all = answer?.worktrees ?? [];
  const main = all.find((tree) => tree.main);
  const done = all.filter(isDone);
  return (
    <div className="panel-page git-page">
      {doing?.is !== 'new' && <Head><Button label={t('tree.begin')} onPress={() => setDoing({ is: 'new' })} /></Head>}
      {doing?.is === 'new' && <NewTree from={main?.branch ?? null} onClose={() => setDoing(null)} branches={branches} onMake={(order, andChat) => {
        let folder = '';
        return act(async () => { ({ folder } = await askCore<{ folder: string }>(wayTo({ projectId: of.projectId }, 'git/worktrees/make'), { method: 'POST', body: order })); }, () => t('tree.made', { branch: order.branch }), andChat ? () => begin(folder) : undefined);
      }} />}
      {stop && <Stopped stop={stop} chatId={of.chatId} onClose={() => setStop(null)} />}
      {error && <Nothing name={t('change.cannotRead')} act={<Button label={t('state.tryAgain')} onPress={again} />}>{stopOf(error).text}</Nothing>}
      {all.length > 1 && <Own is="OverlapCard" of={of} wayOf={wayOf} trees={all} />}
      <ul className="git-rows">
        {all.map((tree) => {
          const living = tree.chats.filter((chat) => !chat.isAway);
          const mayGo = canGo(tree);
          const items: (MenuItem | 'line')[] = [
            ...(tree.missing || tree.branch === null ? [] : [{ label: t('tree.chatHere'), icon: MessageSquarePlus, onPress: () => begin(tree.folder) }]),
            ...(main?.branch && tree.branch !== main.branch && tree.goals.length === 0 ? [{ label: t('tree.homeTo', { into: main.branch }), icon: GitMerge, onPress: () => setDoing({ is: 'home', tree }) }] : []),
            ...(mayGo ? ['line' as const, { label: t('change.removeTree'), icon: Trash2, danger: true, onPress: () => void remove(tree) }] : []),
          ];
          const who = [...tree.goals, ...living.map(({ title }) => title)];
          const open = living.find(({ id }) => known.some((chat) => chat.id === id));
          const about = facts(
            who.length > 0 && `\u2068${facts(...who.slice(0, 3))}${who.length > 3 ? '…' : ''}\u2069`,
            tree.main && t('change.treeMain'), tree.branch ?? t('change.noBranchShort'), tree.missing ? t('change.treeMissing') : tree.changed === null ? null : tree.changed > 0 ? t('change.uncommitted', { count: tree.changed }) : t('change.treeClean'),
            tree.locked && t('tree.locked'), tree.at !== null && moment(tree.at), Boolean(tree.port) && t('tree.port', { port: String(tree.port) }),
          );
          return (
            <li key={tree.folder} className="tree" title={tree.folder}>
              <Row
                name={nameOf(tree.folder)} onPress={open ? () => go({ view: 'changes', chatId: open.id }) : undefined}
                under={<span>{about}</span>}
                end={<>{!tree.missing && <Size way={wayTo({ projectId: of.projectId }, 'git/worktrees/size', { folder: tree.folder })} />}{!tree.main && items.length > 0 && <Menu button={<Button kind="bare" icon={Ellipsis} hint={t('tree.more', { name: nameOf(tree.folder) })} />} items={items} />}</>}
              />
            </li>
          );
        })}
        {done.length > 1 && <li className="more"><Button label={t('tree.clean', { count: done.length })} onPress={() => setDoing({ is: 'clean' })} /></li>}
      </ul>
      {doing?.is === 'home' && (
        <BringHome
          key={doing.tree.folder} projectId={of.projectId} tree={doing.tree} onClose={() => setDoing(null)}
          onBring={(order, isRemoved) => act(() => askCore(wayTo({ projectId: of.projectId }, 'git/worktrees/home', { folder: doing.tree.folder }), { method: 'POST', body: order }), () => t('tree.broughtHome', { branch: doing.tree.branch!, into: order.into }), isRemoved ? () => remove(doing.tree) : undefined)}
        />
      )}
      {doing?.is === 'clean' && <CleanUp projectId={of.projectId} trees={done} onClose={() => setDoing(null)} onDone={async (gone, failed) => {
        await act(async () => { if (failed) throw failed; }, () => t('tree.cleaned', { count: gone }));
        if (failed && gone > 0) tell(() => t('tree.cleaned', { count: gone }));
      }} />}
      {asked && <LossDialog key={asked.tree.folder} {...asked} onClose={() => setAsked(null)} onAgree={(keepsBranch) => { setAsked(null); return remove(asked.tree, asked.loss.token, keepsBranch); }} />}
    </div>
  );
}

const some = (all: string[]) => `${facts(...all.slice(0, 8))}${all.length > 8 ? '…' : ''}`;

/** What goes with a worktree. `locked`: Git was told to keep it, and it stays whatever is said here. */
function LossDialog({ tree, loss, onClose, onAgree }: { tree: One; loss: Loss; onClose: () => void; onAgree: (keepsBranch?: boolean) => Promise<void> }) {
  const { files, commits, repositories, running, busy, locked } = loss;
  const isNothing = files.length + commits.length + repositories.length + running.length === 0 && busy === null;
  return (
    <Dialog
      name={t('change.removeAsk', { name: nameOf(tree.folder) })} open onClose={onClose}
      answers={<><Button label={t('panel.no')} onPress={onClose} />{/* What a helper left goes as a whole. */ !locked && tree.branch && !tree.chats.some((chat) => !chat.isAway) && <Button label={t('tree.removeOnly')} onPress={() => onAgree(true)} />}{!locked && <Button label={t('change.removeAnyway')} onPress={() => onAgree()} />}</>}
    >
      {locked && <p>{t('change.loss.locked')}</p>}
      {files.length > 0 && <p>{t('change.loss.files', { count: files.length, files: some(files) })}</p>}
      {commits.length > 0 && <p>{t('change.loss.commits', { count: commits.length, titles: some(commits.map(({ title }) => title)) })}</p>}
      {repositories.length > 0 && <p>{t('change.loss.repositories', { files: some(repositories) })}</p>}
      {running.length > 0 && <p>{t('change.loss.running', { names: some([...new Set(running.map(({ name }) => name))]) })}</p>}
      {busy !== null && <p>{halfDone(busy)}</p>}
      {isNothing && !locked && <p>{t('change.loss.notLanded')}</p>}
      {tree.branch && !locked && <p>{t('change.loss.branch', { branch: tree.branch })}</p>}
    </Dialog>
  );
}

function Size({ way }: { way: string }) {
  const [bytes, setBytes] = useState<number | null>(null);
  useEffect(() => {
    const over = new AbortController();
    askCore<{ bytes: number | null }>(way, { signal: over.signal }).then((answer) => setBytes(answer.bytes), () => {});
    return () => over.abort();
  }, [way]);
  return bytes === null ? null : <span>{megabytes(bytes)}</span>;
}
