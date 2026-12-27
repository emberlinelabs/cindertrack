import type { Goal } from '../../protocol/goals.ts';
import { useKept } from '../frame/kept.ts';
import { Switch } from '../parts/switch.tsx';
import { megabytes, t } from '../words/words.ts';
import './ignored.css';

/** Whether what Git ignores goes into the project's folder when this goal lands. */
export const useBring = (goalId: string) => useKept(`bring ${goalId}`, false);

/** Files in the goal's own folder that Git ignores: they are in no commit, and nothing of them goes without a word. */
export function IgnoredFiles({ goal: { id, ignored } }: { goal: Goal }) {
  const [bring, setBring] = useBring(id);
  if (!ignored) return null;
  const { files, more, again } = ignored;
  if (files.length === 0 && again.length === 0) return null;
  const goes = again.map(({ path, bytes }) => (bytes === null ? path : `${path} (${megabytes(bytes)})`)).join(', ');
  return (
    <section className="ignored">
      <h3>{t('goal.ignored.head')}</h3>
      {files.length > 0 && (
        <>
          <ul>{files.map((file) => <li key={file}><bdi>{file}</bdi></li>)}</ul>
          {more > 0 && <p>{t('goal.ignored.more', { count: more })}</p>}
          <Switch label={t('goal.ignored.bring')} hint={t(bring ? 'goal.ignored.brings' : 'goal.ignored.stays')} on={bring} onChange={setBring} />
        </>
      )}
      {again.length > 0 && <p>{t('goal.ignored.again')} <bdi>{goes}</bdi></p>}
    </section>
  );
}
