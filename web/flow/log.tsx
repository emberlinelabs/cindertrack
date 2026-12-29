import { Bell, Check, ChevronRight, CircleStop, CircleX, FileText, Globe, ListChecks, MessageCircleQuestion, MessageSquare, Pencil, Search, SquareTerminal, Users, Wrench, X, type LucideIcon } from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';
import type { Act } from '../../protocol/events.ts';
import type { FlowAct } from '../../protocol/stats.ts';
import { workedIn } from '../../protocol/worked.ts';
import { lineOf } from '../chat/act-words.ts';
import { isUnderWay } from '../crew/state.ts';
import { toldAs } from '../crew/told-as.ts';
import { ownBeside, placeOfChat } from '../crew/where.ts';
import { addressOf } from '../frame/place.ts';
import { stop, stopInBackground } from '../list/own.ts';
import { useChat } from '../live/use-store.ts';
import { Button } from '../parts/button.tsx';
import { Choice } from '../parts/choice.tsx';
import { Logo } from '../parts/logo.tsx';
import { moneyOf, partOf } from '../stats/numbers.ts';
import { around, dated, facts, number, short, t } from '../words/words.ts';
import { nameOf } from './agent-line.tsx';
import { costOf, timeOf, type Agent } from './agents.ts';
import { entriesOf, filters, isOf, type Entry, type Filter } from './entries.ts';
import { lasted } from './lane.tsx';
import { toldOf } from './told-of.ts';

const atFirst = 100;
const icons: Record<Act['kind'], LucideIcon> = { run: SquareTerminal, read: FileText, change: Pencil, search: Search, fetch: Globe, helper: Users, plan: ListChecks, other: Wrench };

/** What was done, line by line: of everybody the newest first, of one agent as it came. */
export function Log({ agents, picked, now, onEveryone }: { agents: Agent[]; picked: Agent | null; now: number; onEveryone(): void }) {
  const [filter, setFilter] = useState<Filter>('all');
  const entries = useMemo(() => entriesOf(picked ? [picked] : agents), [agents, picked]);
  const counts = useMemo(() => new Map(filters.map((one) => [one, entries.filter((entry) => isOf(one, entry)).length])), [entries]);
  const shown = entries.filter((entry) => isOf(filter, entry));
  // Where nobody has yet failed or edited there is nothing to choose.
  const options = filters.filter((one) => one === 'all' || one === filter || counts.get(one)! > 0);
  return (
    <section className="flow-log" aria-label={picked ? nameOf(picked) : t('flow.everyone')}>
      <header>
        {picked ? <Picked agent={picked} onEveryone={onEveryone} /> : <><h3>{t('flow.everyone')}</h3><small>{t('flow.newest')}</small></>}
      </header>
      {options.length > 1 && <Choice name={t('flow.filter.name')} look="pills" value={filter} options={options.map((value) => ({ value, label: `${t(`flow.filter.${value}`)} ${number(counts.get(value)!)}` }))} onChange={setFilter} />}
      <Lines key={`${picked?.key} ${filter}`} entries={shown} isNewestFirst={picked === null} root={agents[0]?.key} now={now} />
    </section>
  );
}

function Picked({ agent, onEveryone }: { agent: Agent; onEveryone(): void }) {
  const { act, chat: { chatId, adapter }, to, turns } = agent;
  const line = useChat(chatId);
  const background = act && line?.background.find(({ itemId }) => itemId === act.id);
  // An agent that has no chat is stopped alone only where the one it works for can do so.
  const end = act ? (background?.canStop ? () => stopInBackground(chatId, background.id) : null) : line && (line.state === 'working' || line.state === 'asking' || isUnderWay(line)) ? () => stop(chatId).then(() => {}) : null;
  const { tokens, share, byKey, price } = costOf(turns);
  return (
    <>
      <Logo of={adapter} />
      <h3><bdi>{nameOf(agent)}</bdi></h3>
      <small>{facts(tokens > 0 && t('flow.tokens', { tokens: short(tokens) }), share !== null && share > 0 && t('flow.ofWeek', { share: partOf(share) }), byKey && (price === null ? t('stats.noPriceShort') : moneyOf(price)))}</small>
      <span className="acts">
        {end && (to === null || line?.helper) && <Button kind="bare" label={t('chat.stop')} hint={act || line?.helper ? t('crew.stop') : undefined} onPress={end} />}
        <a href={wayTo(agent)}>{t('flow.openChat')}</a>
        <Button kind="bare" icon={X} hint={t('flow.showEveryone')} onPress={onEveryone} />
      </span>
    </>
  );
}

