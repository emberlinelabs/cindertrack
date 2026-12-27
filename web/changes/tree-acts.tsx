import { GitBranch } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { Branch, Lodgers, Removed, Tree, TreeHome } from '../../protocol/git.ts';
import { askCore, wayTo } from '../panels/ask-core.ts';
import { Button } from '../parts/button.tsx';
import { Dialog } from '../parts/dialog.tsx';
import { Field } from '../parts/field.tsx';
import { Menu } from '../parts/menu.tsx';
import { Switch } from '../parts/switch.tsx';
import { facts, t } from '../words/words.ts';
import './tree-acts.css';

export type One = Tree & Lodgers;
export const nameOf = (folder: string) => folder.split('/').at(-1)!;

/** Someone works there: a goal, or a chat that is not put away. What a helper left behind can go. */
export const isLivedIn = ({ goals, chats }: One) => {
  const living = chats.filter((chat) => !chat.isAway);
  return goals.length > 0 || living.some((chat) => !chat.isEndedHelper) || living.length > 1;
};
export const canGo = (tree: One) => !tree.main && !tree.missing && !tree.locked && tree.branch !== null && !isLivedIn(tree);
/** Nothing is in it that is not in the base too. */
export const isDone = (tree: One) => canGo(tree) && tree.landed === true && tree.changed === 0 && !tree.chats.some((chat) => !chat.isAway);

interface NewTreeProps {
  /** What the project has checked out: there a new branch begins, unless another one is chosen. */
  from: string | null;
  branches: Branch[];
  onMake: (order: { branch: string; from?: string }, andChat: boolean) => Promise<void>;
  onClose: () => void;
}

/** Asks for the branch: one that is there is opened, another one is made. */
export function NewTree({ from, branches, onMake, onClose }: NewTreeProps) {
  const [branch, setBranch] = useState('');
  const [base, setBase] = useState<Branch | null>(null);
  const nameOfBase = base ? (base.remote ? `${base.remote}/${base.name}` : base.name) : (from ?? t('change.noBranchShort'));
  const make = (andChat = false) => (branch.trim() ? onMake({ branch: branch.trim(), ...(base && { from: base.ref }) }, andChat) : undefined);
  const isThere = branches.some(({ name }) => name === branch.trim());
  return (
    <form className="tree-form" aria-label={t('tree.new')} onSubmit={(event) => { event.preventDefault(); void make(); }} onKeyDown={(event) => { if (event.key === 'Escape') { event.stopPropagation(); onClose(); } }}>
      <Field label={t('tree.branch')} value={branch} onChange={(text) => setBranch(text.replaceAll(' ', '-'))} />
      <small>{t('tree.branchNote', { from: nameOfBase })}</small>
      {!isThere && branches.length > 0 && (
        <Menu
          button={<Button kind="bare" icon={GitBranch} label={nameOfBase} name={`${t('tree.fromWhich')}: ${nameOfBase}`} opens />} find={branches.length > 10}
          items={branches.map((one) => ({ label: one.name, ...(one.remote && { fact: one.remote }), on: base ? base.ref === one.ref : one.remote === null && one.name === from, onPress: () => setBase(one) }))}
        />
      )}
      <div>
        <Button label={t('tree.make')} off={!branch.trim()} onPress={() => make()} />
        <Button label={t('tree.makeAndChat')} off={!branch.trim()} onPress={() => make(true)} />
        <Button kind="bare" label={t('panel.no')} onPress={onClose} />
      </div>
    </form>
  );
}

/** Brings what is in a worktree to the branch of the main checkout, with all its commits or as one. */
export function BringHome({ projectId, tree, onBring, onClose }: { projectId: string; tree: One; onBring: (order: Pick<TreeHome, 'commit' | 'into' | 'message'> & { how: 'merge' | 'squash' }, isRemoved: boolean) => Promise<void>; onClose: () => void }) {
  const [home, setHome] = useState<TreeHome | null>(null);
  const [trouble, setTrouble] = useState('');
  const [message, setMessage] = useState('');
  const [isRemoved, setRemoved] = useState(false);
  useEffect(() => {
    askCore<TreeHome>(wayTo({ projectId }, 'git/worktrees/home', { folder: tree.folder })).then((answer) => {
      setHome(answer);
      setMessage(answer.message);
    }, (error) => setTrouble((error as Error).message));
  }, [projectId, tree.folder]);
  const isFree = home !== null && home.commits > 0 && home.conflicts.length === 0 && home.open.length === 0;
  const bring = (how: 'merge' | 'squash') => onBring({ how, commit: home!.commit, into: home!.into, message: message.trim() }, isRemoved);
  const some = (all: string[]) => `${facts(...all.slice(0, 6))}${all.length > 6 ? '…' : ''}`;
  return (
    <Dialog
      name={home ? t('tree.homeAsk', { branch: home.branch, into: home.into }) : t('tree.home')} open onClose={onClose}
      answers={<>
        <Button label={t('panel.no')} onPress={onClose} />
        {isFree && home.commits > 1 && <Button label={t('change.way.squash')} off={!message.trim()} onPress={() => bring('squash')} />}
        {isFree && <Button label={t(home.commits > 1 ? 'change.way.merge' : 'change.request.merge')} onPress={() => bring('merge')} />}
      </>}
    >
      {trouble && <p role="alert">{trouble}</p>}
      {!home && !trouble && <p role="status">{t('change.reading')}</p>}
      {home?.commits === 0 && <p>{t('tree.nothingToBring', { into: home.into })}</p>}
      {home && home.open.length > 0 && <p>{t('tree.openFiles', { files: some(home.open) })}</p>}
      {home && home.conflicts.length > 0 && <p>{t('tree.conflicts', { into: home.into, files: some(home.conflicts) })}</p>}
      {isFree && <p>{t('tree.brings', { count: home.commits })}</p>}
      {isFree && home.commits > 1 && <textarea className="tree-message" rows={4} value={message} aria-label={t('tree.oneMessage')} onChange={(event) => setMessage(event.target.value)} />}
      {isFree && canGo(tree) && <Switch label={t('tree.removeAfter')} on={isRemoved} onChange={setRemoved} />}
    </Dialog>
  );
}

/** Takes away all that hold nothing of their own, after one question. What would lose anything after all stays. */
export function CleanUp({ projectId, trees, onDone, onClose }: { projectId: string; trees: One[]; /** `failed`: what stopped the first that did not go; the others were tried all the same. */ onDone: (gone: number, failed: unknown) => Promise<void>; onClose: () => void }) {
  const clean = async () => {
    let gone = 0;
    let failed: unknown = null;
    // One after the other: they share one repository.
    for (const { folder } of trees) {
      try {
        if ((await askCore<Removed>(wayTo({ projectId }, 'git/worktrees/remove', { folder }), { method: 'POST', body: {} })).gone) gone++;
      } catch (error) {
        failed ??= error;
      }
    }
    await onDone(gone, failed);
  };
  return (
    <Dialog name={t('tree.cleanAsk', { count: trees.length })} open onClose={onClose} answers={<><Button label={t('panel.no')} onPress={onClose} /><Button label={t('tree.cleanNow')} onPress={clean} /></>}>
      <p>{t('tree.cleanWhy')}</p>
      <ul className="tree-names">{trees.map((tree) => <li key={tree.folder}><bdi>{nameOf(tree.folder)}</bdi></li>)}</ul>
    </Dialog>
  );
}
