import { ChevronRight } from 'lucide-react';
import type { ReactNode } from 'react';
import type { Goal } from '../../protocol/goals.ts';
import { visible } from '../../protocol/visible.ts';
import { useDevice } from '../frame/device.ts';
import { Button } from '../parts/button.tsx';
import { Code } from '../parts/code.tsx';
import { Mark } from '../parts/mark.tsx';
import { Notice } from '../parts/notice.tsx';
import { useSettings } from '../settings/ask.ts';
import { around, t } from '../words/words.ts';
import { HoldsLine, Loose, unheld } from './holds.tsx';
import { proofsShown, uncheckedOf, type Shown } from './facts.ts';
import { useNames } from './names.ts';
import { useGoalPage } from './use-goal-page.ts';

function ProofLine({ shown: { proof, result, about, before } }: { shown: Shown }) {
  const { ok, old, command, text } = proof;
  const line = (
    <>
      <Mark state={old ? 'unchecked' : ok ? 'passed' : 'failed'} label={t(old ? 'goal.isOld' : ok ? 'goal.isProven' : 'goal.isRed')} />
      <span className="goal-proof-name">{result}</span>
      {about && <span className="goal-proof-about" title={about}>{about === command ? <code>{visible(command)}</code> : <bdi>{about}</bdi>}</span>}
      {before && <small>{t('goal.before', { value: before })}</small>}
      {old && <small>{t('goal.proofOld')}</small>}
    </>
  );
  // What was printed is there for whoever doubts it.
  if (!command && !text) return <li><div className="goal-proof">{line}</div></li>;
  return (
    <li>
      <details>
        <summary className="goal-proof">{line}<ChevronRight className="small" /></summary>
        {command && <p className="goal-proof-command"><code>{visible(command)}</code></p>}
        {text && (command ? <Code text={text} /> : <p className="goal-proof-words"><bdi>{text}</bdi></p>)}
      </details>
    </li>
  );
}

/** A command in a sentence of ours, in the letters of code. */
function Said({ words, command }: { words: 'goal.redRun' | 'goal.offer'; command: string }) {
  const [before, after] = around(words, 'command');
  return <>{before}<code>{visible(command)}</code>{after}</>;
}

/** The project has set no command that tests it, and this is plainly the one: one yes, for every goal to come. */
function Offer({ goal: { id, projectId }, command }: { goal: Goal; command: string }) {
  const { trouble, change } = useSettings(projectId);
  const { again } = useGoalPage(id);
  const [isPassed, setPassed] = useDevice(`tests-passed.${projectId}`, false);
  if (isPassed) return null;
  return (
    <div className="goal-offer">
      <p><Said words="goal.offer" command={command} /></p>
      <Button label={t('goal.offerYes')} onPress={async () => { if (await change({ set: { tests: command } })) again(); }} />
      <Button kind="bare" label={t('goal.offerNo')} onPress={() => setPassed(true)} />
      {trouble && <Notice level="trouble">{trouble}</Notice>}
    </div>
  );
}

/** What the core has seen for itself, and beside it, as large, what nobody has looked at or what was red. */
export function ProofList({ goal }: { goal: Goal }) {
  const nameOf = useNames();
  const proofs = proofsShown(goal, nameOf);
  const { red = [], offers } = goal;
  const unchecked = [...red.map((command) => ({ key: command, words: <Said words="goal.redRun" command={command} />, isRed: true })), ...[...uncheckedOf(goal), unheld(goal)].filter((text) => text !== null).map((text) => ({ key: text, words: <bdi>{text}</bdi>, isRed: false }))];
  const part = (name: string, list: ReactNode[], more?: ReactNode, isProven = false) => list.length > 0 && <section className="goal-proofs" data-proven={isProven || undefined}><h3>{name}</h3><ul>{list}</ul>{more}</section>;
  return (
    <>
      {part(t('goal.proof'), proofs.map((shown) => <ProofLine key={shown.proof.id} shown={shown} />), offers && <Offer goal={goal} command={offers} />, true)}
      {/* A sentence, not a figure. */}
      <section className="goal-proofs"><ul><HoldsLine holds={goal.holds} /></ul></section>
      <Loose goal={goal} />
      {part(t('goal.notChecked'), unchecked.map(({ key, words, isRed }) => (
        <li key={key}><div className="goal-proof"><Mark state={isRed ? 'failed' : 'unchecked'} label={t(isRed ? 'goal.isRed' : 'goal.notChecked')} /><span className="goal-proof-name">{words}</span></div></li>
      )))}
    </>
  );
}