const dayOf = (at: number) => new Date(at).toDateString();

function Lines({ entries, isNewestFirst, root, now }: { entries: Entry[]; isNewestFirst: boolean; root: string | undefined; now: number }) {
  // Of one agent the last hundred, from a place that stands still while new ones come behind them.
  const [from, setFrom] = useState(() => Math.max(0, entries.length - atFirst));
  const [most, setMost] = useState(atFirst);
  const shown = isNewestFirst ? entries.slice(-most).reverse() : entries.slice(Math.min(from, entries.length));
  const left = entries.length - shown.length;
  const isOneDay = shown.length === 0 || (dayOf(shown[0]!.at) === dayOf(now) && dayOf(shown.at(-1)!.at) === dayOf(now));
  const more = left > 0 && <Button kind="bare" label={t(isNewestFirst ? 'flow.more' : 'flow.before', { count: left })} onPress={() => (isNewestFirst ? setMost(most + 2 * atFirst) : setFrom(Math.max(0, from - 2 * atFirst)))} />;
  return (
    <>
      {!isNewestFirst && more}
      <ol>
        {shown.map((entry, at) => {
          const isNewDay = !isOneDay && (at === 0 || dayOf(shown[at - 1]!.at) !== dayOf(entry.at));
          return [isNewDay && <li key={`day ${entry.at}`} className="flow-day">{dated(entry.at, { weekday: 'short', day: 'numeric', month: 'short' })}</li>, <EntryLine key={entry.key} entry={entry} now={now} isNamed={isNewestFirst && entry.agent.key !== root} />];
        })}
      </ol>
      {isNewestFirst && more}
    </>
  );
}

interface LineProps { at: number; icon: LucideIcon; end?: ReactNode; isWrong?: boolean; waits?: boolean; children: ReactNode; href?: string; onPress?: () => void; isOpen?: boolean }
function Line({ at, icon: Icon, end, isWrong, waits, children, href, onPress, isOpen }: LineProps) {
  return (
    <span className="flow-entry" data-wrong={isWrong || undefined} data-waits={waits || undefined}>
      <time>{dated(at, { hour: '2-digit', minute: '2-digit' })}</time>
      <Icon />
      {href !== undefined ? <a href={href}>{children}</a> : <button type="button" aria-expanded={isOpen} onClick={onPress}><span>{children}</span><ChevronRight className="small" /></button>}
      <small>{end}</small>
    </span>
  );
}

const Named = ({ agent }: { agent: Agent }) => <><bdi>{nameOf(agent)}</bdi>{t('state.with', { what: '', more: '' })}</>;
const withName = (key: 'flow.askedBy' | `flow.over.${Extract<Entry, { is: 'over' }>['how']}`, name: string) => {
  const [before, after] = around(key, 'name');
  return <>{before}<bdi>{name}</bdi>{after}</>;
};
const withWhat = (key: 'flow.asked' | 'flow.answered', what: string) => {
  const [before, after] = around(key, 'what');
  return <>{before}<bdi>{what}</bdi>{after}</>;
};

function EntryLine({ entry, now, isNamed }: { entry: Entry; now: number; isNamed: boolean }) {
  return <li data-line=""><Told entry={entry} now={now} isNamed={isNamed} /></li>;
}

/** Where a row of this agent stands. That of a subagent takes the place of this page, beside the chat it works for. */
const wayTo = ({ act, chat: { chatId, parentChatId } }: Agent, itemId?: string) => addressOf(act ? ownBeside(chatId, act.id, itemId) : placeOfChat({ id: chatId, parentChatId }, itemId));

