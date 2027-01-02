import { useState } from 'react';
import { z } from 'zod';
import { CheckupSchema, HabitsSchema, mostReserves, type Habits, type HabitWishSchema } from '../../protocol/agent-own.ts';
import type { Agent } from '../../protocol/services.ts';
import { putAnswer, useAnswer } from '../live/answers.ts';
import { ask } from '../live/ask.ts';
import { useLists } from '../live/use-store.ts';
import { Button } from '../parts/button.tsx';
import { Code } from '../parts/code.tsx';
import { Menu } from '../parts/menu.tsx';
import { Switch } from '../parts/switch.tsx';
import { TagInput } from '../parts/tag-input.tsx';
import { number, t, upperFirst } from '../words/words.ts';
import { useShort } from './desk/ask.ts';
import { countIn, Line, Part, TextLine, useAttempt, useScope, wholeFrom } from './pieces.tsx';

export const habitsOf = (agent: string): string => `/api/agent-files/habits?agent=${encodeURIComponent(agent)}`;

/** A few things that stand in the agent's own settings, and so count in its terminal too. Nothing is shown for an agent that has none. */
export function HabitsPart({ agent: { id, label, models } }: { agent: Agent }) {
  const way = habitsOf(id);
  const { value } = useAnswer(HabitsSchema, way);
  const { trouble, attempt } = useAttempt();
  const short = useShort();
  const habits = value?.habits;
  if (!habits) return null;
  const { style, sandbox, sandboxMore, foldAt, reserve, summary, codeMode } = habits;
  const keep = (set: z.infer<typeof HabitWishSchema>['set']) => attempt(async () => {
    await ask(z.unknown(), '/api/agent-files/habits', { method: 'POST', body: { project: null, agent: id, set } });
    putAnswer(way, await ask(HabitsSchema, way));
  });
  return (
    <Part name={t('settings.habits.name', { agent: label })} note={t('settings.habits.note', { file: short(habits.file) })}>
      {style && <Line name={t('settings.habits.style')}><StyleMenu style={style} onKeep={(name) => keep({ style: name })} /></Line>}
      {reserve && (
        <Line name={t('settings.habits.reserve')} note={t('settings.habits.reserveNote')}>
          <Menu
            button={<Button opens label={reserve.length > 0 ? reserve.map((one) => nameOf(one, models)).join(', ') : t('settings.habits.none')} />}
            items={[{ label: t('settings.habits.none'), on: reserve.length === 0, onPress: () => keep({ reserve: [] }) }, 'line', ...models.map((one) => {
              // The number says when it is tried. Pressed again, it is none any more.
              const at = reserve.findIndex((its) => isSame(its, one));
              return { label: one.label, fact: at < 0 ? undefined : number(at + 1), on: at >= 0, onPress: () => keep({ reserve: at < 0 ? [...reserve, one.id].slice(-mostReserves) : reserve.toSpliced(at, 1) }) };
            })]}
          />
        </Line>
      )}
      {foldAt && (
        <TextLine
          label={t('settings.habits.foldAt')} note={t('settings.habits.foldAtNote', { least: number(foldAt.least) })} kind="number" step={10_000} least={foldAt.least} most={10_000_000} unit={t('settings.habits.tokens')} value={foldAt.now === null ? '' : String(foldAt.now)}
          faultOf={(text) => (text === '' ? undefined : wholeFrom(foldAt.least, 10_000_000)(text))} onKeep={(text) => keep({ foldAt: countIn(text) })}
        />
      )}
      {sandbox !== null && <div className="leaf-switch"><Switch label={t('settings.habits.sandbox')} hint={t('settings.habits.sandboxNote')} on={sandbox} onChange={(on) => void keep({ sandbox: on })} /></div>}
      {sandbox && sandboxMore && (
        <>
          <div className="leaf-switch"><Switch label={t('settings.habits.auto')} on={sandboxMore.auto} onChange={(auto) => void keep({ auto })} /></div>
          <TagInput look="row" label={t('settings.habits.excluded')} note={t('settings.habits.excludedNote')} value={sandboxMore.excluded} onChange={(excluded) => keep({ excluded })} />
        </>
      )}
      {summary && (
        <Line name={t('settings.habits.summary')}>
          <Menu
            button={<Button opens label={summary.now === null ? t('settings.habits.usual') : summaryOf(summary.now)} />}
            items={[{ label: t('settings.habits.usual'), on: summary.now === null, onPress: () => keep({ summary: null }) }, ...summary.names.map((name) => ({ label: summaryOf(name), on: name === summary.now, onPress: () => keep({ summary: name }) }))]}
          />
        </Line>
      )}
      {codeMode !== null && <div className="leaf-switch"><Switch label="Code Mode" hint={t('settings.habits.codeModeNote')} on={codeMode} onChange={(on) => void keep({ codeMode: on })} /></div>}
      {value.checkup && <Checkup agent={id} />}
      {trouble}
    </Part>
  );
}

const summaries = ['concise', 'detailed', 'none'] as const;
/** One we do not know is said as the agent says it. */
const summaryOf = (name: string) => (summaries.some((one) => one === name) ? t(`settings.habits.summaryIs.${name as (typeof summaries)[number]}`) : name);

/** The agent's own look over itself, in the folder of the project one looks at. */
function Checkup({ agent }: { agent: string }) {
  const [project] = useScope();
  const name = useLists().projects.find(({ id }) => id === project)?.name;
  const { trouble, attempt } = useAttempt();
  const [text, setText] = useState<string | null>(null);
  const [isRunning, setRunning] = useState(false);
  const look = async () => {
    setRunning(true);
    await attempt(async () => setText((await ask(CheckupSchema, '/api/agent-files/checkup', { method: 'POST', body: { project, agent } })).text));
    setRunning(false);
  };
  return (
    <>
      <Line name={t('settings.habits.checkup')} note={<>{t('settings.habits.checkupNote')}{name && <> <bdi>{upperFirst(t('settings.agent.ruleProject', { project: name }))}</bdi></>}</>}><Button label={t('settings.habits.checkupRun')} busy={isRunning && t('settings.habits.checkupRuns')} onPress={look} /></Line>
      {trouble}
      {text !== null && <Code text={text} />}
    </>
  );
}

type Model = Agent['models'][number];
const isSame = (id: string, model: Model) => model.id === id || model.runsAs === id;
const nameOf = (id: string, models: Model[]) => models.find((one) => isSame(id, one))?.label ?? id;

/** The names are the program's own, and so are those the person has written. The first is what it does without a choice. */
function StyleMenu({ style: { now, names }, onKeep }: { style: NonNullable<Habits['style']>; onKeep: (name: string | null) => void }) {
  const isFirst = (name: string) => name.toLowerCase() === 'default';
  const others = names.filter((name) => !isFirst(name));
  const shown = now === null || isFirst(now) ? t('settings.habits.usual') : now;
  return (
    <Menu
      button={<Button opens label={shown} />}
      items={[{ label: t('settings.habits.usual'), on: now === null || isFirst(now), onPress: () => onKeep(null) }, ...(now !== null && !isFirst(now) && !others.includes(now) ? [now] : []).concat(others).map((name) => ({ label: name, on: name === now, onPress: () => onKeep(name) }))]}
    />
  );
}
