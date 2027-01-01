import type { Adapter } from '../adapters/contract.ts';
import { ownAccount, payerOf } from '../protocol/accounts.ts';
import type { AgentEvent } from '../protocol/events.ts';
import { PlanAskWishSchema, type Plan } from '../protocol/services.ts';
import type { Topic } from '../protocol/wire.ts';
import type { Accounts } from './accounts.ts';
import { check, type Route } from './http.ts';
import { Refusal } from './refusal.ts';
import type { Store } from './store/open.ts';

type Meter = Plan['agents'][number]['meters'][number];

const spans: Record<string, Meter['span']> = { five_hour: '5h', '5h': '5h', day: 'day', '1d': 'day', seven_day: 'week', '7d': 'week', month: 'month', '30d': 'month' };

/** Such as `seven_day_opus` or `spark:7d`: the time a meter reckons over, and what it counts when that is not everything. */
export function readMeter(id: string): Pick<Meter, 'span' | 'only'> {
  const [, before, name, after] = id.match(/^(?:(.+):)?(five_hour|5h|day|1d|seven_day|7d|month|30d)(?:_(.+))?$/) ?? [];
  return { span: name ? spans[name]! : null, only: before ?? after ?? null };
}

/** The same with what the agent itself says of its ids: the one of its week counts everything. */
export const meterOf = (id: string, its: { week: string } | undefined): Pick<Meter, 'span' | 'only'> => (id === its?.week ? { span: 'week', only: null } : readMeter(id));

/** Of two meters that count the whole month only the one that was told last: the other is of an account before, or of a time in which the provider named none. */
export function withOneMonth<Reading extends { id: string; at: number }>(newest: Reading[]): Reading[] {
  const months = newest.filter(({ id }) => { const { span, only } = readMeter(id); return span === 'month' && only === null; });
  const last = Math.max(...months.map(({ at }) => at));
  return newest.filter((one) => !months.includes(one) || one.at === last);
}

const minute = 60_000;
/** A reading that is older is asked for anew by whoever looks. */
const freshFor = 5 * minute;
/** After a refusal nobody asks for so long, then for twice as long, and so on. */
const shortestRest = 5 * minute;
const longestRest = 6 * 60 * minute;
const asksName = (agent: string) => `asks-limits:${agent}`;
const planName = (agent: string) => `plan-name:${agent}`;
/** When the provider last named every limit of the plan. */
const planAt = (agent: string) => `plan-at:${agent}`;
/** How many credits the person says there are in a month. */
const creditsName = (agent: string) => `month-credits:${agent}`;
/** The provider said that the month has no limit, and has not said otherwise since. */
const noMonthName = (agent: string) => `no-month:${agent}`;
/** The meter we reckon ourselves from those credits. No provider whose credits we know calls its own so. */
const ownMonth = 'month';

export interface PlanPorts {
  store: Store;
  agents: {
    named(): Promise<{ id: string; label: string; meters?: { week: string } }[]>;
    adapterFor(id: string): Promise<Adapter>;
    /** As far as it is known. */
    installed(): { id: string; signedIn: boolean | null }[];
  };
  /** Of several accounts with one agent each has a plan of its own. Left out: there is one. */
  accounts?: Pick<Accounts, 'others' | 'ownName' | 'told'>;
  environment(of: { agent: string; account?: string }): NodeJS.ProcessEnv;
  now(): number;
  news(...topics: Topic[]): void;
}

/**
 * What the providers say of their own limits, and which chats wait for one to end. They say it in each turn; where an adapter can ask without one, it
 * is asked when somebody looks and what is known is old. A try that failed changes nothing: the old number stays, with its age.
 */
