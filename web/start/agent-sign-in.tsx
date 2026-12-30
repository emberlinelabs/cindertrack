import { useEffect, useEffectEvent, useState, type ReactNode } from 'react';
import { AgentsSchema, type Agent } from '../../protocol/services.ts';
import type { ShellLine } from '../../protocol/shells.ts';
import { Piece } from '../frame/pieces.tsx';
import { putAnswer } from '../live/answers.ts';
import { ask } from '../live/ask.ts';
import { askCore } from '../panels/ask-core.ts';
import { Button } from '../parts/button.tsx';
import { Notice } from '../parts/notice.tsx';
import { t } from '../words/words.ts';
import './agent-sign-in.css';

export const lookAgain = async (id?: string) => putAnswer('/api/agents', await ask(AgentsSchema, '/api/agents/look-again', { method: 'POST', body: { id } }));

/** So often the core is asked whether it is done: some of these commands never end by themselves. */
const pause = 4000;

/** A terminal of ours in the page, for a command of an agent's own. It goes when one leaves it. `look`: how it stands is asked again and again meanwhile. `trouble`: why it did not begin; it stands behind the button. */
export function useTerminalHere({ says, look, onLeft }: { says: string; look?: () => Promise<unknown>; onLeft?: () => void }) {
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
    terminal: shellId && <div className="agent-sign-in"><p>{says}</p><div><Piece is="OneShell" id={shellId} /></div></div>,
    trouble: trouble && <Notice level="trouble" onClose={() => setTrouble(null)}>{trouble}</Notice>,
  };
}

/** One press for a command of the agent: `isOver` once the agent says so, and the terminal goes with it. */
function useAgentCommand({ id }: Agent, { what, body, label, says, isOver }: { what: 'sign-in' | 'install'; body?: object; label: string; says: string; isOver: boolean }): { button: ReactNode; terminal: ReactNode; trouble: ReactNode } {
  const { isOpen, open, leave, terminal, trouble } = useTerminalHere({ says, look: () => lookAgain(id) });
  useEffect(() => { if (isOver) leave(); }, [isOver]);
  return {
    button: <Button kind={isOpen ? 'bare' : 'plain'} label={isOpen ? t('frame.leaveIt') : label} onPress={isOpen ? leave : async () => void (await open(`/api/agents/${encodeURIComponent(id)}/${what}`, body))} />,
    terminal,
    trouble,
  };
}

/** Signs an agent in here (`signsInHere`). */
export const useSignIn = (agent: Agent) => useAgentCommand(agent, { what: 'sign-in', label: t('frame.signInAgent'), says: t('frame.signInRuns', { agent: agent.label }), isOver: agent.signedIn === true });
/** Puts an agent on this computer (`installsHere`), by the command that stands before the person's eyes. */
export const useInstall = (agent: Agent) => useAgentCommand(agent, { what: 'install', body: { command: agent.toDo?.command }, label: t('settings.agent.install', { agent: agent.label }), says: t('settings.agent.installRuns', { agent: agent.label }), isOver: agent.installed });
