import type { Committer, Goal } from '../../protocol/goals.ts';
import type { MenuItem } from '../parts/menu.tsx';
import { useSettings } from '../settings/ask.ts';
import { t } from '../words/words.ts';
import { useNames } from './names.ts';

/**
 * Who commits what a press lands: said over the button in every state, and chosen in the menu at it, for the whole project. `more`: files that the
 * person takes along besides. Null: all of it is committed, so there is nothing to say or to choose.
 */
export function useCommitter(of: { projectId: string; adapter: string } | undefined, lands: Goal['lands'], more = 0): { by: Committer; says: string; items: MenuItem[] | null } | null {
  const { answer, change } = useSettings(of?.projectId ?? null);
  const agent = useNames()({ adapter: of?.adapter ?? '', model: null });
  const its = lands?.commits;
  if (!its) return null;
  const by = its.agent && answer ? (answer.values.landing.commits ?? 'agent') : its.by;
  const what = { count: its.files + more, agent };
  const does = by === 'app' ? t('goal.appWill', what) : t('goal.agentWill', what);
  const item = (who: Committer, label: string, about: string): MenuItem => ({ label, about, on: by === who, onPress: () => change(({ landing }) => ({ set: { landing: { ...landing, commits: who } } })) });
  return {
    by,
    says: !its.then ? does : by === 'app' ? `${does} ${its.then}` : `${does} ${t('goal.thenApp', { then: its.then })}`,
    items: its.agent ? [item('app', t('goal.appCommits'), t('goal.appCommitsAbout')), item('agent', t('goal.agentCommits', { agent }), t('goal.agentCommitsAbout'))] : null,
  };
}
