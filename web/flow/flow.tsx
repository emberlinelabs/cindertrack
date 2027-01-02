import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import type { Flow as FlowOf } from '../../protocol/stats.ts';
import { toldAs } from '../crew/told-as.ts';
import { Drawn, mostDrawn, useDrawing, useSame } from '../drawn/drawn.tsx';
import { useFeature } from '../frame/features.ts';
import { useKept } from '../frame/kept.ts';
import { Own } from '../frame/own.tsx';
import { go } from '../frame/place.ts';
import { Panel } from '../frame/shell.tsx';
import { useChat, useGoal, useLists } from '../live/use-store.ts';
import { About, Head, Nothing, Open } from '../panels/head.tsx';
import { Button } from '../parts/button.tsx';
import { Choice } from '../parts/choice.tsx';
import { Menu } from '../parts/menu.tsx';
import { Notice } from '../parts/notice.tsx';
import { momentWords } from '../schedules/when.ts';
import { moneyOf, partOf } from '../stats/numbers.ts';
import { moment, short, t } from '../words/words.ts';
import { AgentLine, nameOf } from './agent-line.tsx';
import { agentsOf, all, costOf, partsOf, shownFirst, timeOfAll, type Agent, type Part } from './agents.ts';
import { axisOf } from './axis.ts';
import { figuresOf } from './figures.ts';
import { lasted, Times } from './lane.tsx';
import { Log } from './log.tsx';
import { useSteady, useStill } from './still.ts';
import { useFlow } from './use-flow.ts';
import './flow.css';

/** The core tells no more of them. */
const mostActs = 10_000;
const agentsAtFirst = 8;
const views = ['lanes', 'steps', 'costs'] as const;

/**
 * Everyone who had a part in a turn, a chat or a goal, each with a lane on one axis of time, and under them what they did. Every line leads to its
 * place in a talk. `path`: the goal.
 */
export function Flow({ chatId, path }: { chatId: string; path?: string }) {
  // A press on a line leads to the chat, whose address names no goal: the page beside it stays what it was.
  const [kept, setKept] = useKept<string | null>(`flow ${chatId}`, null);
  useEffect(() => { if (path) setKept(path); }, [path, setKept]);
  const goalId = path ?? kept;
  const goal = useGoal(goalId ?? '');
  const { flow, error, isAlive, again } = useFlow(chatId, goalId);
  return (
    <Panel tab="flow">
      {goalId && (
        <Head>
          <About>{t('flow.ofGoal', { name: goal?.title ?? '' })}</About>
          <Button kind="bare" label={t('flow.wholeChat')} onPress={() => { setKept(null); go({ view: 'flow', chatId }, { replace: true }); }} />
        </Head>
      )}
      {error && <Notice level="trouble" answers={<Button label={t('state.tryAgain')} onPress={again} />}>{t('flow.failed', { why: error.message })}</Notice>}
      {!flow ? !error && <p className="flow-note">{t('flow.loading')}</p>
        : flow.turns.length === 0 && flow.chats.length <= 1 ? <Nothing name={t('flow.none')}>{t('flow.noneWhy')}</Nothing>
        : <Course flow={flow} of={goalId ?? chatId} isGoal={goalId !== null} isAlive={isAlive} />}
    </Panel>
  );
}

function nameOfPart({ asked }: Part, now: number): string {
  // What the app told the agent is no wish of the person, and stands in English.
  return (asked?.byApp ? toldAs({ from: 'app', text: asked.asked! })?.line : asked?.asked) || momentWords(asked!.from, now);
}

