import { PlanAskWishSchema, PlanSchema } from '../../protocol/services.ts';
import type { z } from 'zod';
import { putAnswer, useAnswer } from '../live/answers.ts';
import { ask } from '../live/ask.ts';
import { Switch } from '../parts/switch.tsx';
import { t } from '../words/words.ts';
import { Part, useAttempt } from './pieces.tsx';

const where = '/api/plan';

/** Whether the provider is asked for the plan without a turn. Not there for an agent that can only tell it in one. */
export function LimitsPart({ agent, label }: { agent: string; label: string }) {
  const { value } = useAnswer(PlanSchema, where);
  const { trouble, attempt } = useAttempt();
  const its = value?.asked?.find((one) => one.adapter === agent);
  if (!its) return null;
  const { on, at, trouble: why } = its;
  const change = (next: boolean) => attempt(async () => putAnswer(where, await ask(PlanSchema, `${where}/${agent}`, { method: 'POST', body: { on: next } satisfies z.input<typeof PlanAskWishSchema> })));
  return (
    <Part name={t('settings.limits.name')}>
      <div className="leaf-switch">
        <Switch label={t('settings.limits.ask')} hint={at === null ? t('settings.limits.byProgram', { agent: label }) : t('settings.limits.byAddress', { agent: label, address: at })} on={on} onChange={(next) => void change(next)} />
      </div>
      {on && why && <p className="leaf-sum">{t('settings.limits.failed', { why })}</p>}
      {trouble}
    </Part>
  );
}
