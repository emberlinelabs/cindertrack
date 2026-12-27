// Lands a goal in a process of its own that ends itself with SIGKILL at the wanted note.
import { appendFileSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { land } from '../land.ts';

const [folder = '', cut = ''] = process.argv.slice(2);
const { goal, order } = JSON.parse(readFileSync(path.join(folder, 'order.json'), 'utf8'));
let notes = 0;
const die = () => process.kill(process.pid, 'SIGKILL');

await land(goal, order, {
  note: async (note) => {
    notes++;
    if (cut === `before note ${notes}`) die();
    appendFileSync(path.join(folder, 'notes'), `${JSON.stringify(note)}\n`, { flush: true });
    if (cut === `after note ${notes}`) die();
  },
  test: async () => ({ ok: true, said: '' }),
  run: async () => {
    appendFileSync(path.join(folder, 'built'), 'built\n');
    return { ok: true, said: '' };
  },
});
