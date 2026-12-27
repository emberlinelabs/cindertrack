// node tests/restart.mjs [--claude] [runs] [kills] [rounds]: a core that is killed over and over leaves the same chats as one that is not.
// Without --claude the agents follow a script; with it ten real `claude` work on a stand-in for their provider. SEED=… runs one again.
import assert from 'node:assert/strict';
import os from 'node:os';

import { claudeCast } from '../core/chats/tests/claude-course.ts';
import { runCourse, scriptedCast } from '../core/chats/tests/course.ts';
import { dice } from '../core/chats/tests/dice.ts';

const isClaude = process.argv.includes('--claude');
const [runs = 1, kills = isClaude ? 20 : 30, rounds = 9] = process.argv.slice(2).filter((word) => word !== '--claude').map(Number);
const castOf = () => (isClaude ? claudeCast({ chats: Number(process.env.CHATS ?? 10), seconds: Number(process.env.SECONDS_EACH ?? 9) }) : scriptedCast);
const middle = (all) => all.toSorted((a, b) => a - b)[all.length >> 1];

const quiet = castOf();
const undisturbed = await runCourse({ cast: quiet, kills: 0, rounds, roll: () => 0 });
const { endings: wanted, ms, memory } = undisturbed;
// Other programs on the machine make every time below longer: 1 for each core is a busy one.
const load = () => `load ${(os.loadavg()[0] / os.availableParallelism()).toFixed(1)} a core`;
console.log(`undisturbed: ${wanted.reduce((sum, { rows }) => sum + rows.length, 0)} rows in ${wanted.length} chats, ${ms} ms, ${load()}`);
if (isClaude) {
  const { cold, warm } = quiet.firstWords;
  console.log(`first word after sending: ${middle(cold)} ms with a runner and claude to start (at most ${Math.max(...cold)}), ${middle(warm)} ms with both there (at most ${Math.max(...warm)})`);
  const { core, runners, below } = memory;
  console.log(`memory: core ${core} MB; ${runners.count} runners, ${runners.each} MB each; ${below.count} claude, ${below.each} MB each`);
}
for (let run = 1; run <= runs; run++) {
  let seed = '';
  const roll = dice({ diagnostic: (words) => (seed = words) });
  try {
    const { endings, kills: killed, ms, starts, memory } = await runCourse({ cast: castOf(), kills, rounds, roll });
    assert.deepEqual(endings, wanted);
    console.log(`run ${run}: ${seed}, ${killed} kills, ${ms} ms, a new core holds all runners after ${middle(starts)} ms (at most ${Math.max(...starts)}), core at most ${memory.core} MB, ${load()}: the same rows, no process left`);
  } catch (error) {
    console.error(`run ${run}: ${seed} failed`);
    throw error;
  }
}
