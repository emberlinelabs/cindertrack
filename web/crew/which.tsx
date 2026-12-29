import { useEffect, useRef } from 'react';
import type { ChatLine } from '../../protocol/wire.ts';
import { useTurn } from '../frame/in-focus.ts';
import { leavePage } from '../frame/open-tabs.ts';
import { go } from '../frame/place.ts';
import { useNames } from '../goals/names.ts';
import { useChat, useChatRows, useLists } from '../live/use-store.ts';
import { About, Head, Open } from '../panels/head.tsx';
import { Button } from '../parts/button.tsx';
import { Mark, type MarkState } from '../parts/mark.tsx';
import { Menu, type MenuItem } from '../parts/menu.tsx';
import { moment, t } from '../words/words.ts';
import { howOf, isCalled, marks } from './course.ts';
import { helpersOf } from './helpers.ts';
import { isAtWork, markOf, stateOf } from './state.ts';
import { actIn, inTheMiddle, pathOfAct } from './where.ts';

/** The page of another one is drawn anew, its head and this menu too: then its name has the focus, as the button of any menu has it back. */
let isChosen = false;

/**
 * The first line of the page for subagents: which one stands there, as the menu of all this chat has called, what it runs on, and the way to the
 * middle. Without `about` it is gone, and there are only the others.
 */
export function Which({ chatId, path, name, about }: { chatId: string; path: string; name: string; about?: string }) {
  const turnTo = useTurn(chatId);
  const all = useAll(chatId);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (isChosen && document.activeElement === document.body) button.current?.focus({ preventScroll: true });
    isChosen = false;
  }, []);
  const [atWork, over] = [all.filter(({ isLive }) => isLive).sort((a, b) => a.at - b.at), all.filter(({ isLive }) => !isLive).sort((a, b) => b.at - a.at)];
  const line = ({ path: its, name: label, runsOn, mark, state, at }: One): MenuItem => ({
    label, fact: all.filter((one) => one.name === label).length > 1 ? moment(at) : runsOn, icon: <Mark state={mark} label={state} />, on: its === path, onPress: () => { isChosen = its !== path; turnTo({ view: 'agent', chatId, path: its }); },
  });
  const toMiddle = () => {
    // Without a chat of its own it has this same panel beside it there, and would stand twice on the screen.
    if (actIn(path) !== null) leavePage(chatId);
    go(inTheMiddle({ chatId, path }));
  };
  return (
    <Head>
      {all.some((one) => one.path !== path) ? <Menu button={<Open ref={button} name={name} hint={t('crew.choose')} />} find={all.length > 10} items={[...atWork.map(line), 'line', ...over.map(line)]} />
        : <h2 className="panel-name" title={name}><bdi>{name}</bdi></h2>}
      {about !== undefined && <><About><bdi>{about}</bdi></About><Button kind="bare" label={t('crew.toMiddle')} onPress={toMiddle} /></>}
    </Head>
  );
}

interface One { path: string; name: string; runsOn: string; mark: MarkState; state: string; isLive: boolean; /** Since when it is or was at it. */ at: number }

/** Every subagent of a chat, with a chat of its own or without. shortcut: of those without, the ones in the rows that are here; ask the core for all once somebody misses one of long ago. */
function useAll(chatId: string): One[] {
  const nameOf = useNames();
  const chat = useChat(chatId);
  const { rows } = useChatRows(chatId, false);
  const { chats } = useLists();
  const behind = new Set(chat?.background.map(({ itemId }) => itemId));
  const turns = new Map(rows.flatMap((row) => (row.kind === 'turn' ? [[row.itemId, row] as const] : [])));
  const own = rows.filter(isCalled).map((row): One => {
    const { title, agent, model } = row.body.act;
    const how = behind.has(row.itemId) ? 'running' : howOf(row, turns.get(row.turnId ?? '') ?? null);
    return { path: pathOfAct(row.itemId), name: title, runsOn: agent ?? nameOf({ adapter: chat?.adapter ?? '', model: model ?? null }), mark: marks[how], state: t(how === 'running' ? 'crew.works' : `crew.how.${how}`), isLive: how === 'running', at: row.at };
  });
  const withChat = helpersOf(chats, chatId).filter(({ helper }) => helper !== undefined).map((one: ChatLine): One => ({
    path: one.id, name: one.title, runsOn: nameOf({ adapter: one.adapter, model: one.options.model }), mark: markOf(one), state: stateOf(one), isLive: isAtWork(one), at: one.helper?.beganAt ?? one.createdAt,
  }));
  return [...own, ...withChat];
}
