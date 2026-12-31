import { useEffect, useEffectEvent, useState, type ReactNode } from 'react';
import { AgentsSchema, type Agent } from '../../protocol/services.ts';
import type { ShellLine } from '../../protocol/shells.ts';
import { accountsIn } from '../chat/models.ts';
import { Piece } from '../frame/pieces.tsx';
import { putAnswer } from '../live/answers.ts';
import { ask } from '../live/ask.ts';
import { useMachines, wayOn } from '../live/machines.ts';
import { askCore } from '../panels/ask-core.ts';
import { Button } from '../parts/button.tsx';
import { Field } from '../parts/field.tsx';
import { Notice } from '../parts/notice.tsx';
import { t } from '../words/words.ts';
import './agent-sign-in.css';

/** `machine`: the other computer the agent is on; null for this one. */
export const lookAgain = async (id?: string, machine: string | null = null) =>
  putAnswer(wayOn(machine, '/api/agents'), await ask(AgentsSchema, wayOn(machine, '/api/agents/look-again'), { method: 'POST', body: { id } }));

/** So often the core is asked whether it is done: some of these commands never end by themselves. */
const pause = 4000;

/** A terminal of ours in the page, for a command of an agent's own. It goes when one leaves it. `look`: how it stands is asked again and again meanwhile. `foot`: what stands under it. `trouble`: why it did not begin; it stands behind the button. */
export function useTerminalHere({ says, look, onLeft, foot }: { says: string; look?: () => Promise<unknown>; onLeft?: () => void; foot?: ReactNode }) {
  const [shellId, setShellId] = useState<string | null>(null);
  const [trouble, setTrouble] = useState<string | null>(null);
  const asked = useEffectEvent(() => look?.().catch(() => {}));
  const left = useEffectEvent(() => onLeft?.());
  useEffect(() => {
    if (!shellId) return;
    const timer = setInterval(() => void asked(), pause);
    return () => {
      clearInterval(timer);
      askCore(`/api/shells/${shellId}?force=1`, { method: 'DELETE' }).catch(() => {});
      left();
    };
  }, [shellId]);
  return {
    isOpen: shellId !== null,
    /** Whether it runs. */
    async open(way: string, body?: object): Promise<boolean> {
      setTrouble(null);
      try {
        setShellId((await askCore<ShellLine>(way, { method: 'POST', ...(body && { body }) })).id);
        return true;
      } catch (error) {
        setTrouble((error as Error).message);
        return false;
      }
    },
    leave: () => setShellId(null),
    hush: () => setTrouble(null),
    terminal: shellId && <div className="agent-sign-in"><p>{says}</p><div><Piece is="OneShell" id={shellId} /></div>{foot}</div>,
    trouble: trouble && <Notice level="trouble" onClose={() => setTrouble(null)}>{trouble}</Notice>,
  };
}

/**
 * For an agent of another computer that waits there until the browser comes back to it. Here it comes back by itself, but the browser may be on a phone,
 * or the port of this computer in use: then the person brings the address at which it stopped.
 */
export function CameBack({ machine }: { machine: string }) {
  const waits = useMachines().find(({ id }) => id === machine)?.callback;
  const [address, setAddress] = useState('');
  const [wrong, setWrong] = useState<string>();
  if (!waits) return null;
  const hand = () => askCore(`/api/machines/${machine}`, { method: 'POST', body: { do: 'came-back', address } }).then(() => setAddress(''), (error: Error) => setWrong(error.message));
  return (
    <form onSubmit={(event) => { event.preventDefault(); void hand(); }}>
      <p>{t('settings.machineThere.cameBackWhy', { address: waits.address })}</p>
      <Field label={t('settings.machineThere.cameBack')} value={address} onChange={(next) => { setAddress(next); setWrong(undefined); }} wrong={wrong} />
      <Button label={t('settings.machineThere.handOver')} off={!address.trim()} onPress={hand} />
    </form>
  );
}

/** One press for a command of the agent: `isOver` once the agent says so, and the terminal goes with it. */
function useAgentCommand({ id, signedIn }: Agent, machine: string | null, { what, body, label, says, isOver }: { what: 'sign-in' | 'install'; body?: object; label: string; says: string; isOver: boolean }): { button: ReactNode; terminal: ReactNode; trouble: ReactNode } {
  const { isOpen, open, leave, terminal, trouble } = useTerminalHere({ says, look: () => lookAgain(id, machine), foot: machine && what === 'sign-in' && <CameBack machine={machine} /> });
  useEffect(() => { if (isOver) leave(); }, [isOver]);
  // One that never says whether it is signed in leaves it to the person when that is done.
  const out = what === 'sign-in' && signedIn === null ? t('shell.close') : t('frame.leaveIt');
  return {
    button: <Button kind={isOpen ? 'bare' : 'plain'} label={isOpen ? out : label} onPress={isOpen ? leave : async () => void (await open(wayOn(machine, `/api/agents/${encodeURIComponent(id)}/${what}`), body))} />,
    terminal,
    trouble,
  };
}

/** Signs an agent in where it is (`signInCommand`). */
export const useSignIn = (agent: Agent, machine: string | null = null) =>
  useAgentCommand(agent, machine, { what: 'sign-in', body: accountsIn(agent).length > 0 ? { account: agent.start.account } : undefined, label: t('frame.signInAgent'), says: t('frame.signInRuns', { agent: agent.label }), isOver: agent.signedIn === true });
/** Puts an agent on a computer (`installsHere`), by the command that stands before the person's eyes. */
export const useInstall = (agent: Agent, machine: string | null = null) =>
  useAgentCommand(agent, machine, { what: 'install', body: { command: agent.toDo?.command }, label: t(machine ? 'settings.machineThere.install' : 'settings.agent.install', { agent: agent.label }), says: t('settings.agent.installRuns', { agent: agent.label }), isOver: agent.installed });
