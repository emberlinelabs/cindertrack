import type { Plan } from '../../protocol/services.ts';
import type { Activity, Asked, ByEffort, ChatStats, Stats, Sum } from '../../protocol/stats.ts';
import { chats, goals, projects } from '../frame/show-world.ts';

/** Made-up numbers for show.html: `full`, `young` (a day old), `empty`, `big`. */
export type Size = 'full' | 'young' | 'empty' | 'big';
const minute = 60_000;
const day = 24 * 60 * minute;

const sumOf = (share: number | null, minutes: number, more: Partial<Sum> = {}): Sum => {
  const tokens = share === null ? minutes * 60_000 : share * 160_000_000;
  return {
    turns: Math.max(1, Math.round(minutes / 9)), time: minutes * minute, input: Math.round(tokens * 0.05), cacheRead: Math.round(tokens * 6), cacheWritten: Math.round(tokens * 0.4), output: Math.round(tokens * 0.1),
    share, price: share === null ? null : share * 900, unpriced: 0, byKey: null, warm: 40, cold: 0, lost: { tokens: 0, share: share === null ? null : 0, price: null }, ...more,
  };
};
const nothing: Sum = { ...sumOf(null, 0), turns: 0, warm: 0 };

export function statsOf(size: Size, from: string, to: string): Stats {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const none: Stats = {
    pace: [], from, to, zone, total: nothing, own: nothing, helpers: nothing, days: [], projects: [], agents: [], models: [], chats: [], chatCount: 0, longest: null, before: null, goals: [], landed: { rounds: 0, commits: 0, files: 0, added: 0, removed: 0, list: [] }, meters: [] };
  const today = new Date().toLocaleDateString('sv');
  if (size === 'empty' || (size === 'young' && to < today)) return none;
  const all = [0.021, 0.064, 0, 0.083, 0.042, 0.031, 0.056, 0.02];
  const days: Stats['days'] = [];
  for (let at = new Date(`${from}T12:00`).getTime(), n = 0; at <= Math.min(new Date(`${to}T12:00`).getTime(), new Date(`${today}T12:00`).getTime()); at += day, n++) {
    const name = new Date(at).toLocaleDateString('sv');
    if (all[n % 8] && (size !== 'young' || name === today)) days.push({ day: name, ...sumOf(all[n % 8]! * (size === 'big' ? 2 : 1), 95 + ((n * 137) % 300)) });
  }
  const total = days.reduce((sum, one) => sum + one.share!, 0);
  const split = (parts: number[]) => parts.map((part) => (total * part) / parts.reduce((a, b) => a + b));
  const many = size === 'big' ? 100 : size === 'young' ? 1 : 9;
  const falling = (count: number) => split(Array.from({ length: count }, (_, n) => 1 / (n + 1.4)));
  const long = 'Change how every row of the tables is stored, so that a chat of five thousand turns is not reread each time';
  return {
    ...none,
    total: { ...sumOf(total, 1400), byKey: size === 'young' ? null : { turns: 6, tokens: 3_400_000, price: 8.42 }, cold: size === 'young' ? 0 : 14, lost: { tokens: 2_100_000, share: size === 'young' ? 0 : 0.011, price: null } },
    own: sumOf(total * 0.77, 900), helpers: size === 'young' ? nothing : sumOf(total * 0.23, 500), days,
    projects: falling(size === 'young' ? 1 : size === 'big' ? 40 : 4).map((share, n) => ({ projectId: n > 3 ? `p${n}` : projects[n]!.id, name: n > 3 ? `repo-${n}` : projects[n]!.name, ...sumOf(share, Math.round(share * 9000)) })),
    agents: [{ adapter: 'claude', ...sumOf(total, 1300) }, ...(size === 'young' ? [] : [{ adapter: 'codex', ...sumOf(null, 100) }])],
    models: [['claude', 'Opus 5.6', 0.8], ['claude', 'Sonnet 5.6', 0.19], ['claude', 'Haiku 5', 0.0002]].map(([adapter, model, part]) => ({ adapter: adapter as string, model: model as string, ...sumOf(total * (part as number), Math.round(1300 * (part as number))) }))
      .concat(size === 'young' ? [] : [{ adapter: 'codex', model: 'GPT-6', ...sumOf(null, 100) }, { adapter: 'claude', model: 'Opus 5.6 (API)', ...sumOf(null, 40), byKey: { turns: 6, tokens: 3_400_000, price: 8.42 } }]),
    chats: falling(many).map((share, n) => {
      const { id, projectId, title, adapter } = chats[n % chats.length]!;
      return { chatId: `${id}${n >= chats.length ? n : ''}`, projectId, title: size === 'big' && n % 7 === 2 ? long : title, adapter, model: 'Opus 5.6', at: Date.now() - n * day, helpers: n % 4 === 2 ? 3 : 0, ...sumOf(share, Math.round(share * 9000)) };
    }),
    chatCount: many, longest: { chatId: chats[0]!.id, title: chats[0]!.title, time: 190 * minute }, before: size === 'young' ? null : { ...sumOf(total * 0.8, 1700), days: Math.max(1, days.length), chatCount: Math.ceil(many * 0.7) },
    goals: size === 'young' ? [] : falling(Math.min(goals.length, many)).map((share, n) => ({ goalId: goals[n]!.id, projectId: goals[n]!.projectId, title: goals[n]!.title, state: goals[n]!.state, ...sumOf(share * 0.6, Math.round(share * 5000)) })),
    pace: [{ adapter: 'claude', ...(size === 'big' ? { endsAt: Date.now() + 0.4 * day, why: null } : { endsAt: null, why: size === 'young' ? 'early' as const : 'lasts' as const }) }],
    meters: [{ adapter: 'claude', said: { full: 0.3, young: 0.03, empty: 0, big: 0.91 }[size], reckoned: total }],
  };
}