function Course({ flow: newest, of, isGoal, isAlive }: { flow: FlowOf; of: string; isGoal: boolean; isAlive: boolean }) {
  const [box, who, log] = [useRef<HTMLDivElement>(null), useRef<HTMLDivElement>(null), useRef<HTMLDivElement>(null)];
  const flow = useStill(newest, of, box);
  for (const one of [box, who, log]) useSteady(one, flow);

  const parts = useMemo(() => partsOf(flow), [flow]);
  const [partId, setPart] = useKept<string>(`flow part ${of}`, isGoal ? 'all' : 'last');
  const part = partId === 'all' ? all : (parts.find(({ id }) => id === partId) ?? parts[0] ?? all);
  const isLast = part.to === Infinity;
  const [pickedKey, pick] = useKept<string | null>(`flow agent ${of}`, null);

  // An agent of its own tells no line of its end: that its work goes on behind an act says the chat it is in.
  const { chats } = useLists();
  const live = chats.filter(({ id }) => flow.chats.some((one) => one.chatId === id)).flatMap(({ background }) => background.flatMap(({ kind, itemId }) => (kind === 'helper' && itemId ? [itemId] : []))).join(' ');
  const agents = useMemo(() => agentsOf(flow, part, flow.at, new Set(live.split(' '))), [flow, part, live]);
  const isNow = agents.some(({ to, asks }) => to === null || asks.some((ask) => ask.to === null)) && isLast;
  const axis = useMemo(() => {
    const [starts, ends] = [agents.map(({ from }) => from), agents.map(({ to, asks }) => Math.max(to ?? flow.at, ...asks.map((ask) => ask.to ?? flow.at)))];
    return axisOf({ from: Math.min(...starts), to: isNow ? flow.at : Math.max(...ends) }, agents.flatMap(({ worked }) => worked));
  }, [agents, isNow, flow]);
  const picked = agents.find(({ key }) => key === pickedKey) ?? null;
  const [isWhole, setWhole] = useState(false);
  const shown = isWhole ? agents : shownFirst(agents, agentsAtFirst, pickedKey);

  const drawing = useDrawing();
  const crew = useRef<HTMLDivElement>(null);
  const figures = useSame(drawing === 'none' ? [] : figuresOf(agents, chats, isLast));
  const lines = shown.filter(({ depth }) => depth > 0).length;
  const drawn = drawing !== 'none' && lines > 0 && lines <= mostDrawn ? drawing : null;
  const leader = { agent: agents[0]?.chat.adapter ?? '', name: agents[0] ? nameOf(agents[0]) : '' };

  const hasViews = useFeature('flow-views');
  const [wanted, setView] = useKept<(typeof views)[number]>('flow view', 'lanes');
  const view = hasViews ? wanted : 'lanes';
  const cut = flow.acts.length >= mostActs && <p className="flow-note">{t('flow.last', { count: mostActs })}</p>;

  const press = useCallback((key: string) => {
    pick(key === pickedKey ? null : key);
    // In a narrow panel the log may stand under many agents: what was asked for comes into sight.
    requestAnimationFrame(() => {
      const [it, line] = [box.current, log.current];
      if (!it || !line) return;
      const [view, its] = [it.getBoundingClientRect(), line.getBoundingClientRect()];
      if (key !== pickedKey && its.top > view.bottom - 160) it.scrollTop += its.top - view.bottom + Math.min(320, view.height / 2);
    });
  }, [pickedKey, pick]);

  return (
    <div className="flow">
      <div className="flow-in" ref={box} data-view={view === 'lanes' ? undefined : view}>
        <div className="flow-who" ref={who}>
          <Top agents={agents} part={part} parts={parts} isGoal={isGoal} now={flow.at} onPart={(id) => { setPart(id); pick(null); setWhole(false); }} />
          {hasViews && <div className="flow-views"><Choice name={t('path.view')} value={view} options={views.map((value) => ({ value, label: t(`path.views.${value}`) }))} onChange={setView} /></div>}
          {view === 'steps' ? <><Own is="FlowSteps" agents={agents} axis={axis} now={flow.at} isLive={isNow} />{cut}</> : view === 'costs' ? <Own is="FlowCosts" agents={agents} /> : <>
          <div className="flow-crew" ref={crew} data-drawn={drawn ?? undefined}>
            <div className="flow-head"><Times axis={axis} now={flow.at} isLive={isNow} />{(['time', 'context', 'tokens'] as const).map((one) => <small key={one} aria-hidden="true">{t(`flow.columns.${one}`)}</small>)}</div>
            <ul aria-label={t('flow.who')} onKeyDown={step}>
              {shown.map((agent, at) => <AgentLine key={agent.key} agent={agent} axis={axis} now={flow.at} isLast={isLast || flow.turns.findLast(({ chatId }) => chatId === agent.chat.chatId) === agent.turns.at(-1)} isOn={agent === picked} isFirst={picked && shown.includes(picked) ? agent === picked : at === 0} onPress={press} />)}
            </ul>
            {drawn && <Drawn key={part.id} id={drawn} leader={leader} figures={figures} list={crew} isTray={false} />}
          </div>
          {shown.length < agents.length && <Button kind="bare" label={t('flow.moreAgents', { count: agents.length - shown.length })} onPress={() => setWhole(true)} />}
          <Own is="FlowSums" agents={agents} picked={picked} axis={axis} now={flow.at} onPick={press} />
          </>}
        </div>
        {view === 'lanes' && <div className="flow-what" ref={log}>
          <Log agents={agents} picked={picked} now={flow.at} onEveryone={() => pick(null)} />
          {cut}
        </div>}
      </div>
    </div>
  );
}

