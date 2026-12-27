import { order } from '../../protocol/orders.ts';
import type { Chat } from '../store/chats.ts';
import type { Book, GoalNow, Ports } from './book.ts';
import { nextCap, plans, spent, workOf, type Reading, type Turn } from './budget.ts';

const day = 24 * 60 * 60_000;

export type Caps = ReturnType<typeof capsOn>;

/** Watches what goals and chats use of the plan's week, and stops them at their caps. */
export function capsOn({ store, settings, turns, pause, send, scale }: Ports, book: Book) {
  function readingsSince(adapters: string[], since: number): Record<string, Reading[]> {
    return Object.fromEntries(adapters.map((adapter) => {
      const meter = plans[adapter]?.meter;
      return [adapter, meter ? store.planReadings.since(adapter, since).filter(({ id }) => id === meter) : []];
    }));
  }

  function spentBy(chatIds: Set<string>, since: number, until = Infinity) {
    const mine = turns(since - day, [...chatIds]);
    const readings = readingsSince([...new Set(mine.map(({ adapter }) => adapter))], since - day);
    // Only beside a reading does it matter who else worked. shortcut: then all turns since are looked through; keep sums once that is thousands a day.
    const all = Object.values(readings).some(({ length }) => length > 0) ? turns(since - day) : mine;
    // Turns outside the time are somebody else's: a reading from before them says nothing about those within.
    const within = all.map((turn) => ((turn.to ?? Infinity) > since && turn.from < until ? turn : { ...turn, chatId: '' }));
    return { ...spent(chatIds, within, readings, scale), turns: within };
  }

  const chatsOf = (goal: GoalNow) => book.withHelpers(store.goalChats.ofGoal(goal.id).map(({ chatId }) => chatId));

  /** shortcut: two goals open in one chat each count its turns whole; split them when people work that way. */
  function ofGoal(goal: GoalNow) {
    const chatIds = chatsOf(goal);
    return { ...spentBy(chatIds, goal.roundAt ?? goal.createdAt, goal.endedAt ?? undefined), chatIds };
  }

  function capOfChat({ leadChatId, projectId }: Pick<GoalNow, 'leadChatId' | 'projectId'>): number | null {
    const { chat } = settings.of(projectId).caps;
    // What the person agreed to for this chat, unless the setting has become larger.
    return chat === null ? null : Math.max(chat, Number(store.settings.get(leadChatId, 'cap') ?? 0));
  }

  /** What a chat and all its helpers have used since it began. */
  function ofChat({ id, projectId, createdAt }: Pick<Chat, 'id' | 'projectId' | 'createdAt'>): { used: number | null; cap: number | null; paid?: number | null } {
    const { share, paid } = spentBy(book.withHelpers([id]), createdAt);
    return { used: share, ...(paid && { paid: paid.price }), cap: capOfChat({ leadChatId: id, projectId }) };
  }

  function pauseThose(chatIds: Set<string>, all: Turn[]): void {
    const atWork = new Set(all.filter((turn) => turn.to === null && chatIds.has(turn.chatId)).map(({ chatId }) => chatId));
    for (const chatId of atWork) pause(chatId, 'after-act');
  }

  /** The two caps that hold for a goal, and what counts for each. */
  function both(goal: GoalNow) {
    const mine = ofGoal(goal);
    const lead = store.chats.get(goal.leadChatId)!;
    const family = book.withHelpers([lead.id]);
    return [
      { of: 'goal' as const, cap: goal.capShare, used: mine, chatIds: mine.chatIds, ask: 'goal.goalCap' as const },
      { of: 'chat' as const, cap: capOfChat(goal), used: spentBy(family, lead.createdAt), chatIds: family, ask: 'goal.chatCap' as const },
    ] as const;
  }

  function check(goal: GoalNow): void {
    const all = both(goal);
    if (all[0].used.share !== goal.usedShare) store.goals.change(goal.id, { usedShare: all[0].used.share });
    const say = book.say();
    for (const { of, cap, used, chatIds, ask } of all) {
      const work = workOf(used);
      if (cap === null || work === null || work < cap) continue;
      if (goal.state === 'working') {
        const next = nextCap(cap, work);
        book.ask(goal.id, { text: say(ask, { cap: book.share(cap), next: book.share(next) }), options: [say('goal.useMore'), say('goal.noMore')], about: { kind: 'cap', of, next } });
      }
      pauseThose(chatIds, used.turns);
      return;
    }
  }

  return {
    ofGoal,
    ofChat,
    spentBy,
    /** The share that is left until the nearer cap; Infinity without a cap or a meter. */
    left: (goal: GoalNow): number => Math.min(...both(goal).map(({ cap, used }) => (cap === null ? Infinity : cap - (workOf(used) ?? -Infinity)))),
    /** To be called when a chat has used something. */
    look(chatId: string): void {
      for (const goal of store.goals.openOf(store.chats.lineage(chatId)) as GoalNow[]) {
        const isStopped = goal.state === 'needs-you' && goal.question?.about.kind === 'cap';
        if (goal.state === 'working' || isStopped) check(goal);
      }
    },
    /** The person agreed to the next step. */
    raise(goal: GoalNow, of: 'goal' | 'chat', next: number): void {
      store.inOne(() => {
        if (of === 'goal') store.goals.change(goal.id, { capShare: next });
        else store.settings.set(goal.leadChatId, 'cap', next);
        for (const one of of === 'goal' ? [goal] : (store.goals.openOf([goal.leadChatId]) as GoalNow[])) {
          const { question } = one;
          if (one.leadChatId === goal.leadChatId && question?.about.kind === 'cap' && question.about.of === of) book.go(one.id, 'working');
        }
        send(goal.leadChatId, order(of === 'goal' ? 'moreForGoal' : 'moreForChat'));
      });
    },
  };
}