const unknown = <T extends Sum>(sum: T): T => ({ ...sum, share: null, price: null, byKey: null, lost: { ...sum.lost, share: null } });
/** The same, as if one provider had used all of it. `said`: how much of its plan, null: it does not say what that holds. */
export function ofProvider(all: Stats, adapter: string, said: number | null): Stats {
  const kinds = ['large', 'small', 'mini'];
  // Two thirds of what it says came from here.
  const part = ((said ?? 0) * 2) / 3 / (all.total.share || 1);
  const known = <T extends Sum>(sum: T): T => ({ ...sum, share: (sum.share ?? 0) * part, warm: 0, cold: 0 });
  const mine = <T extends Sum>(some: T[], model = (at: number) => kinds[at % 3]): T[] => some.map((one, at) => ({ ...(said === null ? unknown(one) : known(one)), adapter, ...(said === null && 'model' in one && { model: `${adapter}-${model(at)}` }) }));
  const [total, own, helpers] = mine([all.total, all.own, all.helpers]) as [Sum, Sum, Sum];
  return {
    ...all, before: null, total, own, helpers, agents: mine(all.agents.slice(0, 1)), models: mine(all.models.slice(0, 3)), chats: mine(all.chats, () => 'large'), projects: mine(all.projects), goals: mine(all.goals),
    meters: said === null ? [] : [{ adapter, said, reckoned: total.share! }],
  };
}
export const effortsOf = (adapter = 'claude', isKnown = true): ByEffort => ({ efforts: ['high', 'medium', null].map((effort, at) => ({ adapter, effort, ...sumOf(isKnown ? 0.2 / (at + 1) : null, 900 / (at + 1)) })) });

export function planOf(size: Size): Plan {
  const now = Date.now();
  const share = { full: 0.3, young: 0.03, empty: 0, big: 0.91 }[size];
  const resetsAt = now + (size === 'young' ? 6.4 : 3.1) * day;
  if (size === 'empty') return { agents: [] };
  return { agents: [{ adapter: 'claude', label: 'Claude', held: [], meters: [{ id: 'five_hour', span: '5h', only: null, share: 0.2, resetsAt: now + 90 * minute, blocked: false, at: now }, { id: 'seven_day', span: 'week', only: null, share, resetsAt, blocked: false, at: now - 3 * minute }] }] };
}

export function askedOf(size: Size): Asked {
  const one = (kind: Asked['most'][number]['kind'], what: string, count: number, minutes: number, rule = false, at = 2) => ({ kind, what, count, last: Date.now() - minutes * minute, rule, adapter: 'claude', projectId: projects[at]!.id });
  if (size === 'empty') return { count: 0, waited: 0, perGoal: null, most: [] };
  return {
    count: 41, waited: 192 * minute, perGoal: size === 'young' ? null : 1.4,
    most: [one('run', 'npm run lint', 14, 12, true), one('run', 'git push', 9, 95, true, 0), one('question', '', 6, 240), one('run', 'docker …', 5, 700, false, 3), one('change', '', 4, 1600, false, 1), one('other', 'mcp__figma__get_screenshot', 3, 3000, false, 0)],
  };
}

export function activityOf(size: Size): Activity {
  const at = (ago: number) => new Date(Date.now() - ago * day).toLocaleDateString('sv');
  const hours = [3, 0, 5.5, 2, 7, 0, 0, 4, 1, 6, 9, 0.5];
  const days = Array.from({ length: size === 'empty' ? 0 : size === 'young' ? 1 : 84 }, (_, n) => ({ day: at(n), time: hours[(n * 5) % 12]! * 60 * minute, turns: 4 })).filter(({ time }) => time > 0).reverse();
  return { from: at(83), to: at(0), days };
}

export function chatStatsOf(size: Size): ChatStats {
  const count = { full: 14, young: 1, empty: 0, big: 400 }[size];
  const asked = ['The app stutters a little when it opens. Find the cause and fix it all', 'Run the tests again', 'Why does the home page stop altogether after 10 seconds?', 'Measure again on a weak machine'];
  const turns = Array.from({ length: count }, (_, n): ChatStats['turns'][number] => {
    const isHelper = n % 5 === 3;
    const share = [0.004, 0.0007, 0.012, 0.002, 0.0031][n % 5]!;
    return { id: `t${n}`, chatId: isHelper ? `h${n}` : 'smooth', helper: isHelper ? 'Read the drawing code again' : null, asked: asked[n % 4]!, at: Date.now() - (count - n) * 47 * minute, how: n === 6 ? 'failed' : 'done', adapter: isHelper ? 'codex' : 'claude', model: isHelper ? 'GPT-6' : 'Opus 5.6', effort: isHelper ? null : 'high', time: (2 + ((n * 7) % 31)) * minute, output: 9000 + n * 700, tokens: share * 900_000_000, share: isHelper ? null : share, price: isHelper ? null : share * 900, byKey: false };
  });
  const sum = (some: typeof turns): Sum => ({ ...sumOf(some.reduce((all, one) => all + (one.share ?? 0), 0), some.reduce((all, { time }) => all + time, 0) / minute), turns: some.length });
  return { chatId: 'smooth', projectId: projects[0]!.id, title: 'A smoother app', adapter: 'claude', model: 'Opus 5.6', at: turns[0]?.at ?? Date.now(), total: sum(turns), own: sum(turns.filter(({ helper }) => !helper)), helpers: sum(turns.filter(({ helper }) => helper)), takenBack: { turns: size === 'full' ? 1 : 0, tokens: 120_000 }, turns, context: null, folds: [] };
}
