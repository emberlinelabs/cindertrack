// A core with nothing but what a core needs to survive: a journal instead of the database. Tests kill it wherever they like.
import fs from 'node:fs';
import path from 'node:path';

import { findRunners, forgetRunner, openRunner, startRunner, type Hearing, type RunnerHandle } from '../runner-door.ts';

/** `work.json` in its folder: the chat to begin and the messages to send, one after the other. */
const home = process.argv[2]!;
const { input, messages, timing } = JSON.parse(fs.readFileSync(path.join(home, 'work.json'), 'utf8'));
const journal = path.join(home, 'journal.jsonl');

const text = fs.existsSync(journal) ? fs.readFileSync(journal, 'utf8') : '';
const whole = text.slice(0, text.lastIndexOf('\n') + 1);
fs.writeFileSync(journal, whole);
const kept = whole.split('\n').filter(Boolean).map((line) => JSON.parse(line));
const after = kept.findLast((line) => 'seq' in line)?.seq ?? 0;
const done = new Set(kept.map((line) => line.did));
const out = fs.openSync(journal, 'a');
const keep = (lines: unknown[]) => void fs.writeSync(out, lines.map((line) => `${JSON.stringify(line)}\n`).join(''));

const runs = path.join(home, 'run');
let handle: RunnerHandle;
let beginning: Promise<void> | undefined;
const begin = async () => { handle = await startRunner(runs, input, hearing, timing); };
const hearing: Hearing = {
  events(numbered) {
    keep(numbered);
    handle.confirm(numbered.at(-1)!.seq);
  },
  gone(ended) {
    // The core before this one was killed before its runner was born.
    if (ended.why === 'never-began') {
      forgetRunner(handle.folder);
      beginning = begin();
      return;
    }
    keep([{ gone: ended.why }]);
    process.exit();
  },
};
const [found] = await findRunners(runs);
if (found) handle = openRunner(found.folder, after, hearing);
else await begin();
for (const message of messages) {
  if (done.has(message.id)) continue;
  await handle!.do(message.id, { type: 'send', message }).catch(async (error) => {
    if (error.code !== 'gone') throw error;
    await beginning;
    await handle.do(message.id, { type: 'send', message });
  });
  keep([{ did: message.id }]);
}
