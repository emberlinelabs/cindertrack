import { useState } from 'react';
import type { z } from 'zod';
import { CheckupSchema, HabitsSchema, type CloudWishSchema } from '../../protocol/agent-own.ts';
import type { Agent } from '../../protocol/services.ts';
import { useAnswer } from '../live/answers.ts';
import { ask } from '../live/ask.ts';
import { useLists } from '../live/use-store.ts';
import { Button } from '../parts/button.tsx';
import { Code } from '../parts/code.tsx';
import { Field } from '../parts/field.tsx';
import { t } from '../words/words.ts';
import { Part, ScopeMenu, useAttempt, useScope } from './pieces.tsx';

type Act = z.infer<typeof CloudWishSchema>['act'];

/** Work at the agent's maker, by its own commands. What they print is shown as it is; nothing is asked before somebody presses. */
export function CloudPart({ agent: { id, label } }: { agent: Agent }) {
  const { value } = useAnswer(HabitsSchema, `/api/agent-files/habits?agent=${encodeURIComponent(id)}`);
  const [project] = useScope();
  const { projects } = useLists();
  const { trouble, attempt } = useAttempt();
  const [text, setText] = useState<string | null>(null);
  const [asks, setAsks] = useState<Act['do'] | null>(null);
  const [task, setTask] = useState('');
  const [environment, setEnvironment] = useState('');
  const [branch, setBranch] = useState('');
  const [wish, setWish] = useState('');
  if (!value?.cloud) return null;
  const send = async (act: Act) => {
    setAsks(act.do);
    const isDone = await attempt(async () => setText((await ask(CheckupSchema, '/api/agent-files/cloud', { method: 'POST', body: { project, agent: id, act } })).text));
    setAsks(null);
    if (isDone && act.do === 'begin') setWish('');
  };
  const busy = (one: Act['do']) => asks === one && t('settings.cloud.asks');
  const name = projects.find((one) => one.id === project)?.name;
  return (
    <Part name={`${label} Cloud`} aside={<ScopeMenu />}>
      <div className="leaf-text">
        <p>{t('settings.cloud.note', { agent: label })}</p>
        <Button label={t('settings.cloud.list')} busy={busy('list')} onPress={() => send({ do: 'list' })} />
        <Field label={t('settings.cloud.id')} value={task} onChange={setTask} />
        <div className="leaf-acts">
          <Button label={t('settings.cloud.diff')} off={!task.trim()} busy={busy('diff')} onPress={() => send({ do: 'diff', id: task.trim() })} />
          <Button label={name === undefined ? t('settings.cloud.applyNone') : t('settings.cloud.apply', { project: name })} off={!task.trim() || name === undefined} busy={busy('apply')} onPress={() => send({ do: 'apply', id: task.trim() })} />
        </div>
        {trouble}
        {text !== null && <Code text={text} />}
      </div>
      <form className="leaf-text" onSubmit={(event) => event.preventDefault()}>
        <Field label={t('settings.cloud.environment')} value={environment} onChange={setEnvironment} />
        <Field label={t('settings.cloud.branch')} value={branch} onChange={setBranch} />
        <Field label={t('settings.cloud.task')} value={wish} onChange={setWish} />
        <Button label={t('settings.cloud.begin')} off={!environment.trim() || !wish.trim()} busy={busy('begin')} onPress={() => send({ do: 'begin', environment: environment.trim(), branch: branch.trim() || null, task: wish.trim() })} />
      </form>
    </Part>
  );
}
