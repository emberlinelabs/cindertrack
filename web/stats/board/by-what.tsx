import type { ReactNode } from 'react';
import { CreditsSchema } from '../../../protocol/credits.ts';
import { ByEffortSchema, type Stats } from '../../../protocol/stats.ts';
import type { ProjectLine } from '../../../protocol/wire.ts';
import { effortWord } from '../../chat/models.ts';
import { useKept } from '../../frame/kept.ts';
import { addressOf } from '../../frame/place.ts';
import { ModelName } from '../../goals/names.ts';
import { useAnswer } from '../../live/answers.ts';
import { projectIn } from '../../live/loose.ts';
import { useAsked } from '../../live/use-asked.ts';
import { useLists } from '../../live/use-store.ts';
import { Button } from '../../parts/button.tsx';
import { Choice } from '../../parts/choice.tsx';
import { Logo } from '../../parts/logo.tsx';
import { Notice } from '../../parts/notice.tsx';
import { ProjectName } from '../../parts/project-mark.tsx';
import { dated, facts, short, t } from '../../words/words.ts';
import { creditsAt, moneyOf, partOf } from '../numbers.ts';
import { UsedTable, type UsedRow } from '../used-table.tsx';
import './board.css';

type By = 'projects' | 'chats' | 'goals' | 'models' | 'efforts';
/** What was asked for besides the name that is looked for: days, a project, or the period of a provider (`StatsWishSchema`). */
export type Query = Partial<Record<'from' | 'to' | 'project' | 'adapter' | 'meter' | 'begins', string>>;

function rowsBy(by: By, stats: Stats, isOneProject: boolean, known: ProjectLine[]): UsedRow[] {
  const projectOf = new Map(stats.projects.map(({ projectId, name }) => [projectId, name]));
  switch (by) {
    // One that was taken off the lists is named by what the numbers call it.
    case 'projects': return stats.projects.map((sum) => ({ key: sum.projectId, name: <ProjectName of={projectIn(sum.projectId, known) ?? { id: sum.projectId, name: sum.name }} />, sum }));
    case 'chats': return stats.chats.map((sum) => ({
      key: sum.chatId, name: sum.title, href: addressOf({ view: 'chat', chatId: sum.chatId }), sum,
      under: <>{facts(!isOneProject && projectOf.get(sum.projectId), dated(sum.at, { day: 'numeric', month: 'short' }), sum.helpers > 0 && t('stats.withHelpers', { count: sum.helpers }))}{sum.model && <>{t('state.comma')}<ModelName adapter={sum.adapter} model={sum.model} /></>}</>,
    }));
    case 'goals': return stats.goals.map((sum) => ({ key: sum.goalId, name: sum.title, href: addressOf({ view: 'goal', goalId: sum.goalId }), under: !isOneProject && projectOf.get(sum.projectId), sum }));
    case 'models': return stats.models.map((sum) => ({ key: `${sum.adapter} ${sum.model}`, name: <><Logo of={sum.adapter} /> {sum.model ? <ModelName adapter={sum.adapter} model={sum.model} /> : t('stats.noModel')}</>, sum }));
    case 'efforts': return [];
  }
}

/** The dearest first, until one sorts them by something else. `when`: which time it is of, where that is not chosen right over it. */
export function ByWhat({ stats, query, stamp, typed, onType, when, children, chatId = '' }: { chatId?: string | undefined; stats: Stats; query: Query; stamp: number; typed: string; onType: (typed: string) => void; when?: ReactNode; children?: ReactNode }) {
  const [kept, setBy] = useKept<By>(`stats by ${chatId}`, 'projects');
  const isOneProject = query.project !== undefined;
  const by = isOneProject && kept === 'projects' ? 'chats' : kept;
  const { total, own, helpers, agents } = stats;
  const { projects } = useLists();
  const rows = rowsBy(by, stats, isOneProject, projects);
  const paid = total.byKey;
  return (
    <section className="by-what">
      <header>
        <h2>{t('stats.byWhat')}</h2>
        {when}
        <Choice name={t('stats.byWhat')} value={by} options={(['projects', 'chats', 'goals', 'models', 'efforts'] as const).filter((value) => value !== 'projects' || !isOneProject).map((value) => ({ value, label: t(`stats.${value}`) }))} onChange={setBy} />
      </header>
      {by !== 'efforts' && <input className="stats-find" type="search" aria-label={t('stats.find')} placeholder={t('stats.find')} value={typed} autoComplete="off" spellCheck={false} onChange={(event) => onType(event.target.value)} />}
      {by === 'efforts' ? <ByEffortTable query={query} stamp={stamp} /> : rows.length > 0 ? <UsedTable key={`${by} ${typed.trim()}`} name={t(`stats.${by}`)} rows={rows} /> : <p className="stats-note">{typed.trim() ? t('stats.notFound', { text: typed.trim() }) : t(by === 'goals' ? 'stats.noGoals' : 'stats.noTurns')}</p>}
      {children}
      {total.share !== null && <p className="stats-note">{helpers.turns === 0 ? t('stats.whoOwn') : t('stats.who', { own: partOf(own.share ?? 0), helpers: partOf(helpers.share ?? 0) })}</p>}
      {total.cold > 0 && total.lost.share !== null && <p className="stats-note">{t('stats.cold', { count: total.cold, known: total.cold + total.warm, share: partOf(total.lost.share) })}</p>}
      {paid && <p className="stats-note">{paid.price === null ? t('stats.paidUnknown', { tokens: short(paid.tokens) }) : t('stats.paid', { price: moneyOf(paid.price), tokens: short(paid.tokens) })}</p>}
      {agents.filter(({ byKey }) => byKey).map(({ adapter }) => <OfCredits key={adapter} agent={adapter} />)}
    </section>
  );
}

/** The bound of the person for what a key pays when the plan is used up; nothing until some of it is spent. */
function OfCredits({ agent }: { agent: string }) {
  const { value } = useAnswer(CreditsSchema, creditsAt(agent));
  if (!value?.key || value.spent === 0) return null;
  return <p className="stats-note">{t('stats.credits', { spent: moneyOf(value.spent), most: moneyOf(value.bound.most) })} <a className="leaf-link" href={addressOf({ view: 'settings', page: `agent-${agent}` })}>{t('stats.creditsChange')}</a></p>;
}

/** Asked for only when somebody looks: it is read from the turns themselves. */
function ByEffortTable({ query, stamp }: { query: Query; stamp: number }) {
  const { value, error, again } = useAsked(ByEffortSchema, `/api/stats/by-effort?${new URLSearchParams(query)}`, stamp);
  if (!value) return error ? <Notice level="trouble" answers={<Button label={t('state.tryAgain')} onPress={again} />}>{t('stats.failed', { why: error.message })}</Notice> : <p className="stats-note">{t('stats.loading')}</p>;
  return <UsedTable name={t('stats.efforts')} rows={value.efforts.map((sum) => ({ key: `${sum.adapter} ${sum.effort}`, name: <><Logo of={sum.adapter} /> {sum.effort === null ? t('stats.ownEffort') : effortWord(sum.effort)}</>, sum }))} />;
}
