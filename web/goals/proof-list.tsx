import { ChevronRight } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import type { Goal, Proof } from '../../protocol/goals.ts';
import { visible } from '../../protocol/visible.ts';
import type { StepAgent, StepShown } from '../../protocol/workflows.ts';
import { addressOfFile } from '../chat/uploads.ts';
import { Viewer } from '../chat/viewer.tsx';
import { useDevice } from '../frame/device.ts';
import { Button } from '../parts/button.tsx';
import { Code } from '../parts/code.tsx';
import { Mark } from '../parts/mark.tsx';
import { Notice } from '../parts/notice.tsx';
import { useSettings } from '../settings/ask.ts';
import { around, facts, lowerFirst, t } from '../words/words.ts';
import { HoldsLine, Loose, unheld } from './holds.tsx';
import { proofsShown, uncheckedOf, type Shown } from './facts.ts';
import { useNames } from './names.ts';
import { useGoalPage } from './use-goal-page.ts';

/** What whoever tried it saw: small, with what each shows under it, and large at a press. */
function Seen({ proof: { pictures = [], old } }: { proof: Proof }) {
  const [large, setLarge] = useState<number | null>(null);
  const [broken, setBroken] = useState<ReadonlySet<string>>(new Set());
  if (pictures.length === 0) return null;
  const all = pictures.map(({ path, name, caption }) => ({ path, src: addressOfFile(path), name, caption }));
  return (
    <section className="goal-seen" aria-label={t('goal.pictures')}>
      <div className="with-words">
        {all.map(({ path, src, name, caption = name }, at) => !broken.has(path) && (
          <button key={path} type="button" title={caption} onClick={() => setLarge(at)}>
            <img src={src} alt="" loading="lazy" decoding="async" onError={() => setBroken((known) => new Set([...known, path]))} />
            <small><bdi>{caption}</bdi></small>
          </button>
        ))}
      </div>
      {old && <p>{t('goal.proofOld')}</p>}
      {pictures.filter(({ path }) => broken.has(path)).map(({ path, name, caption = name }) => <p key={path}>{t('ask.pictureMissing', { path: caption })}</p>)}
      {large !== null && <Viewer pictures={all} first={large} onClose={() => setLarge(null)} />}
    </section>
  );
}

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

const marks = { done: 'passed', failed: 'failed', open: 'unchecked' } as const;
/** A step in the words of the page on which it was laid. */
function stepName({ kind, text, target = '', does = 'read', pictures, how, agents, shown, of }: StepShown, nameOf: (one: StepAgent) => string): ReactNode {
  switch (kind) {
    case 'run': return text ? <code>{visible(text)}</code> : t('settings.flow.does.run');
    case 'measure': return t('settings.flow.does.measure', { command: visible(text!), target });
    case 'check': return facts(...(agents?.map(nameOf) ?? [text ? `@${text}` : t('settings.flow.anyAgent')]), lowerFirst(t(`settings.flow.does.${does}`)), pictures && lowerFirst(t('settings.flow.pictures')), shown !== undefined && of !== undefined && t('settings.flow.shown', { shown, of }));
    case 'ask': return <bdi>{text}</bdi>;
    case 'decide': return t('settings.flow.decides', { command: visible(text!) });
    case 'land': return !how ? t('settings.flow.does.project') : how === 'alone' ? t('settings.flow.does.alone') : t(`settings.projects.how.${how}`);
  }
}

/** The way the goal takes through a workflow of the person's own: what is shown, and what is still to come. Its landing is what the button is for. */
function WayThrough({ goal: { workflow, state } }: { goal: Goal }) {
  const nameOf = useNames();
  if (!workflow) return null;
  return (
    <section className="goal-proofs">
      <h3><bdi>{workflow.name}</bdi></h3>
      <ul>
        {workflow.built && (
          <li>
            <div className="goal-proof">
              <Mark state={workflow.built.state === 'done' ? 'passed' : 'queued'} label={t(workflow.built.state === 'done' ? 'goal.isProven' : 'goal.notChecked')} />
              <span className="goal-proof-name">{facts(t('settings.flow.build'), ...workflow.built.agents.map(nameOf))}</span>
            </div>
          </li>
        )}
        {workflow.steps.map((step) => (
          <li key={step.id}>
            <div className="goal-proof">
              <Mark state={step.kind === 'land' && step.state === 'open' ? 'queued' : marks[step.state]} label={t(step.kind === 'land' ? 'settings.flow.lands' : step.state === 'done' ? 'goal.isProven' : step.state === 'failed' ? 'goal.isRed' : 'goal.notChecked')} />
              <span className="goal-proof-name">{stepName(step, nameOf)}</span>
              {step.kind === 'land' && step.how === 'alone' && step.state === 'open' && state !== 'ready' && <small>{t('settings.flow.aloneNote')}</small>}
              {step.goesOn && <small>{t('settings.flow.fails.saidOn')}</small>}
            </div>
          </li>
        ))}
      </ul>
    </section>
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
      <WayThrough goal={goal} />
      {part(t('goal.proof'), proofs.map((shown) => <ProofLine key={shown.proof.id} shown={shown} />), offers && <Offer goal={goal} command={offers} />, true)}
      {proofs.map(({ proof }) => <Seen key={proof.id} proof={proof} />)}
      {/* A sentence, not a figure. */}
      <section className="goal-proofs"><ul><HoldsLine holds={goal.holds} /></ul></section>
      <Loose goal={goal} />
      {part(t('goal.notChecked'), unchecked.map(({ key, words, isRed }) => (
        <li key={key}><div className="goal-proof"><Mark state={isRed ? 'failed' : 'unchecked'} label={t(isRed ? 'goal.isRed' : 'goal.notChecked')} /><span className="goal-proof-name">{words}</span></div></li>
      )))}
    </>
  );
}
