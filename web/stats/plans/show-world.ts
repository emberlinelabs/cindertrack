import type { Period, PlanHistory } from '../../../protocol/plan-history.ts';
import type { Plan } from '../../../protocol/services.ts';

/** Made-up plans for `stats/show.html?at=/settings/stats:claude`: a week that was set back, one without use, months, pools, and a provider that said one word only. */
const [hour, day] = [3_600_000, 86_400_000];
const now = Date.now();
type Agent = Plan['agents'][number];
type Meter = Agent['meters'][number];

const meter = (id: string, span: Meter['span'], share: number, resetsIn: number, only: string | null = null): Meter => ({ id, span, only, share, resetsAt: now + resetsIn, blocked: share >= 1, at: now - 4 * 60_000 });
export function plansOf(): Plan {
  const agents: Agent[] = [
    { adapter: 'claude', label: 'Claude', plan: 'Claude Max', held: [], meters: [meter('five_hour', '5h', 0.34, 2.4 * hour), meter('seven_day', 'week', 0.051, 4.3 * day), meter('seven_day_fable', 'week', 0.22, 4.3 * day, 'fable')] },
    { adapter: 'codex', label: 'Codex', plan: 'ChatGPT Plus', held: [], meters: [meter('7d', 'week', 0.02, 6.4 * day)] },
    { adapter: 'opencode', label: 'OpenCode', plan: 'OpenCode Go', held: [], meters: [meter('5h', '5h', 0.91, 1.2 * hour), meter('7d', 'week', 0.83, 2 * day), meter('30d', 'month', 0.44, 11 * day)] },
    { adapter: 'antigravity', label: 'Antigravity', held: [], meters: ['Gemini models', 'Claude and GPT models'].flatMap((pool, at) => [meter(`${pool}:5h`, '5h', 0.1 + at / 3, 3 * hour, pool), meter(`${pool}:7d`, 'week', 0.4 - at / 5, 5 * day, pool)]) },
  ];
  return { agents, asked: agents.map(({ adapter }) => ({ adapter, on: true, at: null, trouble: null })) };
}

/** Rises in steps through the days, more on some than on others. */
function periodOf(resetsIn: number, back: number, days: number, share: number, { spent = [], cutAt }: { spent?: [model: string, price: number | null][]; cutAt?: number } = {}): Period {
  const to = now + resetsIn - back * days * day;
  const from = to - days * day;
  const until = Math.min(now, to);
  const points: Period['points'] = [];
  const parts = Array.from({ length: days * 8 }, (_, at) => 1 + Math.sin(at * 1.7 + back) + (at % 8 > 2 ? 1 : 0));
  const all = parts.reduce((sum, one) => sum + one, 0);
  let level = 0;
  let last = 0;
  const setBack: Period['setBack'] = [];
  const [moved, hours, used] = [[] as (number | null)[], [] as Period['hours'], [] as Period['spent']];
  for (const [at, part] of parts.entries()) {
    const when = from + at * 3 * hour + 60_000;
    if (when > until) break;
    if (cutAt === at) { setBack.push({ at: when, from: level, to: 0 }); level = 0; }
    else level += (part / all) * share;
    const on = Math.floor(at / 8);
    moved[on] = (moved[on] ?? 0) + level - last;
    if (level > last) hours.push({ hour: at * 3, share: level - last });
    last = level;
    points.push({ at: when, share: level });
  }
  moved.forEach((_, on) => spent.forEach(([model, price], index) => { const size = 0.3 + Math.abs(Math.sin(on * 2 + index + back)); used.push({ day: on, model, tokens: Math.round(size * 9e6), price: price === null ? null : size * price }); }));
  return { from, to, share: level, rose: level + setBack.reduce((sum, one) => sum + one.from, 0), setBack, points, days: moved, hours, spent: used };
}

const windowsOf = (count: number) => Array.from({ length: count }, (_, at) => ({ to: now + 2.4 * hour - (count - 1 - at) * 7 * hour, share: Math.abs(Math.sin(at * 1.3)) }));

export function planHistoryOf(adapter: string): PlanHistory {
  const claude: [string, number | null][] = [['claude-opus-5-6', 2000], ['claude-sonnet-5-6', 90], ['claude-haiku-5-5', 0.02]];
  const line = (id: string, span: 'week' | 'month', only: string | null, ahead: number | null, periods: Period[]): PlanHistory['meters'][number] =>
    ({ id, span, only, ahead: ahead === null ? null : { at: periods[0]!.to - (ahead === 1 ? day : 0), share: ahead }, why: ahead === null ? 'early' : 'lasts', periods });
  const histories: Record<string, PlanHistory> = {
    claude: {
      meters: [
        line('seven_day', 'week', null, 0.13, [periodOf(4.3 * day, 0, 7, 2.2, { spent: claude, cutAt: 20 }), ...[0.95, 0.82, 0, 0.6, 0.34].map((share, at) => periodOf(4.3 * day, at + 1, 7, share, { spent: share ? claude : [] }))]),
        line('seven_day_fable', 'week', 'fable', null, [periodOf(4.3 * day, 0, 7, 0.55)]),
      ],
      windows: [{ only: null, last: windowsOf(40) }],
    },
    codex: { meters: [line('7d', 'week', null, null, [{ ...periodOf(6.4 * day, 0, 7, 0), share: 0.02, rose: 0.02, points: [{ at: now - 240_000, share: 0.02 }], days: [0.02], hours: [{ hour: 14, share: 0.02 }], spent: [{ day: 0, model: 'gpt-6.2-sol', tokens: 3.1e6, price: null }] }])], windows: [] },
    opencode: {
      meters: [line('7d', 'week', null, 1, [periodOf(2 * day, 0, 7, 1.15, { spent: [['glm-6', null], ['kimi-k4', null]] }), periodOf(2 * day, 1, 7, 0.4, { spent: [['glm-6', null]] })]), line('30d', 'month', null, 0.7, [periodOf(11 * day, 0, 30, 0.7, { spent: [['glm-6', null], ['kimi-k4', null]] }), periodOf(11 * day, 1, 30, 0.9, { spent: [['glm-6', null]] })])],
      windows: [{ only: null, last: windowsOf(12) }],
    },
    antigravity: {
      meters: ['Gemini models', 'Claude and GPT models'].map((pool, at) => line(`${pool}:7d`, 'week', pool, 0.9, [0, 1, 2].map((back) => periodOf(5 * day, back, 7, 0.9 - at / 2, { spent: at ? [['claude-opus-5-6', null], ['gpt-6', null]] : [['gemini-4-neon', null], ['gemini-helium', null]] })))),
      windows: ['Gemini models', 'Claude and GPT models'].map((only) => ({ only, last: windowsOf(9) })),
    },
  };
  return histories[adapter] ?? { meters: [], windows: [] };
}
