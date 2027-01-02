import { AwaySeenSchema, type Away } from '../protocol/stats.ts';
import type { Topic } from '../protocol/wire.ts';
import { check, type Route } from './http.ts';
import { plain, unmarked } from './plain.ts';
import type { Store } from './store/open.ts';

const minute = 60_000;
/** Who is gone for less is only at another window. */
const least = 60 * minute;
/** After a holiday the newest of it says enough, and all else stands in the list. */
const longest = 14 * 24 * 60 * minute;
/** shortcut: what goes beyond it is the oldest of what is done, and is neither told nor counted; a number of them, once somebody has so many. */
const mostLines = 200;
const lastThere = 'was-there';
const kept = 'away';

type Period = Pick<Away, 'from' | 'to'>;
const isIn = ({ from, to }: Period, at: number) => at > from && at <= to;
const order: Record<Away['lines'][number]['is'], number> = { asks: 0, failed: 1, ready: 2, stopped: 3, landed: 4, done: 4 };

/** Notices that nobody was at any screen for a while, and tells whoever comes back what ended, failed or waits since. */
export function awayOn({ store, now, news }: { store: Store; now(): number; news(topic: Topic): void }) {
  let last = (store.settings.get('all', lastThere) as number | null) ?? null;
  let noted = last ?? 0;
  /** Those nobody has seen the end of yet, the oldest first. Between two of them somebody was there. */
  const absences = () => (store.settings.get('all', kept) as Period[] | null) ?? [];

  /** A page is looked at, or something was pressed. */
  function isThere(): void {
    try {
      const at = now();
      const was = last;
      last = at;
      const isBack = was !== null && at - was >= least;
      // Not at each move of a hand: after a kill it is a minute too old at most. A clock that was set back is noted at once.
      if (!isBack && at >= noted && at - noted < minute) return;
      noted = at;
      store.inOne(() => {
        store.settings.set('all', lastThere, at);
        if (isBack) store.settings.set('all', kept, [...absences().filter(({ to }) => to > at - longest), { from: Math.max(was, at - longest), to: at }]);
      });
      if (isBack) news('away');
    } catch (error) {
      // Nothing a person does may fail by this.
      console.error('That somebody is back could not be noted:', error);
    }
  }

  function linesIn(periods: Period[]): Away['lines'] {
    const isThen = (at: number) => periods.some((one) => isIn(one, at));
    const goals = store.goals.list().filter(({ changedAt, state }) => isThen(changedAt) && state !== 'dropped');
    const ofGoals = goals.flatMap((goal): Away['lines'] => {
      const is = goal.state === 'needs-you' ? 'asks' : goal.state === 'ready' ? 'ready' : goal.state === 'done' ? 'landed' : null;
      const lead = store.chats.get(goal.leadChatId);
      return is && lead && lead.archivedAt === null ? [{ is, chatId: lead.id, goalId: goal.id, adapter: lead.adapter, title: goal.title, at: goal.changedAt, said: is === 'asks' && goal.question ? plain(goal.question.text, 160) : null }] : [];
    });
    const told = new Set(ofGoals.map(({ chatId }) => chatId));
    const ended = store.stats.endedIn(periods[0]!.from, periods.at(-1)!.to).filter(({ at }) => isThen(at));
    const ofChats = [...Map.groupBy(ended, ({ chatId }) => chatId)].flatMap(([chatId, turns]): Away['lines'] => {
      const { body, at } = turns.at(-1)!;
      const hasFailed = body.how === 'failed' || body.how === 'lost';
      const chat = store.chats.get(chatId)!;
      if (chat.state === 'asking' || (told.has(chatId) && !hasFailed)) return [];
      const counts = turns.flatMap((turn) => turn.body.counts ?? []);
      const sum = (name: 'added' | 'removed') => counts.reduce((all, one) => all + (one[name] ?? 0), 0);
      const said = hasFailed ? body.error?.text : firstLineOf(store.stats.lastSaid(chatId) ?? '');
      return [{
        is: hasFailed ? 'failed' : body.how === 'stopped' ? 'stopped' : 'done', chatId, goalId: null, adapter: chat.adapter, title: chat.title, at, said: said ? plain(said, 160) : null,
        ...(counts.length > 0 && { files: new Set(counts.map(({ path }) => path)).size, added: sum('added'), removed: sum('removed') }),
      }];
    });
    const open = store.asks.listOpen().filter(({ askedAt }) => isThen(askedAt)).toSorted((a, b) => a.askedAt - b.askedAt);
    const asking = [...Map.groupBy(open, ({ chatId }) => chatId)].flatMap(([chatId, asks]): Away['lines'] => {
      // Its next question comes once this one is answered.
      const { ask, askedAt } = asks[0]!;
      const [chat] = store.chats.lines([chatId]);
      // What a subagent asks is for the agent it works for, until that has passed it on.
      return chat && chat.archivedAt === null && (!chat.helper || chat.helper.asks === 'person') ? [{ is: 'asks', chatId, goalId: null, adapter: chat.adapter, title: chat.title, at: askedAt, said: questionIn(ask) }] : [];
    });
    return [...asking, ...ofGoals, ...ofChats].sort((a, b) => order[a.is] - order[b.is] || b.at - a.at).slice(0, mostLines);
  }

  function answer(): Away | null {
    const all = absences();
    const lines = all.length > 0 ? linesIn(all) : [];
    if (lines.length === 0) return null;
    // One in which nothing came of anything is no part of it.
    const told = all.filter((one) => lines.some(({ at }) => isIn(one, at)));
    return { from: told[0]!.from, to: told.at(-1)!.to, time: told.reduce((sum, { from, to }) => sum + to - from, 0), lines };
  }
  const routes: Route[] = [
    { method: 'GET', path: '/api/away', for: 'device', run: () => ({ body: answer() }) },
    {
      method: 'POST', path: '/api/away', for: 'device',
      run({ body }) {
        const seen = check(AwaySeenSchema, body).to;
        // Another absence may have come since that page was drawn.
        store.settings.set('all', kept, absences().filter(({ to }) => to > seen));
        news('away');
        return { body: answer() };
      },
    },
  ];
  return { isThere, routes };
}

const firstLineOf = (text: string) => unmarked(text).trim().split('\n')[0]!;
/** What a question asks. Of a permission nothing: its command may hold a password, and stands in the chat. */
function questionIn(ask: ReturnType<Store['asks']['listOpen']>[number]['ask']): string | null {
  return ask.kind === 'question' ? plain(ask.questions[0]?.text ?? '', 160) || null : null;
}
