import { SquareTerminal } from 'lucide-react';
import { memo, useEffect, useMemo, useRef } from 'react';
import { machineOf } from '../../protocol/machines.ts';
import { OutsideSchema, type OutsideLine } from '../../protocol/outside.ts';
import type { ProjectLine } from '../../protocol/wire.ts';
import { addressOf } from '../frame/place.ts';
import { useClock } from '../list/clock.ts';
import type { Entry } from '../list/order.ts';
import { ago } from '../list/times.ts';
import { useAnswer } from '../live/answers.ts';
import { Logo } from '../parts/logo.tsx';
import { Tip } from '../parts/tip.tsx';
import { said, t } from '../words/words.ts';
import { sorted, stateOf, type OutsideGroup } from './group.ts';
import './in-list.css';

export const outsideWay = '/api/outside';
const shownFirst = 5;
/** Some agents tell of a new chat only when they are asked. */
const askAgainMs = 5 * 60_000;

/** The chats that were begun in the agents' own programs, and what the list says where some could not be read. */
export function useOutside(projects: ProjectLine[]) {
  const { value, error, again } = useAnswer(OutsideSchema, outsideWay);
  // Stands still while nobody sees the page.
  const turn = useClock((now) => Math.floor(now / askAgainMs));
  const asked = useRef(turn);
  useEffect(() => {
    if (asked.current === turn) return;
    asked.current = turn;
    again();
  }, [turn, again]);
  // One of a project whose folder is gone, or that lies on another machine, is in none here.
  const chats = useMemo(() => sorted(value?.chats ?? [], projects.filter(({ id, missing }) => !missing && machineOf(id) === null)), [value, projects]);
  const troubles = useMemo(() => [
    ...(error ? [{ kind: 'says', key: 'outside says', text: t('outside.failed', { why: error.message }) } as const] : []),
    ...(value?.troubles ?? []).map(({ adapter, label, why }) => ({ kind: 'says', key: `outside says:${adapter}`, text: t('outside.agentFailed', { agent: label, why: said(why) }) }) as const),
  ], [value, error]);
  return { ...chats, troubles };
}

/** Those in no project, as the last group of the list. */
export function elsewhereOf(groups: OutsideGroup[], opened: Record<string, boolean>): Entry[] {
  if (groups.length === 0) return [];
  const isOpen = opened.outside ?? false;
  const head: Entry = { kind: 'head', key: 'outside', name: 'outside', count: groups.reduce((sum, { chats }) => sum + chats.length, 0), isOpen };
  if (!isOpen) return [head];
  return [
    head,
    ...groups.flatMap(({ folder, name, chats }): Entry[] => {
      const more = `more:outside:${folder}`;
      const shown = opened[more] ? chats : chats.slice(0, shownFirst);
      return [
        { kind: 'outside-in', key: `outside-in:${folder}`, name, count: chats.length },
        ...shown.map((line): Entry => ({ kind: 'outside', key: `outside:${line.adapter}:${line.id}`, line })),
        ...(shown.length < chats.length ? [{ kind: 'more', key: more, count: chats.length - shown.length } as const] : []),
      ];
    }),
  ];
}

/** One of them: a line like that of a chat, and quieter, as nothing goes on in it here. `project`: its name, where the line has to say it. */
export const OutsideRow = memo(function OutsideRow({ line, project, isOn }: { line: OutsideLine; project?: string; isOn: boolean }) {
  const time = useClock((now) => ago(line.changedAt, now));
  const state = stateOf(line);
  const name = line.title ?? t('outside.noName');
  return (
    <div className="chat-line outside-line" data-heat="older" data-on={isOn || undefined}>
      <a href={addressOf({ view: 'outside', adapter: line.adapter, id: line.id })} draggable={false} data-line="" aria-current={isOn ? 'page' : undefined}>
        <Logo of={line.adapter} />
        <Tip text={name.length > 26 ? name : ''}><b><bdi>{name}</bdi><SquareTerminal className="small" role="img" aria-label={t('outside.from')} /></b></Tip>
        {(project || state) && <span className="under">{project && <span className="where"><bdi>{project}</bdi></span>}{state && <em><bdi>{state}</bdi></em>}</span>}
        <time>{time}</time>
      </a>
    </div>
  );
});
