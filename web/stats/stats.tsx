import type { AgentPlan } from '../list/plans.ts';
import { addressOf } from '../frame/place.ts';
import { Logo } from '../parts/logo.tsx';
import { PageTabs } from '../parts/page-tabs.tsx';
import { t } from '../words/words.ts';
import { Everything } from './everything.tsx';
import { useFreshPlan } from './fresh-plan.ts';
import { OfProvider } from './plans/provider.tsx';
import './stats.css';

/** A tab for what the work uses, and one for how long the plan of each provider lasts. `at`: the provider the address asks for. */
export function Stats({ at }: { at?: string }) {
  const { value: plan, error } = useFreshPlan();
  const agents = plan?.agents.filter(({ meters }) => meters.length > 0) ?? [];
  const agent = agents.find(({ adapter }) => adapter === at);
  return (
    <article className="stats">
      <header><h1>{t('stats.name')}</h1></header>
      {agents.length > 0 && <Tabs agents={agents} open={agent?.adapter} />}
      {agent ? <OfProvider key={agent.adapter} agent={agent} asked={plan!.asked?.find(({ adapter }) => adapter === agent.adapter)} />
        : at && !plan && !error ? <p className="stats-note">{t('stats.loading')}</p>
        : <Everything agents={agents} />}
    </article>
  );
}

function Tabs({ agents, open }: { agents: AgentPlan[]; open: string | undefined }) {
  const tab = (adapter: string | undefined, label: string) => ({ href: addressOf({ view: 'settings', page: adapter ? `stats:${adapter}` : 'stats' }), label, lead: adapter && <Logo of={adapter} />, isOpen: adapter === open });
  return <PageTabs name={t('stats.name')} tabs={[tab(undefined, t('stats.all')), ...agents.map(({ adapter, label }) => tab(adapter, label))]} />;
}
