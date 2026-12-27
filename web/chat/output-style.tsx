import { ChevronRight } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { z } from 'zod';

import { HabitsSchema } from '../../protocol/agent-own.ts';
import { idThere } from '../../protocol/machines.ts';
import type { Agent } from '../../protocol/services.ts';
import { answersChanged, useAnswer } from '../live/answers.ts';
import { ask } from '../live/ask.ts';
import { isLoose } from '../live/loose.ts';
import { wayBeside } from '../live/machines.ts';
import { Over } from '../parts/over.tsx';
import { t } from '../words/words.ts';
import { move, PickSheet } from './pick.tsx';

const isUsual = (name: string | null) => name === null || name.toLowerCase() === 'default';
const wordOf = (name: string | null): string => (isUsual(name) ? t('settings.habits.usual') : name!);
/** `names`: with those one can choose from, for which the agent's program has to be started. */
const habitsOf = (agent: string, beside: string, names: boolean) =>
  wayBeside(beside, `/api/agent-files/habits?${new URLSearchParams({ agent, ...(beside && !isLoose(beside) && { project: idThere(beside) }), ...(!names && { names: 'no' }) })}`);

/** How the agent speaks: a setting in its own file. Nothing is shown for an agent that has none. */
export function OutputStyle({ agent, beside }: { agent: Agent; beside: string }): ReactNode {
  const style = useAnswer(HabitsSchema, habitsOf(agent.id, beside, false)).value?.habits?.style;
  if (!style) return null;
  return (
    <Over kind="dialog" name={t('settings.habits.style')} focus="by-key" onKeyDown={move} button={(
      <button type="button" className="style-chip">{t('settings.habits.style')} <bdi>{wordOf(style.ofProject ?? style.now)}</bdi><ChevronRight className="small" /></button>
    )}>
      {(close) => <Styles agent={agent} beside={beside} onDone={close} />}
    </Over>
  );
}

function Styles({ agent: { id, label }, beside, onDone }: { agent: Agent; beside: string; onDone(): void }): ReactNode {
  const [trouble, setTrouble] = useState<string | null>(null);
  const { value, error } = useAnswer(HabitsSchema, habitsOf(id, beside, true));
  const style = value?.habits?.style;
  if (!style) return <p role={error ? 'alert' : 'status'}>{error ? t('box.notDone', { reason: error.message }) : t('settings.loading')}</p>;
  const { now, names, ofProject } = style;
  async function keep(name: string | null): Promise<void> {
    try {
      await ask(z.unknown(), wayBeside(beside, '/api/agent-files/habits'), { method: 'POST', body: { project: null, agent: id, set: { style: name } } });
      answersChanged(['agent-files']);
      onDone();
    } catch (error) {
      setTrouble(t('box.notDone', { reason: (error as Error).message }));
    }
  }
  // One whose file is gone can still be seen, and left.
  const others = [...new Set([...(now === null ? [] : [now]), ...names])].filter((name) => !isUsual(name));
  return (
    <PickSheet
      name={t('settings.habits.style')} onPick={(name) => void keep(name)}
      groups={[[{ value: null as string | null, label: wordOf(null), isOn: isUsual(now) }, ...others.map((name) => ({ value: name, label: name, isOn: name === now }))]]}
      foot={<>{trouble && <p role="alert">{trouble}</p>}{ofProject && <p>{t('box.style.ofProject', { style: wordOf(ofProject) })}</p>}<p>{t('box.style.note', { agent: label })}</p></>}
    />
  );
}
