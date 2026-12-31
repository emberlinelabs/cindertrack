import { memo } from 'react';
import { lineOf } from '../chat/act-words.ts';
import { isUnderWay } from '../crew/state.ts';
import { ModelName } from '../goals/names.ts';
import { helperSaying, type Saying } from '../list/saying.ts';
import { useChat, useLists } from '../live/use-store.ts';
import { Logo } from '../parts/logo.tsx';
import { lowerFirst, share, short, t, withMore } from '../words/words.ts';
import { ownTool } from '../chat/own-tools.ts';
import { costOf, timeOf, type Agent } from './agents.ts';
import type { Axis } from './axis.ts';
import { Lane, laneWords, lasted } from './lane.tsx';
import { toldOf } from './told-of.ts';

export const nameOf = ({ act, chat }: Agent): string => act?.text || chat.title;

function Said({ before, code, words, after }: Saying) {
  return <>{before}{code !== undefined && <code>{code}</code>}{words !== undefined && <bdi>{words}</bdi>}{after}</>;
}

/** What it does now, or how it ended; nothing where nobody can tell. `isLast`: nothing of it came after what is shown. */
function Doing({ agent, isLast }: { agent: Agent; isLast: boolean }) {
  const { act, chat: { chatId, said }, acts, turns, to } = agent;
  const line = useChat(chatId);
  const { chats } = useLists();
  if (act) {
    const now = acts.findLast(({ state }) => state === 'running');
    if (!now) return to === null ? t('crew.works') : t(`flow.how.${act.state === 'ok' ? 'done' : act.state === 'failed' ? 'failed' : 'lost'}`);
    const { before, what, after, isCode } = lineOf(toldOf(now));
    return <>{lowerFirst(before)}{isCode ? <code>{what}</code> : <bdi>{what}</bdi>}{after}</>;
  }
  const helpers = isLast ? chats.filter((one) => one.parentChatId === chatId && isUnderWay(one)).length : 0;
  const isIdle = line?.state === 'resting' || (line?.state === 'working' && line.doing !== null && ownTool(line.doing.kind, line.doing.text) === 'helper_wait');
  if (helpers > 0 && isIdle) return t('flow.waitsFor', { count: helpers });
  const saying = isLast && line && (line.state !== 'resting' || isUnderWay(line)) ? helperSaying(line, undefined) : null;
  if (saying) return <Said {...saying} before={lowerFirst(saying.before)} />;
  const how = turns.at(-1)?.how;
  if (!how) return null;
  return isLast && said && how !== 'running' ? <bdi>{withMore(t(`flow.how.${how}`), said.replace(/\*\*|`/g, ''))}</bdi> : t(`flow.how.${how}`);
}

/** One agent: who it is, when it worked, what it does now. The whole line opens its own log. */
export const AgentLine = memo(function AgentLine({ agent, axis, now, isLast, isOn, isFirst, onPress }: { agent: Agent; axis: Axis; now: number; isLast: boolean; isOn: boolean; /** The way in by Tab. */ isFirst: boolean; onPress(key: string): void }) {
  const { key, chat, act, depth, turns } = agent;
  const context = useChat(act ? '' : chat.chatId)?.context;
  const { tokens } = costOf(turns);
  const [time, full] = [lasted(timeOf(agent)), isLast && context && context.size > 0 ? share(context.used / context.size) : null];
  const model = act ? act.model : chat.model;
  return (
    <li className="flow-agent" data-line="" data-on={isOn || undefined} data-depth={Math.min(3, depth)} data-figure={depth > 0 ? key : undefined}>
      <span className="who">
        <Logo of={chat.adapter} />
        <button type="button" aria-pressed={isOn} tabIndex={isFirst ? 0 : -1} onClick={() => onPress(key)}><bdi>{nameOf(agent)}</bdi></button>
        {model && <small><ModelName adapter={chat.adapter} model={model} /></small>}
        {chat.role && !act && <small>{t(`flow.roles.${chat.role}`)}</small>}
      </span>
      <span className="time">{time}</span>
      <Lane agent={agent} axis={axis} now={now} />
      <span className="unseen">{laneWords(agent, now)}</span>
      <span className="doing"><Doing agent={agent} isLast={isLast} /></span>
      <span className="context">{full !== null && <><span className="in-words">{t('flow.context', { share: full })}</span><span className="in-column" aria-hidden="true">{full}</span></>}</span>
      <span className="tokens">{tokens > 0 && <>{short(tokens)}<span className="unseen"> {t('stats.token')}</span></>}</span>
    </li>
  );
});
