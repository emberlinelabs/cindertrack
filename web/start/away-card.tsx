import { useState } from 'react';
import { AwaySchema, type Away } from '../../protocol/stats.ts';
import type { ChatLine } from '../../protocol/wire.ts';
import { asksPerson } from '../crew/state.ts';
import { addressOf, go, type Place } from '../frame/place.ts';
import { clockOf } from '../list/times.ts';
import { putAnswer, useAnswer } from '../live/answers.ts';
import { ask } from '../live/ask.ts';
import { useLists } from '../live/use-store.ts';
import { Button } from '../parts/button.tsx';
import { Counts } from '../parts/counts.tsx';
import { Mark, type MarkState } from '../parts/mark.tsx';
import { Pane } from '../parts/pane.tsx';
import { dated, facts, t, took } from '../words/words.ts';
import './away-card.css';

const address = '/api/away';
const atFirst = 5;
type Line = Away['lines'][number];

const marks: Record<Line['is'], MarkState> = { asks: 'asks', failed: 'failed', ready: 'ready', stopped: 'unchecked', landed: 'done', done: 'done' };
const says = { asks: 'goal.groups.needsYou', failed: 'flow.how.failed', ready: 'goal.groups.ready', stopped: 'flow.how.stopped', landed: 'goal.groups.done', done: 'flow.how.done' } as const;
const placeOf = ({ goalId, chatId }: Line): Place => (goalId ? { view: 'goal', goalId } : { view: 'chat', chatId });

/** What was answered or sent back since, from another device or here, waits no more. */
function isStillSo({ is, goalId, chatId }: Line, chats: ChatLine[], goals: { id: string; state: string }[]): boolean {
  if (is === 'asks') return goalId ? goals.find(({ id }) => id === goalId)?.state === 'needs-you' : chats.some((chat) => chat.id === chatId && asksPerson(chat));
  return is !== 'ready' || goals.find(({ id }) => id === goalId)?.state === 'ready';
}

/** What became of the chats while nobody was at any screen: those that need the person first, each with the way there. It stays until it was seen. */
export function AwayCard() {
  const { value } = useAnswer(AwaySchema, address);
  const { chats, goals } = useLists();
  const [isAll, setAll] = useState(false);
  const lines = value?.lines.filter((line) => isStillSo(line, chats, goals)) ?? [];
  if (!value || lines.length === 0) return null;
  const count = (...kinds: Line['is'][]) => lines.filter(({ is }) => kinds.includes(is)).length;
  const sums = [['needs', count('asks', 'ready')], ['failed', count('failed')], ['done', count('done', 'landed')]] as const;
  const shown = isAll ? lines : lines.slice(0, atFirst);
  const seen = async () => putAnswer(address, await ask(AwaySchema, address, { method: 'POST', body: { to: value.to } }));
  return (
    <div className="away-card">
      <Pane
        name={t('away.name')} note={took(value.time)} end={facts(...sums.map(([name, many]) => many > 0 && t(`away.${name}`, { count: many })))}
        foot={<>{lines.length > shown.length && <Button kind="bare" label={t('flow.more', { count: lines.length - shown.length })} onPress={() => setAll(true)} />}<Button label={t('goal.allSeen')} onPress={seen} /></>}
      >
        <Course lines={lines} from={value.from} to={value.to} />
        <ul>
          {shown.map((line) => (
            <li key={`${line.goalId ?? line.chatId} ${line.is}`} data-is={line.is}>
              <Mark state={marks[line.is]} label={t(says[line.is])} />
              <div>
                <a href={addressOf(placeOf(line))}><bdi>{line.title}</bdi></a>
                <small>{line.said && <bdi>{line.said}</bdi>}{line.files !== undefined && <span>{t('goal.filesCount', { count: line.files })} <Counts added={line.added ?? 0} removed={line.removed ?? 0} /></span>}</small>
              </div>
              <time>{clockOf(line.at, value.to)}</time>
              {(line.is === 'asks' || line.is === 'ready' || line.is === 'failed') && <Button label={t(`away.act.${line.is}`)} name={facts(t(`away.act.${line.is}`), line.title)} onPress={() => go(placeOf(line))} />}
            </li>
          ))}
        </ul>
      </Pane>
    </div>
  );
}

/** When each of it happened, from when one left to when one came back. The same stands in the lines under it. */
function Course({ lines, from, to }: { lines: Line[]; from: number; to: number }) {
  const clock = (at: number) => (new Date(from).toDateString() === new Date(to).toDateString() ? dated(at, { hour: '2-digit', minute: '2-digit' }) : clockOf(at, to));
  return (
    <div className="course" aria-hidden="true">
      <small>{clock(from)}</small>
      <span>{lines.map((line) => <i key={`${line.goalId ?? line.chatId} ${line.is}`} data-is={line.is} style={{ insetInlineStart: `${(((line.at - from) / Math.max(1, to - from)) * 100).toFixed(2)}%` }} />)}</span>
      <small>{clock(to)}</small>
    </div>
  );
}
