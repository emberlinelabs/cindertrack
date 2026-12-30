import { useState } from 'react';
import type { z } from 'zod';
import { CloudSchema, HabitsSchema } from '../../protocol/agent-own.ts';
import type { Agent } from '../../protocol/services.ts';
import { useAnswer } from '../live/answers.ts';
import { ask } from '../live/ask.ts';
import { Button } from '../parts/button.tsx';
import { Code } from '../parts/code.tsx';
import { Field } from '../parts/field.tsx';
import { t } from '../words/words.ts';
import { Part, ScopeMenu, useAttempt, useScope } from './pieces.tsx';

/** Work at the agent's maker, begun by its own command. Nothing is asked there before somebody presses. */
export function CloudPart({ agent: { id, label } }: { agent: Agent }) {
  const { value } = useAnswer(HabitsSchema, `/api/agent-files/habits?agent=${encodeURIComponent(id)}`);
  const [project] = useScope();
  const { trouble, attempt } = useAttempt();
  const [said, setSaid] = useState<z.infer<typeof CloudSchema> | null>(null);
  const [asks, setAsks] = useState(false);
  const [environment, setEnvironment] = useState('');
  const [task, setTask] = useState('');
  if (!value?.cloud) return null;
  const begin = async () => {
    setAsks(true);
    setSaid(null);
    await attempt(async () => {
      const answer = await ask(CloudSchema, '/api/agent-files/cloud', { method: 'POST', body: { project, agent: id, act: { do: 'begin', environment: environment.trim(), task: task.trim() } } });
      setSaid(answer);
      if (answer.id !== null) setTask('');
    });
    setAsks(false);
  };
  return (
    <Part name={t('settings.cloud.name', { agent: label })} note={t('settings.cloud.note', { agent: label })} aside={<ScopeMenu />}>
      <Field look="row" label={t('settings.cloud.environment')} value={environment} onChange={setEnvironment} />
      <Field look="row" label={t('settings.cloud.task')} value={task} onChange={setTask} />
      <div className="leaf-acts"><Button label={t('settings.cloud.begin')} off={!environment.trim() || !task.trim()} busy={asks && t('settings.cloud.asks')} onPress={begin} /></div>
      {said && (said.id === null ? <Code text={said.text} /> : <p className="leaf-words" role="status">{t('settings.cloud.began', { id: said.id, agent: label })}</p>)}
      {trouble}
    </Part>
  );
}
