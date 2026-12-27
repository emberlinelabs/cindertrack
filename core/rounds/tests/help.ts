import { execFileSync } from 'node:child_process';
import type { TestContext } from 'node:test';

import type { Script } from '../../../adapters/testkit/scripted.ts';
import { ScheduleWishSchema, type RoundRun, type Schedule, type ScheduleWish } from '../../../protocol/rounds.ts';
import type { Clock } from '../../chats/clock.ts';
import { openWorld, soon, until } from '../../chats/tests/world.ts';
import type { CoreOptions } from '../../core.ts';
import type { Word } from '../../push/bell.ts';

/** The real clock, which a test can put forward. */
export function jumpingClock(): Clock & { jump(ms: number): void } {
  let ahead = 0;
  const now = () => Date.now() + ahead;
  return {
    now,
    jump: (ms) => void (ahead += ms),
    at(time, work) {
      const timer = setInterval(() => {
        if (now() < time) return;
        clearInterval(timer);
        work();
      }, 5);
      return () => clearInterval(timer);
    },
  };
}

export const hour = 60 * 60_000;
export const daily = { kind: 'clock', cron: '0 9 * * *' } as const;
export const wish = (part: Partial<ScheduleWish> = {}): ReturnType<typeof ScheduleWishSchema.parse> =>
  ScheduleWishSchema.parse({ projectId: 'p', name: 'Standup', prompt: 'work', adapter: 'scripted', begins: { kind: 'hand' }, zone: 'UTC', isOn: true, ...part });

/** A core with real runners and a clock of its own. */
export async function roundsWorld(t: TestContext, script: Script = {}, ports: CoreOptions['rounds'] = {}) {
  const clock = jumpingClock();
  const world = await openWorld(t, script, { ...soon, clock, rounds: { isOnline: () => true, isTight: () => false, ...ports } });
  const told: Word[] = [];
  const seen = new Set<string>();
  const listen = () => world.core.rounds.toPerson({ ring: (word) => void told.push(word), sees: (chatId) => seen.has(chatId) });
  listen();
  const more = {
    clock, told, seen,
    make: (part: Partial<ScheduleWish> = {}) => world.core.rounds.make(wish(part)),
    shown: (id: string): Schedule => world.core.rounds.line(id),
    runs: (id: string): RoundRun[] => world.core.rounds.runs(id),
    /** The core ends and another one begins, so much later. */
    async away(ms = 0): Promise<void> {
      await world.restart(() => clock.jump(ms));
      listen();
    },
    /** Puts the clock to just before the next time and waits for it. */
    async toNext(id: string): Promise<void> {
      clock.jump(world.core.rounds.line(id).next[0]! - clock.now() + 1);
    },
    over: (id: string, count: number) => until(`${count} runs of ${id} are over`, () => more.runs(id).filter(({ state }) => state === 'over').length >= count && more.runs(id)),
    hows: (id: string) => more.runs(id).map(({ how }) => how),
  };
  return Object.assign(world, more);
}

export function withGit(folder: string): (...words: string[]) => string {
  const git = (...words: string[]) => execFileSync('git', ['-C', folder, '-c', 'user.name=T', '-c', 'user.email=t@example.com', ...words], { encoding: 'utf8' }).trim();
  git('init', '-q', '-b', 'main');
  git('commit', '-q', '--allow-empty', '-m', 'first');
  return git;
}