function Told({ entry, now, isNamed }: { entry: Entry; now: number; isNamed: boolean }) {
  const { agent, at } = entry;
  const name = isNamed && <Named agent={agent} />;
  switch (entry.is) {
    case 'act': return <ActLine act={entry.act} agent={agent} now={now} name={name} />;
    case 'looks': return <Looks entry={entry} now={now} name={name} />;
    case 'calls': {
      const { acts } = entry;
      return acts.length === 1 ? <ActLine act={acts[0]!} agent={agent} now={now} name={name} /> : <Line at={at} icon={Users} href={wayTo(agent, acts[0]!.id)}>{name}{t('flow.called', { count: acts.length })}</Line>;
    }
    case 'asked': {
      const { turn } = entry;
      // What the app told the agent is no wish of the person, and stands in English.
      const told = turn.byApp ? toldAs({ from: 'app', text: turn.asked! })?.line : undefined;
      const said = !turn.byApp ? withWhat('flow.asked', turn.asked!) : told !== undefined ? <bdi>{told}</bdi> : agent.parent ? withName('flow.askedBy', nameOf(agent.parent)) : t(agent.chat.parentChatId ? 'crew.fromParent' : 'flow.byApp');
      return <Line at={at} icon={turn.byApp && !agent.chat.parentChatId ? Bell : MessageSquare} href={wayTo(agent, turn.id)}>{name}{said}</Line>;
    }
    case 'ask': {
      const { ask: { id, from, to, kind, by, allows, said } } = entry;
      const isOpen = to === null;
      const words = isOpen ? t('flow.askOpen') : by === 'agent' ? t('flow.otherAnswered') : said !== undefined ? withWhat('flow.answered', said) : allows === undefined ? t('flow.ask') : t(kind === 'plan' ? (allows ? 'act.agreed' : 'act.sentBack') : allows ? 'act.allowed' : 'act.refused');
      return <Line at={at} icon={MessageCircleQuestion} href={wayTo(agent, `ask:${id}`)} waits={isOpen} end={t('flow.waitedFor', { time: lasted(Math.max(0, (to ?? now) - from)) })}>{name}{words}</Line>;
    }
    case 'over': {
      const { how } = entry;
      const isWrong = how === 'failed' || how === 'lost';
      return <Line at={at} icon={isWrong ? CircleX : how === 'stopped' ? CircleStop : Check} href={wayTo(agent)} isWrong={isWrong} end={lasted(timeOf(agent))}>{withName(`flow.over.${how}`, nameOf(agent))}</Line>;
    }
  }
}

function ActLine({ act, agent, now, name }: { act: FlowAct; agent: Agent; now: number; name: ReactNode }) {
  const { before, what, after, isCode } = lineOf(toldOf(act));
  const isWrong = act.state === 'failed';
  const time = workedIn(act.from, act.to ?? now, agent.pauses);
  const lines = act.kind === 'change' && act.state === 'ok' ? [act.added && `+${number(act.added)}`, act.removed && `−${number(act.removed)}`].filter(Boolean).join(' ') : '';
  const end = act.state === 'running' ? t('flow.running') : act.state === 'refused' ? t('act.isRefused') : act.state === 'lost' ? t('act.isCut') : (lines && <bdi dir="ltr">{lines}</bdi>) || (time >= 1000 && lasted(time));
  return (
    <Line at={act.from} icon={icons[act.kind as Act['kind']]} href={act.kind === 'helper' ? addressOf(ownBeside(act.chatId, act.id)) : wayTo(agent, act.id)} isWrong={isWrong} end={end}>
      {/* A command says itself what it is, beside its mark. */}
      {name}{act.kind === 'plan' ? t('act.plan') : act.kind === 'run' && isCode ? <><span className="unseen">{before}</span><code>{what}</code><span className="unseen">{after}</span></> : <>{before}{isCode ? <code>{what}</code> : <bdi>{what}</bdi>}{after}</>}
      {isWrong && <span className="unseen"> {t('act.failed')}</span>}
    </Line>
  );
}

function Looks({ entry: { acts, agent, at }, now, name }: { entry: Extract<Entry, { is: 'looks' }>; now: number; name: ReactNode }) {
  const [isOpen, setOpen] = useState(false);
  const [most, setMost] = useState(atFirst);
  const { before, what, after, isCode } = lineOf(toldOf(acts[0]!));
  const time = workedIn(at, Math.max(...acts.map((act) => act.to ?? act.from)), agent.pauses);
  return (
    <>
      <Line at={at} icon={icons[acts[0]!.kind as Act['kind']]} end={time >= 1000 && lasted(time)} isOpen={isOpen} onPress={() => setOpen(!isOpen)}>{name}{before}{isCode ? <code>{what}</code> : <bdi>{what}</bdi>}{after}{t('flow.andMore', { what: '', count: acts.length - 1 })}</Line>
      {isOpen && (
        <ol>
          {acts.slice(0, most).map((act) => <li key={act.id}><ActLine act={act} agent={agent} now={now} name={null} /></li>)}
          {acts.length > most && <li><Button kind="bare" label={t('flow.more', { count: acts.length - most })} onPress={() => setMost(most + 2 * atFirst)} /></li>}
        </ol>
      )}
    </>
  );
}