/** A menu does not cut, it wraps. */
const shortened = (text: string) => (text.length > 60 ? `${text.slice(0, 59).trimEnd()}…` : text);

/** Which turn this is, and what it came to: agents, time, tokens and how much of the plan it used. */
function Top({ agents, part, parts, isGoal, now, onPart }: { agents: Agent[]; part: Part; parts: Part[]; isGoal: boolean; now: number; onPart(id: string): void }) {
  const { tokens, share, price, byKey } = costOf(agents.flatMap(({ turns }) => turns));
  const nameOf = (one: Part) => (one.id === null ? t(isGoal ? 'flow.part.goal' : 'flow.part.chat') : one === parts[0] ? t('flow.part.last') : nameOfPart(one, now));
  const factOf = ({ asked }: Part) => moment(asked!.from, now);
  const facts = [
    t('flow.agents', { count: agents.length }), lasted(timeOfAll(agents)), tokens > 0 && t('flow.tokens', { tokens: short(tokens) }), share !== null && share > 0 && t('flow.ofWeek', { share: partOf(share) }),
    byKey && (price === null ? t('stats.noPriceShort') : moneyOf(price)),
  ].filter((one) => one !== false);
  return (
    <header className="flow-top">
      <Menu
        button={<Open name={nameOf(part)} hint={t('flow.part.choose')} />} find={parts.length > 10}
        items={[...(isGoal ? [{ label: nameOf(all), on: part === all, onPress: () => onPart('all') }, 'line' as const] : []), ...parts.map((one, at) => ({ label: shortened(nameOf(one)), fact: factOf(one), on: one.id === part.id, onPress: () => onPart(at === 0 ? 'last' : one.id!) })), ...(isGoal ? [] : ['line' as const, { label: nameOf(all), on: part === all, onPress: () => onPart('all') }])]}
      />
      <p>{facts.map((fact) => <span key={fact}>{fact}</span>)}</p>
    </header>
  );
}

const steps: Record<string, (at: number, last: number) => number> = { ArrowDown: (at, last) => Math.min(last, at + 1), ArrowUp: (at) => Math.max(0, at - 1), Home: () => 0, End: (_, last) => last };
/** Up and down go from agent to agent, Tab goes on to the log. */
function step(event: KeyboardEvent<HTMLElement>): void {
  const go = steps[event.key];
  const lines = [...event.currentTarget.querySelectorAll('button')];
  const at = lines.indexOf(document.activeElement as HTMLButtonElement);
  if (!go || at < 0) return;
  event.preventDefault();
  lines[go(at, lines.length - 1)]!.focus();
}
