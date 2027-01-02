import { ArrowRight } from 'lucide-react';
import type { ReactNode } from 'react';
import type { Goal } from '../../protocol/goals.ts';
import { placeOfChat } from '../crew/where.ts';
import { addressOf } from '../frame/place.ts';
import { goneFor } from '../list/times.ts';
import { useChat } from '../live/use-store.ts';
import { Logo } from '../parts/logo.tsx';
import { Mark } from '../parts/mark.tsx';
import { Pane } from '../parts/pane.tsx';
import { t, upperFirst } from '../words/words.ts';
import { proofsShown, type Shown } from './facts.ts';
import { useNames } from './names.ts';
import './goal-loop.css';

export interface GoalLoopProps { goal: Goal }
const roundsOf = ({ round, rounds = [round] }: Goal['turns'][number]) => rounds;

/** The way of a goal from hand to hand, round by round: who had it, and what the tests and each review said before it went on or back. */
export function GoalLoop({ goal }: GoalLoopProps) {
  const nameOf = useNames();
  const rounds = [...new Set([...goal.turns.flatMap(roundsOf), ...goal.proofs.map(({ round }) => round), goal.round])].sort((a, b) => a - b);
  // Of a single one the proofs and the agents stand below anyway.
  if (rounds.length < 2) return null;
  return (
    <div className="goal-loop">
      <Pane name={t('loop.name')}>
        <ol>
          {rounds.map((round) => {
            const turns = goal.turns.filter((turn) => roundsOf(turn).includes(round));
            const proofs = proofsShown({ ...goal, round }, nameOf);
            const ofTurn = (chatId: string) => proofs.find(({ proof }) => proof.chatId === chatId && (proof.kind === 'read' || proof.kind === 'tried'));
            const isNow = round === goal.round && goal.state === 'working';
            return (
              <li key={round} data-round={round} data-now={isNow || undefined}>
                <b>{t('goal.round', { round })}</b>
                <ul>
                  {turns.filter(({ role }) => role === 'maker').map((turn) => <Hand key={turn.chatId} turn={turn} />)}
                  {proofs.filter(({ proof }) => !turns.some(({ chatId, role }) => role !== 'maker' && chatId === proof.chatId && ofTurn(chatId)?.proof === proof)).map((shown) => <Step key={shown.proof.id}><Result shown={shown} isWhole /></Step>)}
                  {turns.filter(({ role }) => role !== 'maker').map((turn) => <Hand key={turn.chatId} turn={turn} result={ofTurn(turn.chatId)} />)}
                  {isNow && <Step><Mark state="working" /><span>{upperFirst(t('crew.works'))}</span></Step>}
                </ul>
              </li>
            );
          })}
        </ol>
      </Pane>
    </div>
  );
}

const Step = ({ children }: { children: ReactNode }) => <li><ArrowRight className="small" aria-hidden /><span className="step">{children}</span></li>;

const Result = ({ shown: { proof, name, result }, isWhole }: { shown: Shown; isWhole?: boolean }) => (
  <><Mark state={proof.old ? 'unchecked' : proof.ok ? 'passed' : 'failed'} label={t(proof.old ? 'goal.isOld' : proof.ok ? 'goal.isProven' : 'goal.isRed')} /><span>{isWhole ? name : result}</span></>
);

function Hand({ turn, result }: { turn: Goal['turns'][number]; result?: Shown | undefined }) {
  const chat = useChat(turn.chatId);
  const who = t(`goal.did.${turn.role}`, { agent: useNames()(turn) });
  return (
    <Step>
      <Logo of={turn.adapter} />
      {chat ? <a href={addressOf(placeOfChat(chat))}>{who}</a> : <span>{who}</span>}
      {roundsOf(turn).length === 1 && <small>{goneFor(turn.took)}</small>}
      {result && <Result shown={result} />}
    </Step>
  );
}
