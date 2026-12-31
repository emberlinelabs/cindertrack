import { useState, type ReactNode } from 'react';
import { z } from 'zod';

import type { AgentOptions } from '../../protocol/commands.ts';
import { idThere } from '../../protocol/machines.ts';
import type { Agent } from '../../protocol/services.ts';
import { answersChanged } from '../live/answers.ts';
import { ask } from '../live/ask.ts';
import { wayBeside } from '../live/machines.ts';
import { Button } from '../parts/button.tsx';
import { t } from '../words/words.ts';

/** What was chosen here is of this chat. Where the settings say otherwise, this puts it there, for the chats that begin from now on. */
export function ForNew({ agent, options, parts, beside }: { agent: Agent | undefined; options: AgentOptions; parts: ('model' | 'effort' | 'permission' | 'fast' | 'account')[]; beside: string }): ReactNode {
  const [isKept, setKept] = useState(false);
  const [trouble, setTrouble] = useState<string | null>(null);
  if (!agent || beside === '') return null;
  // A step it has climbed to is no choice for others.
  const differs = parts.filter((part) => options[part] !== agent.start[part] && !(part === 'effort' && options.climbs));
  if (differs.length === 0) return isKept && <div className="for-new"><span role="status">{t('box.isForNew')}</span></div>;
  // A project that has its own way keeps it: then that is what is changed.
  const isOfProject = parts.some((part) => agent.chosen.project?.[part] !== undefined);
  async function keep(): Promise<void> {
    setTrouble(null);
    try {
      await ask(z.unknown(), wayBeside(beside, `/api/agents/${encodeURIComponent(agent!.id)}/start`), {
        method: 'POST', body: { ...Object.fromEntries(differs.map((part) => [part, options[part]])), ...(isOfProject && { project: idThere(beside) }) },
      });
      setKept(true);
      answersChanged(['agents']);
    } catch (error) {
      setTrouble(t('box.notDone', { reason: (error as Error).message }));
    }
  }
  return <div className="for-new"><span role={trouble ? 'alert' : undefined}>{trouble ?? t('box.ofThisChat')}</span><Button kind="bare" label={t('box.forNew')} onPress={keep} /></div>;
}
