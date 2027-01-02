import { ChartNoAxesColumn, ChevronDown } from 'lucide-react';
import { payerOf } from '../../protocol/accounts.ts';
import { machineOf } from '../../protocol/machines.ts';
import { SettingsSchema } from '../../protocol/services.ts';
import { Piece } from '../frame/pieces.tsx';
import { useAnswer } from '../live/answers.ts';
import { useChat } from '../live/use-store.ts';
import { Logo } from '../parts/logo.tsx';
import { Over } from '../parts/over.tsx';
import { ageOf, useFreshPlan } from '../stats/fresh-plan.ts';
import { facts, t, withMore } from '../words/words.ts';
import { useClock } from './clock.ts';
import { chosenOf, fillOf, fullest, isNearEnd, partOf, payerIn, plansIn, type Fill } from './plans.ts';
import { clockOf } from './times.ts';
import './usage.css';

const usedUp = (at: number | null, now: number) => (at === null ? t('list.plan.full') : t('list.plan.fullUntil', { time: clockOf(at, now) }));

/** "Claude: 7 days, 3% used", for a tip and for whoever listens. */
function told({ label, meter, isUsedUp, until: end }: Fill, now: number): string {
  return withMore(label, isUsedUp ? usedUp(end, now) : facts(meter.only, meter.span && t(`list.plan.spans.${meter.span}`), t('list.plan.used', { share: partOf(meter.share) }), ageOf([meter], now)));
}

function OfPlan({ fill, isAlone, isFullest, now }: { fill: Fill; isAlone: boolean; isFullest: boolean; now: number }) {
  const { adapter, meter, isUsedUp, until: end } = fill;
  const age = ageOf([meter], now);
  return (
    <span data-near-end={isNearEnd(meter) || undefined} data-old={age ? '' : undefined} data-fullest={isFullest || undefined}>
      <Logo of={adapter} />
      {isAlone && !isUsedUp && meter.span && <span className="spare">{t(`list.plan.short.${meter.span}`)}</span>}
      <b>{partOf(meter.share)}</b>
      {isUsedUp && end !== null && <span className="spare">{t('list.plan.until', { time: clockOf(end, now) })}</span>}
      {isAlone && !isUsedUp && age && <span className="spare">{age}</span>}
    </span>
  );
}

/** How much of the plans is used, at the foot of the list and on a phone in its head: those the person chose, first the one of the open chat. A press shows all of them. */
export function Usage({ chatId }: { chatId: string | null }) {
  const { value: plan } = useFreshPlan();
  const { value: settings, error } = useAnswer(SettingsSchema, '/api/settings');
  // Another account pays on another computer.
  const chat = useChat(chatId !== null && machineOf(chatId) === null ? chatId : '');
  const payer = chat ? payerOf(chat.adapter, chat.options.account) : null;
  // Draws again when one of them begins anew, and with the minute their times are told in.
  const now = useClock((at) => Math.floor(at / 60_000)) * 60_000;
  const agents = plansIn(plan).filter(({ meters }) => meters.length > 0);
  if (agents.length === 0 || (!settings && !error)) return null;
  const fills = agents.flatMap((agent) => fillOf(agent, now) ?? []);
  const shown = chosenOf(fills, settings?.values.usageAtFoot ?? 'chat', payer);
  const unseen = fills.filter((fill) => !shown.includes(fill) && isNearEnd(fill.meter));
  const most = fullest(shown);
  const words = [t('stats.name'), ...[...shown, ...unseen].map((fill) => told(fill, now))].join('\n');
  const button = (
    <button className="usage-gauge" type="button" aria-label={words} title={words}>
      {shown.length === 0 ? <ChartNoAxesColumn /> : shown.map((fill) => <OfPlan key={fill.payer} fill={fill} isAlone={shown.length === 1} isFullest={fill === most} now={now} />)}
      {shown.length > 0 && <ChevronDown className="small" />}
      {unseen.length > 0 && <i />}
    </button>
  );
  return (
    <Over button={button} kind="dialog" name={t('stats.name')} focus="by-key" fills>
      {() => <Piece is="UsagePanel" agents={agents.toSorted((a, b) => Number(payerIn(b) === payer) - Number(payerIn(a) === payer))} now={now} />}
    </Over>
  );
}
