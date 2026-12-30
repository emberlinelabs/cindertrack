import { useState } from 'react';
import { AskedSchema, type Asked } from '../../protocol/stats.ts';
import { visible } from '../../protocol/visible.ts';
import { addressOf } from '../frame/place.ts';
import { useClock } from '../list/clock.ts';
import { ago } from '../list/times.ts';
import { useAsked } from '../live/use-asked.ts';
import { useLists } from '../live/use-store.ts';
import { Button } from '../parts/button.tsx';
import { ProjectName } from '../parts/project-mark.tsx';
import { projectIn } from '../live/loose.ts';
import { duration, facts, number, t } from '../words/words.ts';
import { Line, Part } from './pieces.tsx';

type One = Asked['most'][number];
const atFirst = 8;

/** What came before the person, how long agents waited for them, and the way to the rule that ends it. Nothing is allowed by a press here. */
export function AskedOfYou({ nameOfAgent }: { nameOfAgent: (id: string) => string }) {
  const now = useClock((at) => Math.floor(at / 60_000)) * 60_000;
  // Without days it is the last 30.
  const { value } = useAsked(AskedSchema, '/api/stats/asked', now);
  const { projects } = useLists();
  const [shown, setShown] = useState(atFirst);
  if (!value || value.count === 0) return null;
  const { count, waited, perGoal, most } = value;
  return (
    <Part name={t('stats.asked.name')} note={t('stats.lastMonth')}>
      <p className="leaf-words">{facts(t('stats.asked.sum', { count, time: duration(waited) }), perGoal !== null && t('stats.asked.perGoal', { number: number(perGoal) }))}</p>
      {most.slice(0, shown).map((one) => {
        const project = projectIn(one.projectId, projects);
        return (
          <Line
            key={JSON.stringify([one.projectId, one.adapter, one.kind, one.what])} name={<What one={one} />}
            note={<>{t('stats.asked.times', { count: one.count })}{t('state.comma')}{project && <><ProjectName of={project} />{t('state.comma')}</>}{facts(nameOfAgent(one.adapter), ago(one.last, now))}</>}
          >
            {one.rule && project && <a className="leaf-link" href={addressOf({ view: 'settings', page: `rules:${one.what}`, project: one.projectId })}>{t('stats.asked.allow', { project: project.name })}</a>}
          </Line>
        );
      })}
      {most.length > shown && <Button kind="bare" label={t('stats.more', { count: most.length - shown })} onPress={() => setShown(most.length)} />}
    </Part>
  );
}

function What({ one: { kind, what } }: { one: One }) {
  if (kind === 'run') return <code dir="ltr">{visible(what)}</code>;
  if (kind === 'other') return <bdi>{visible(what)}</bdi>;
  return <>{t(`stats.asked.kind.${kind}`)}</>;
}
