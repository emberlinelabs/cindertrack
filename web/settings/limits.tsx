import { PlanAskWishSchema, PlanSchema } from '../../protocol/services.ts';
import type { z } from 'zod';
import { putAnswer, useAnswer } from '../live/answers.ts';
import { ask } from '../live/ask.ts';
import { Switch } from '../parts/switch.tsx';
import { number, t } from '../words/words.ts';
import { countIn, TextLine, useAttempt, wholeFrom } from './pieces.tsx';

const where = '/api/plan';

/** Whether the provider is asked for the plan without a turn, and how many credits there are in a month where it does not say. Not there for an agent that can only tell its plan in a turn. */
export function LimitsLine({ agent, label }: { agent: string; label: string }) {
  const { value } = useAnswer(PlanSchema, where);
  const { trouble, attempt } = useAttempt();
  const its = value?.asked?.find((one) => one.adapter === agent);
  if (!its) return null;
  const { on, at, trouble: why, credits } = its;
  const change = (body: z.input<typeof PlanAskWishSchema>) => attempt(async () => putAnswer(where, await ask(PlanSchema, `${where}/${agent}`, { method: 'POST', body })));
  const most = credits?.month ?? null;
  return (
    <>
      <div className="leaf-switch">
        <Switch label={t('settings.limits.ask')} hint={at === null ? t('settings.limits.byProgram', { agent: label }) : t('settings.limits.byAddress', { agent: label, address: at })} on={on} onChange={(next) => void change({ on: next })} />
      </div>
      {on && why && <p className="leaf-sum">{t('settings.limits.failed', { why })}</p>}
      {credits && (
        <TextLine
          label={t('settings.limits.credits')} kind="number" step={100} least={1} most={100_000_000} value={most === null ? '' : number(most)} faultOf={(text) => (text === '' ? undefined : wholeFrom(1, 100_000_000)(text))}
          onKeep={(text) => change({ credits: text === '' ? null : countIn(text) })}
          note={most === null ? t('settings.limits.creditsNote', { agent: label }) : t('settings.limits.creditsUsed', { used: number(Math.round(credits.used * 10) / 10) })}
        />
      )}
      {trouble}
    </>
  );
}
