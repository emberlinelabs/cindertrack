import type { Commit } from '../../protocol/git.ts';
import { Own, useOwn } from '../frame/own.tsx';
import { Choice } from '../parts/choice.tsx';
import { t } from '../words/words.ts';
import { AsidePage } from './aside.tsx';
import { BranchesPage } from './branches.tsx';
import type { useGitWay } from './changes-here.ts';
import { HistoryPage } from './history.tsx';
import { PullPage } from './pull-page.tsx';
import { PullsPage } from './pulls.tsx';
import { TreesPage } from './trees.tsx';
import './more.css';

/**
 * What can be looked at beside the changes. `of`: a branch by its full name, without it the one that is checked out. `commit`: this one stands open.
 * `toCompare`: a branch is chosen there to see the changes against it.
 */
export type View = { is: 'history'; of?: string; commit?: Commit } | { is: 'branches'; toCompare?: boolean } | { is: 'aside' | 'trees' | 'pulls' | 'turns' } | { is: 'pull'; number: number };

export interface MoreProps {
  of: { projectId: string; chatId: string };
  wayOf: ReturnType<typeof useGitWay>;
  onView: (view: View | null) => void;
}

const tabs = ['changes', 'turns', 'history', 'branches', 'trees', 'pulls'] as const;

/** Where a view stands in the row: what is opened from a list belongs to that list. */
function tabOf(view: View | null): (typeof tabs)[number] {
  if (view === null || view.is === 'aside' || (view.is === 'branches' && view.toCompare)) return 'changes';
  if (view.is === 'pull') return 'pulls';
  return view.is === 'history' && view.of !== undefined ? 'branches' : view.is;
}

/** The changes and all else that Git holds of the project, one beside the other. */
export function Views({ view, onView }: { view: View | null; onView: (view: View | null) => void }) {
  const hasTurns = useOwn('TurnsPage');
  const names = { changes: t('frame.changes'), turns: t('stats.figures.turns'), history: t('change.commits'), branches: t('change.branches'), trees: t('change.worktrees'), pulls: t('pull.short') };
  return (
    <div className="git-views">
      <Choice name={t('change.sourceControl')} look="pills" value={tabOf(view)} options={tabs.filter((value) => value !== 'turns' || hasTurns).map((value) => ({ value, label: names[value] }))} onChange={(is) => onView(is === 'changes' ? null : { is })} />
    </div>
  );
}

export function More({ view, onCompare, ...all }: MoreProps & { view: View; onCompare: (ref: string) => void }) {
  switch (view.is) {
    case 'history': return <HistoryPage key={`${view.of} ${view.commit?.id}`} {...all} branch={view.of} commit={view.commit} />;
    case 'branches': return <BranchesPage key={String(view.toCompare)} {...all} toCompare={view.toCompare} onCompare={onCompare} />;
    case 'trees': return <TreesPage {...all} />;
    case 'pulls': return <PullsPage {...all} />;
    case 'pull': return <PullPage key={view.number} {...all} number={view.number} />;
    case 'turns': return <Own is="TurnsPage" chatId={all.of.chatId} />;
    case 'aside': return <AsidePage {...all} />;
  }
}
