import { useEffect, useId, useRef, useState, type ReactNode } from 'react';

import type { Brought } from '../../protocol/trust.ts';
import { visible } from '../../protocol/visible.ts';
import { answersChanged } from '../live/answers.ts';
import type { FilesOf } from '../live/looks.ts';
import { Button } from '../parts/button.tsx';
import { Fold } from '../parts/fold.tsx';
import { guard, useWhole } from '../parts/whole.ts';
import { list, t } from '../words/words.ts';
import { answerTrust, useTrust } from './trust.ts';
import './ask-card.css';
import './trust-card.css';

/** One thing that several agents would start is one thing to a person, and so are hooks of Git with the same words in one folder, as husky writes them. */
interface Shown extends Omit<Brought, 'id' | 'agent' | 'name'> { names: string[]; agents: string[] }
function shownOf(brought: readonly Brought[]): Shown[] {
  const all = new Map<string, Shown>();
  for (const { id: _, agent, name, ...one } of brought) {
    const isHook = one.kind === 'git' && one.file.endsWith(`/${name}`);
    const its = isHook ? { ...one, file: one.file.slice(0, -name.length - 1) } : one;
    const key = JSON.stringify([its, isHook || name]);
    const known = all.get(key) ?? { ...its, names: [], agents: [] };
    const and = (list: string[], more: string | null) => (more && !list.includes(more) ? [...list, more] : list);
    all.set(key, { ...known, names: and(known.names, name), agents: and(known.agents, agent) });
  }
  return [...all.values()];
}

/** "2 hooks of Claude Code, 1 tool server and 3 quick commands". */
function summaryOf(shown: Shown[]): string {
  const kindOf = ({ kind, step }: Shown) => (step ? 'step' : kind);
  const groups = Map.groupBy(shown, (one) => `${kindOf(one)} ${list(one.agents)}`);
  return list([...groups.values()].map((its) => t(`trust.count.${kindOf(its[0]!)}`, { count: its.reduce((sum, { names }) => sum + names.length, 0), agent: list(its[0]!.agents) })));
}

/** The one question of a project. It stands over the message box, which goes on working: until there is an answer nothing of this is used. */
export function TrustCard({ of, isReviewing = false, onDone }: { of: FilesOf; isReviewing?: boolean; onDone?: () => void }): ReactNode {
  const trust = useTrust(of);
  const [isOpen, setOpen] = useState(false);
  const [trouble, setTrouble] = useState<string | null>(null);
  const heading = useId();
  const card = useRef<HTMLElement>(null);
  const { mayAgree, more, tell } = useWhole(card);
  const openedAt = useRef(-guard);
  // The button says what it leaves unseen as soon as the list stands there, or is another one.
  useEffect(() => tell(), [isOpen, trust?.brought]);
  if (!trust || trust.state === 'none' || (trust.state !== 'open' && !isReviewing)) return null;
  const shown = shownOf(trust.brought);
  const answer = async (yes: boolean): Promise<void> => {
    setTrouble(null);
    await answerTrust(of, trust.brought.map(({ id }) => id), yes).then(onDone, (error: Error) => {
      setTrouble(t('box.notDone', { reason: error.message }));
      answersChanged(['projects']);
    });
  };
  const agree = (): Promise<void> | void => {
    if (!isOpen) {
      openedAt.current = performance.now();
      return setOpen(true);
    }
    if (performance.now() - openedAt.current >= guard && mayAgree()) return answer(true);
  };
  return (
    <section ref={card} className="ask-card trust-card" aria-labelledby={heading}>
      <header><h2 id={heading}>{t('trust.head')}</h2></header>
      <p className="asked">{summaryOf(shown)}</p>
      <p>{t('trust.why')}</p>
      <Fold name={t('trust.see')} open={isOpen} onOpen={setOpen}>
        <ul className="brought" tabIndex={0} aria-label={t('trust.see')}>
          {shown.map(({ kind, names, runs, file, agents, step }) => (
            <li key={`${kind} ${names[0]} ${runs} ${file}`}>
              <span><bdi>{step ? t(`settings.projects.${step}`) : list(names.map((name) => visible(name, true)))}</bdi> <small><bdi>{visible(file, true)}</bdi>{agents.length > 0 && <> · <bdi>{list(agents)}</bdi></>}</small></span>
              <pre dir="ltr"><code>{visible(runs)}</code></pre>
            </li>
          ))}
        </ul>
      </Fold>
      {more > 0 && <p role="status">{t('ask.below', { count: more })}</p>}
      {trouble && <p className="trouble" role="alert">{trouble}</p>}
      <div className="answers">
        <Button label={t('trust.no')} onPress={() => answer(false)} />
        <Button label={!isOpen ? t('trust.look') : more > 0 ? t('trust.unseen') : t('trust.yes')} onPress={agree} />
      </div>
    </section>
  );
}