export function createPlan({ store, agents, accounts, environment, now, news }: PlanPorts) {
  const told = new Map([['held', JSON.stringify(store.shown.held(now()))]]);
  /** Since when each is not asked, for how long, and why. */
  const rests = new Map<string, { until: number; ms: number; why: string }>();
  /** One after the other: each starts a program. */
  const waiting = new Set<string>();
  let queue: Promise<void> = Promise.resolve();
  let isClosed = false;

  const isOn = (id: string) => store.settings.get('all', asksName(id)) !== false;

  /** The accounts of an agent whose plan may be asked for, the person's own first. */
  function signedInTo(id: string): string[] {
    const own = agents.installed().find((one) => one.id === id)?.signedIn;
    const others = accounts?.told(id, { signedIn: null, account: null })?.slice(1) ?? [];
    return [...(own === false ? [] : [ownAccount]), ...others.filter(({ signedIn }) => signedIn === true).map((one) => one.id)];
  }

  /** Those that can be asked. Code that is not on this computer yet is not fetched for that. */
  async function askable(): Promise<Adapter[]> {
    const all = await Promise.all(agents.installed().filter(({ id }) => signedInTo(id).length > 0).map(({ id }) => agents.adapterFor(id).catch(() => null)));
    return all.filter((one) => one?.readLimits !== undefined && one.library?.isThere() !== false) as Adapter[];
  }

  const wasAsked = (payer: string) => store.settings.get('all', planAt(payer)) !== null;
  const creditsOf = (id: string): number | null => {
    const most = store.settings.get('all', creditsName(id));
    return typeof most === 'number' && most > 0 ? most : null;
  };
  const isMonth = (id: string) => id !== ownMonth && readMeter(id).span === 'month' && readMeter(id).only === null;
  /** The provider names a limit of the month itself, in which is also what was used elsewhere: then that one counts. */
  const tellsMonth = (payer: string) => {
    const namedAt = Number(store.settings.get('all', planAt(payer)));
    return store.planReadings.newest(payer).some(({ id, at }) => isMonth(id) && at >= namedAt);
  };
  /** The month is ours to reckon. */
  const isOurs = (payer: string) => store.settings.get('all', noMonthName(payer)) === true && !tellsMonth(payer);
  /** The month of the providers begins everywhere at once. */
  function monthNow(): { from: number; to: number } {
    const day = new Date(now());
    const [from, to] = [0, 1].map((more) => Date.UTC(day.getUTCFullYear(), day.getUTCMonth() + more)) as [number, number];
    return { from, to };
  }
  /**
   * How many credits were used this month after each turn of the chats here, the oldest first. Only the price counts that the provider told, no list of ours.
   * shortcut: a chat that was deleted for good takes along what it used; keep the sums of a month apart once that is noticed.
   */
  function usedOf(payer: string, credit: number): { at: number; used: number }[] {
    let used = 0;
    return store.planSpent.each(payer, monthNow().from, now() + 1).filter(({ byKey }) => !byKey).sort((a, b) => a.to - b.to).map((turn) => ({ at: turn.to, used: used += (turn.price ?? 0) / credit }));
  }
  /** Holds that against the credits the person named, as a meter like all others. It never holds a chat up: that is for the provider to say. A month of which nothing is told yet is told from its first day. */
  function reckon(payer: string, credit: number): void {
    const most = creditsOf(payer);
    if (isClosed || most === null || !isOurs(payer)) return;
    const { from, to: resetsAt } = monthNow();
    const isNew = !store.planReadings.newest(payer).some(({ id, at }) => id === ownMonth && at >= from);
    const turns = usedOf(payer, credit);
    for (const { at, used } of [...(isNew ? turns : []), { at: now(), used: turns.at(-1)?.used ?? 0 }]) {
      store.planReadings.add(payer, [{ id: ownMonth, share: Math.min(1, used / most), resetsAt, blocked: false }], at);
    }
    news('plan');
  }

  function look(adapter: Adapter): void {
    for (const account of signedInTo(adapter.id)) lookAt(adapter, account);
  }
  function lookAt(adapter: Adapter, account: string): void {
    const id = payerOf(adapter.id, account);
    const lastAt = Math.max(-Infinity, ...store.planReadings.newest(id).map(({ at }) => at));
    // Whether the month is ours to reckon only a whole answer says, and turns alone may tell of the shorter limits without an end.
    const isFresh = now() - lastAt < freshFor && (adapter.credit === undefined || wasAsked(id));
    if (isClosed || waiting.has(id) || !isOn(adapter.id) || isFresh || now() < (rests.get(id)?.until ?? 0)) return;
    waiting.add(id);
    queue = queue.then(() => read(adapter, account)).finally(() => waiting.delete(id));
  }

  async function read(adapter: Adapter, account: string): Promise<void> {
    const id = payerOf(adapter.id, account);
    if (isClosed || !isOn(adapter.id)) return;
    try {
      const { limits, plan: name, noMonth } = await adapter.readLimits!(environment({ agent: adapter.id, account }));
      if (isClosed) return;
      // Nothing to say is an answer too: it is not asked again for a while, and what was known stays.
      const rest = { until: now() + freshFor, ms: 0, why: '' };
      if (limits.length === 0 && !noMonth) return void rests.set(id, rest);
      const at = now();
      store.planReadings.add(id, limits, at);
      store.settings.set('all', planAt(id), at);
      store.settings.set('all', planName(id), name ?? null);
      if (noMonth) rests.set(id, rest);
      else rests.delete(id);
      store.settings.set('all', noMonthName(id), noMonth ?? null);
      // Also when the numbers are the same: they are of now.
      told.set(id, JSON.stringify(limits));
      if (noMonth && adapter.credit !== undefined) reckon(id, adapter.credit);
      news('plan');
    } catch (error) {
      if (isClosed) return;
      const ms = Math.min(longestRest, Math.max(shortestRest, 2 * (rests.get(id)?.ms ?? 0)));
      const why = (error as Error).message.split('\n')[0]!.slice(0, 300);
      rests.set(id, { until: now() + ms, ms, why });
      console.error(`The plan of ${id} could not be read, and is not asked for ${Math.round(ms / minute)} minutes: ${why}`);
      news('plan');
    }
  }

  async function plan(): Promise<Plan> {
    const at = now();
    const held = store.shown.only(store.shown.held(at));
    const asked = await askable();
    // What it last said belongs to an account that is not here any more.
    const isOut = new Set(agents.installed().flatMap(({ id, signedIn }) => (accounts?.told(id, { signedIn, account: null }) ?? [{ id: ownAccount, signedIn }]).filter((one) => one.signedIn === false).map((one) => payerOf(id, one.id))));
    const troubleOf = (id: string): string | null => {
      const others = accounts?.others(id) ?? [];
      for (const one of [{ id: ownAccount, name: others.length > 0 ? accounts!.ownName(id) : null }, ...others]) {
        const why = rests.get(payerOf(id, one.id))?.why;
        if (why) return one.name === null ? why : `${one.name}: ${why}`;
      }
      return null;
    };
    const planOf = (id: string, its: { week: string } | undefined, account: string) => {
      const payer = payerOf(id, account);
      // A limit the last whole answer did not name is not one of this plan any more.
      const namedAt = Number(store.settings.get('all', planAt(payer)));
      const meters = (isOut.has(payer) ? [] : withOneMonth(store.planReadings.newest(payer)).filter((reading) => reading.at >= namedAt)).map((reading): Meter => {
        const isOver = reading.resetsAt !== null && reading.resetsAt <= at;
        return { ...reading, ...meterOf(reading.id, its), ...(isOver && { share: 0, blocked: false }) };
      });
      const name = store.settings.get('all', planName(payer));
      const waiting = held.filter((chat) => payerOf(chat.adapter, chat.account) === payer).map(({ chatId, until }) => ({ chatId, until }));
      return { ...(typeof name === 'string' && meters.length > 0 && { plan: name }), meters, held: waiting };
    };
    return {
      agents: (await agents.named()).flatMap(({ id, label, meters: its }) => {
        const own = planOf(id, its, ownAccount);
        const others = (accounts?.others(id) ?? []).map((one) => ({ ...one, ...planOf(id, its, one.id) }));
        const isHeard = [own, ...others].some(({ meters, held: waiting }) => meters.length + waiting.length > 0);
        return isHeard ? [{ adapter: id, label, ...own, ...(others.length > 0 && { accounts: others, accountName: accounts!.ownName(id) }) }] : [];
      }),
      asked: asked.map(({ id, limitsAt, credit }) => ({
        adapter: id, on: isOn(id), at: limitsAt ?? null, trouble: troubleOf(id),
        ...(credit !== undefined && isOurs(id) && { credits: { month: creditsOf(id), used: usedOf(id, credit).at(-1)?.used ?? 0 } }),
      })),
    };
  }

  function tell(key: string, now: unknown): void {
    const text = JSON.stringify(now);
    if (told.get(key) === text) return;
    told.set(key, text);
    news('plan');
  }

  const routes: Route[] = [
    {
      method: 'GET',
      path: '/api/plan',
      for: 'device',
      async run() {
        for (const adapter of await askable()) look(adapter);
        return { body: await plan() };
      },
    },
    {
      method: 'POST',
      path: '/api/plan/:agent',
      for: 'device',
      async run({ params, body }) {
        const adapter = (await askable()).find(({ id }) => id === params.agent) ?? null;
        if (!adapter) throw new Refusal(404, 'no-agent', 'There is no such agent.');
        const { on, credits } = check(PlanAskWishSchema, body);
        if (credits !== undefined) {
          if (adapter.credit === undefined) throw new Refusal(409, 'cannot', 'This agent has no such setting.');
          store.settings.set('all', creditsName(adapter.id), credits);
          // By another number the month went otherwise. Those before it stay as they were.
          store.planReadings.forget(adapter.id, ownMonth, credits === null ? 0 : monthNow().from);
          reckon(adapter.id, adapter.credit);
        }
        if (on !== undefined) store.settings.set('all', asksName(adapter.id), on ? null : false);
        // The person wants it now, whatever went wrong before.
        for (const account of signedInTo(adapter.id)) rests.delete(payerOf(adapter.id, account));
        look(adapter);
        news('plan');
        return { body: await plan() };
      },
    },
  ];
  return {
    routes,
    /** To be called with every event of a chat, after it is in the rows. Agents tell their limits with nearly every answer: only another one is news. */
    heard(chatId: string, event: AgentEvent): void {
      if (event.type === 'limits') {
        const { adapter, options } = store.chats.get(chatId)!;
        tell(payerOf(adapter, options.account), event.limits);
      }
      if (event.type === 'turn-over' || event.type === 'turn-began') tell('held', store.shown.held(now()));
      if (event.type === 'turn-over') {
        const { adapter, options } = store.chats.get(chatId)!;
        const payer = payerOf(adapter, options.account);
        if (creditsOf(payer) !== null) void agents.adapterFor(adapter).then(({ credit }) => { if (credit !== undefined) reckon(payer, credit); }, () => {});
      }
    },
    close(): void {
      isClosed = true;
    },
  };
}
