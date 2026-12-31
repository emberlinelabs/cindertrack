import { payerIn, plansIn, type AgentPlan } from '../list/plans.ts';
import { addressOf, go } from '../frame/place.ts';
import { Choice } from '../parts/choice.tsx';
import { Logo } from '../parts/logo.tsx';
import { PageTabs } from '../parts/page-tabs.tsx';
import { t } from '../words/words.ts';
import { Everything } from './everything.tsx';
import { useFreshPlan } from './fresh-plan.ts';
import { OfProvider } from './plans/provider.tsx';
import './stats.css';

/** A tab for what the work uses, and one for how long the plan of each provider lasts. `at`: the provider the address asks for, or one of several accounts with it. */
export function Stats({ at }: { at?: string }) {
  const { value: plan, error } = useFreshPlan();
  const agents = plansIn(plan).filter(({ meters }) => meters.length > 0);
  const agent = agents.find((one) => payerIn(one) === at) ?? agents.find(({ adapter }) => adapter === at);
  const accounts = agents.filter(({ adapter }) => adapter === agent?.adapter);
  return (
    <article className="stats">
      <header><h1>{t('stats.name')}</h1></header>
      {agents.length > 0 && <Tabs agents={agents} open={agent?.adapter} />}
      {accounts.length > 1 && <Choice name={t('settings.agent.account')} value={payerIn(agent!)} options={accounts.map((one) => ({ value: payerIn(one), label: one.who! }))} onChange={(payer) => go({ view: 'settings', page: `stats:${payer}` }, { replace: true })} />}
      {agent ? <OfProvider key={payerIn(agent)} agent={agent} asked={plan!.asked?.find(({ adapter }) => adapter === agent.adapter)} />
        : at && !plan && !error ? <p className="stats-note">{t('stats.loading')}</p>
        : <Everything agents={agents} />}
    </article>
  );
}

function Tabs({ agents, open }: { agents: AgentPlan[]; open: string | undefined }) {
  const tab = (adapter: string | undefined, label: string) => ({ href: addressOf({ view: 'settings', page: adapter ? `stats:${adapter}` : 'stats' }), label, lead: adapter && <Logo of={adapter} />, isOpen: adapter === open });
  return <PageTabs name={t('stats.name')} tabs={[tab(undefined, t('stats.all')), ...new Map(agents.map(({ adapter, label }) => [adapter, tab(adapter, label)])).values()]} />;
}
