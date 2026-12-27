// A core in a process of its own that ends itself with SIGKILL after so many notes about runs, or before the one after.
import { createCore } from '../../core.ts';

export interface Setup {
  home: string;
  environment: Record<string, string>;
  /** `after 3`, `before 3`; null: it lives until the run is over, says so and waits to be killed. */
  cut: string | null;
}

const { home, environment, cut }: Setup = JSON.parse(process.argv[2]!);
const { scheduleRuns } = createCore({ home, environment: () => environment, address: 'http://127.0.0.1:1/mcp', rounds: { isOnline: () => true } }).store;
const end = () => process.kill(process.pid, 'SIGKILL');

let notes = 0;
for (const name of ['add', 'change'] as const) {
  const write = scheduleRuns[name] as (...given: any[]) => any;
  scheduleRuns[name] = (...given: any[]) => {
    notes++;
    if (cut === `before ${notes}`) end();
    const result = write(...given);
    // Once the step it stands in is through.
    if (cut === `after ${notes}`) queueMicrotask(end);
    else if (given.at(-1).state === 'over') setImmediate(() => process.send?.('over'));
    return result;
  };
}
process.on('disconnect', () => process.exit());
