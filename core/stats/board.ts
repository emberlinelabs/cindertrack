import type { Activity, ChatStats } from '../../protocol/stats.ts';
import { workedIn } from '../../protocol/worked.ts';
import { plans, shareOf } from '../goals/budget.ts';
import { day, dayOf } from '../rounds/clock.ts';
import type { Store } from '../store/open.ts';
import type { Added } from '../store/stats.ts';
import { askedOf } from './flow.ts';
import { costOf } from './prices.ts';
import { noonOf, zoneOf, type Scale } from './scale.ts';
import { sumOf, tokensIn } from './stats.ts';

/** Twelve weeks. */
const shown = 84;

/** The chat a helper works for in the end, by who called whom. */
export function rootOf(parents: Map<string, string>, chatId: string): string {
  let root = chatId;
  for (let up = parents.get(root); up !== undefined; up = parents.get(root)) root = up;
  return root;
}

export function activityOf(store: Store, now: number, projectId: string | null): Activity {
  const zone = zoneOf(store);
  const to = dayOf(now, zone);
  const from = dayOf(noonOf(to, zone) - (shown - 1) * day, zone);
  const days = Map.groupBy(store.stats.byDay({ from, to, projectId }), ({ key }) => key.slice(0, 10));
  return { from, to, days: [...days].map(([name, parts]) => ({ day: name, time: parts.reduce((sum, { time }) => sum + time, 0), turns: parts.reduce((sum, { turns }) => sum + turns, 0) })).sort((a, b) => a.day.localeCompare(b.day)) };
}

/** Null: there is no such chat. */
export function chatStatsOf(store: Store, chatId: string, scale: Scale): ChatStats | null {
  const chat = store.chats.get(chatId);
  if (!chat) return null;
  const zone = zoneOf(store);
  const helperIds = [...store.scheduleRuns.family(chatId)].filter((id) => id !== chatId);
  const names = new Map(store.chats.lines(helperIds).map(({ id, title }) => [id, title]));

  // Each day with the scale of its week, as on the page of all chats.
  const onDay = (adapter: string, name: string) => scale(adapter, noonOf(name, zone));
  const found = Map.groupBy(store.stats.turnsOf([chatId, ...helperIds]), (turn) => turn.chatId);
  const worked = new Map([...found.keys()].map((id) => [id, store.pauses(id)]));
  const timeOf = ({ chatId: id, from, to }: { chatId: string; from: number; to: number | null }) => workedIn(from, to ?? Date.now(), worked.get(id)!);
  // What runs is added up once it is over; here, as in the flow of the chat, it counts already.
  const running = [...found.values()].flat().filter(({ to }) => to === null).map((turn): Added => ({
    key: `${dayOf(Date.now(), zone)}${turn.chatId === chatId ? '' : '+'}`, adapter: turn.adapter, model: turn.model ?? '', byKey: turn.byKey, turns: 1, time: timeOf(turn), ...turn.used, warm: 0, cold: 0, lost: 0,
  }));
  const parts = [...store.stats.ofChats(chatId, helperIds), ...running];
  const summed = (some: Added[]) => sumOf(some, ({ key, adapter }) => onDay(adapter, key.slice(0, 10)));
  const isHelper = ({ key }: Added) => key.endsWith('+');

  const turns = [...found].flatMap(([id, its]) => {
    const asked = askedOf(store.stats.written(id), its);
    return its.map((turn): ChatStats['turns'][number] => {
      const { used, adapter, model, byKey, from, to, how, effort, context } = turn;
      const share = shareOf(used, model, byKey ? null : (plans[adapter] ?? null));
      return {
        id: turn.id, chatId: id, helper: id === chatId ? null : (names.get(id) ?? ''), asked: null, ...asked.get(turn.id), at: from, to, how, adapter, model, effort, byKey, ...(context !== undefined && { context }),
        time: timeOf(turn), output: used.output, tokens: tokensIn(used), price: costOf(used, model ?? ''), share: share === null ? null : share * onDay(adapter, dayOf(to ?? Date.now(), zone)),
      };
    });
  }).sort((a, b) => a.at - b.at);

  const total = summed(parts);
  return {
    chatId, projectId: chat.projectId, title: chat.title, adapter: chat.adapter, model: chat.model ?? chat.options.model, at: chat.createdAt, turns, context: chat.context, folds: store.stats.folds(chatId),
    total, own: summed(parts.filter((part) => !isHelper(part))), helpers: summed(parts.filter(isHelper)),
    takenBack: { turns: Math.max(0, total.turns - turns.length), tokens: Math.max(0, tokensIn(total) - turns.reduce((sum, { tokens }) => sum + tokens, 0)) },
  };
}
