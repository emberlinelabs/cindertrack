import { ChevronDown } from 'lucide-react';
import { useState } from 'react';
import type { Goal } from '../../protocol/goals.ts';
import { useKept } from '../frame/kept.ts';
import { Switch } from '../parts/switch.tsx';
import { facts, t } from '../words/words.ts';
import { Difference, FileName } from './changes.tsx';
import './apart.css';

type Apart = Goal['apart'][number];

/** What the person said should go along, as it was then: a file that has changed since is a new question. */
export function useAlso(goalId: string, apart: Apart[]) {
  const [kept, setKept] = useKept<{ path: string; mark: string }[]>(`also ${goalId}`, []);
  const also = kept.filter(({ path, mark }) => apart.some((file) => file.path === path && file.mark === mark && !file.late));
  const set = ({ path, mark }: Apart, on: boolean) => setKept([...also.filter((file) => file.path !== path), ...(on ? [{ path, mark }] : [])]);
  return { also, set };
}

function why({ by, before, committed }: Apart): string {
  const chats = facts(...by.map((name) => `“${name}”`));
  const reasons = [chats && t('goal.apart.by', { chats }), before && t('goal.apart.before'), committed && t('goal.apart.committed')].filter(Boolean);
  // Each on a line of its own: what ends a sentence is another sign in every language.
  return reasons.join('\n') || t('goal.apart.unseen');
}

/** What is different in it is asked for only once somebody opens it. */
function ApartFile({ goalId, file }: { goalId: string; file: Apart }) {
  const [isOpen, setOpen] = useState(false);
  return (
    <details className="goal-file" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary><ChevronDown className="small" /><FileName file={file} /></summary>
      {isOpen && <Difference goalId={goalId} path={file.path} stamp={file.mark} />}
    </details>
  );
}

/** Files that differ in the person's own folder and are not surely this goal's. Each can be looked at, and goes along only if they say so. */
export function ApartFiles({ goal: { id, apart, state, landing } }: { goal: Goal }) {
  const { also, set } = useAlso(id, apart);
  if (state !== 'ready' || apart.length === 0) return null;
  // With a commit alone, what is committed already is done with.
  const cannot = (file: Apart) => (file.late ? t('goal.apart.late') : file.committed && (landing.how === 'commit' || (landing.how === 'merge' && !landing.into)) ? t('goal.apart.there') : undefined);
  return (
    <section className="goal-files apart">
      <h3>{t('goal.apart.head', { count: apart.length })}</h3>
      <ul>
        {apart.map((file) => (
          <li key={file.path}>
            <ApartFile goalId={id} file={file} />
            <Switch label={t('goal.apart.take', { file: file.path.slice(file.path.lastIndexOf('/') + 1) })} hint={why(file)} on={also.some(({ path }) => path === file.path)} off={cannot(file)} onChange={(on) => set(file, on)} />
          </li>
        ))}
      </ul>
    </section>
  );
}
