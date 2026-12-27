import type { RoundRun, Schedule } from '../../protocol/rounds.ts';
import type { Size } from '../stats/show-world.ts';

/** Made-up schedules for stats/show.html. */
const minute = 60_000;
const hour = 60 * minute;
const day = 24 * hour;
const now = Date.now();
const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
const at = (days: number, hours: number) => new Date(now + days * day).setHours(hours, 0, 0, 0);

let count = 0;
const run = (dueAt: number, how: RoundRun['how'], more: Partial<RoundRun> = {}): RoundRun => {
  const began = !['missed', 'busy', 'asks', 'limit', 'paused', 'no-hub', 'no-need'].includes(how ?? '');
  return {
    id: `r${count++}`, why: 'time', dueAt, beganAt: began ? dueAt + 4000 : null, endedAt: how === null ? null : dueAt + (began ? 11 * minute : 0), state: how === null ? 'running' : 'over', how, note: null, isAsking: false,
    chatId: began ? 'smooth' : null, goalId: null, goalRound: null, refused: 0, changed: null, files: null, found: how === 'done' ? 'All seven pages are faster than yesterday; the slowest is Ember: 16.4 ms' : null, used: { share: began ? 0.004 : null, tokens: 0 }, again: how === 'failed' || how === 'missed', ...more,
  };
};
const one = (id: string, projectId: string, name: string, more: Partial<Schedule> = {}): Schedule => ({
  id, projectId, name, prompt: 'Measure the seven home pages and write the numbers to `measures/home.csv`. For any page more than 5% slower than yesterday, say why.', adapter: 'claude', options: null, begins: { kind: 'clock', cron: '0 7 * * *' }, zone, opens: { kind: 'new' },
  ownFolder: false, quiet: false, checkFirst: null, lateMinutes: null, cap: null, until: { kind: 'off' }, isOn: true, paused: null, isOver: false, next: [at(1, 7), at(2, 7), at(3, 7)], running: null, last: run(at(0, 7) - day, 'done'), runs: 12,
  used: { share: 0.048, tokens: 0 }, trouble: null, refusedCalls: [], proposal: null, createdAt: now - 20 * day, changedAt: now - 20 * day, ...more,
});

export const roundsOfGoal: RoundRun[] = [
  run(at(-1, 9), 'done', { goalId: 'ring', goalRound: 5, changed: false, found: 'Nothing left to shave off: 14.9 ms, as last time' }), run(at(-8, 9), 'done', { goalId: 'ring', goalRound: 4, changed: false, found: 'Measured three times more, still 14.9 ms' }),
  run(at(-15, 9), 'done', { goalId: 'ring', goalRound: 3, changed: true, found: 'The fire ring draws in 14.9 ms, down from 16.4 ms', files: { count: 6, list: ['src/home/ring.tsx', 'src/home/ring-drawing.ts', 'src/home/sleep.ts', 'src/home/ring.test.tsx', 'src/home/coal.ts'].map((path, n) => ({ path, added: 41 - n * 7, removed: n * 3 })) }, used: { share: 0.012, tokens: 0 } }), run(at(-22, 9), 'capped', { goalId: 'ring', goalRound: 2, changed: true, used: { share: 0.02, tokens: 0 } }),
];
const runsOf: Record<string, RoundRun[]> = {
  measure: [
    run(at(0, 7) - day, 'done', { refused: 1 }), run(at(-2, 7), 'missed'), ...[3, 4, 5, 6].map((days) => run(at(-days, 7), 'quiet')), run(at(-7, 7), 'failed', { note: 'Failed to authenticate. API Error: 401 OAuth token has expired' }),
    run(at(-8, 7), 'busy'), run(at(-9, 7), 'done', { why: 'hand' }), run(at(-10, 7), 'limit', { note: 'The limit of the plan is back only at 14:00' }),
  ],
  weekly: roundsOfGoal,
};

export function schedulesOf(size: Size): Schedule[] {
  if (size === 'empty') return [];
  const measure = one('measure', 'cindertrack', 'Measure the home pages every morning', { quiet: true, checkFirst: 'git log --since=yesterday --oneline | grep .' });
  if (size === 'young') return [{ ...measure, last: null, runs: 0, used: { share: null, tokens: 0 } }];
  const all = [
    one('weekly', 'cindertrack', 'The fire ring runs without stutter', { prompt: '', begins: { kind: 'clock', cron: '0 9 * * 3' }, opens: { kind: 'goal', goalId: 'ring', sameChat: false }, cap: 0.02, isOn: false, next: [], paused: { why: 'no-change', at: now - day }, last: roundsOfGoal[0]! }),
    one('today', 'aurora-shop', 'Read the changes of the day again', { begins: { kind: 'clock', cron: '0 18 * * 1-5' }, next: [at(1, 18)], running: run(now - 4 * minute, null) }),
    measure,
    one('checks', 'pulse-api', 'Fix failed checks', { adapter: 'codex', begins: { kind: 'github', what: 'checks' }, next: [], last: run(now - 9 * hour, 'failed', { note: 'npm ci: ETIMEDOUT' }) }),
    one('tokyo', 'pocket-notes', 'Translate new notes', { zone: 'Pacific/Kiritimati', begins: { kind: 'clock', cron: '0 */6 * * *' }, next: [now + 3 * hour] }),
    one('deploy', 'pulse-api', 'Read the logs after a deploy', { adapter: 'pi', begins: { kind: 'call' }, next: [], refusedCalls: [{ why: 'key', count: 3 }, { why: 'paused', count: 1 }] }),
    one('once', 'aurora-shop', 'Turn on holiday prices', { begins: { kind: 'once', at: '2026-12-20T09:00' }, isOn: false, isOver: true, next: [], last: run(at(-4, 9), 'missed') }),
    one('old', 'pocket-notes', 'Check security', { begins: { kind: 'clock', cron: '0 9 1 * 1' }, isOn: false, next: [], paused: { why: 'person', at: now - 3 * day } }),
  ];
  if (size !== 'big') return all;
  return [...all, ...Array.from({ length: 60 }, (_, n) => one(`more${n}`, 'pulse-api', `Sync repo ${n + 1} with the records of last month and send the missing lines again`, { next: [at(2 + n, 7)], isOn: n % 5 !== 0 }))];
}
export const runsOfSchedule = (id: string, size: Size): RoundRun[] =>
  size === 'young' ? [] : size === 'big' ? Array.from({ length: 200 }, (_, n) => run(at(-1 - n, 7), n % 9 === 0 ? 'failed' : n % 3 ? 'quiet' : 'done')) : (runsOf[id] ?? [run(at(-1, 7), 'done')]);
