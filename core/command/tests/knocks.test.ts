import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Knocks } from '../../../protocol/services.ts';
import { Refusal } from '../../refusal.ts';
import { askHere } from '../knocks.ts';

const phone = { id: 'k', name: 'iPhone · Safari', words: 'amber otter', until: 300_000, code: 'ABCD' };
/** It came with a code that was made elsewhere. */
const other = { ...phone, id: 'l', name: 'Android · Chrome', words: 'velvet comet', code: 'WXYZ' };

/**
 * A core, and a person who types `types`; what is left out they never type. `looks` says for each time somebody looks which questions are open;
 * the last one stays, but for those answered here. `over`: the core takes no answer any more. `leaves`: Ctrl+C, once so many looks were taken.
 */
function set({ looks, types = [], over = false, leaves = Infinity }: { looks: Knocks['open'][]; types?: string[]; over?: boolean; leaves?: number }) {
  const [sent, asked, said]: [unknown[], string[], string[]] = [[], [], []];
  const left = new AbortController();
  const answered = new Set<string>();
  let [now, looked] = [0, 0];
  const run = askHere({
    core: {
      async call<T>(method: 'GET' | 'POST', where: string, body?: object): Promise<T> {
        if (method === 'POST') {
          const id = where.split('/').at(-1)!;
          sent.push([id, (body as { isLetIn: boolean }).isLetIn]);
          if (over) throw new Refusal(409, 'over', 'This question is over.');
          answered.add(id);
        } else if (++looked >= leaves) left.abort();
        const open = looks.length > 1 ? looks.shift()! : looks[0]!;
        return { open: open.filter(({ id }) => !answered.has(id)), closedUntil: null } as T;
      },
    },
    code: 'ABCD-2345',
    until: 3000,
    left: left.signal,
    ask: (question, signal) => {
      asked.push(question);
      return new Promise((resolve, reject) => {
        if (signal.aborted) return reject(signal.reason);
        signal.addEventListener('abort', () => reject(signal.reason));
        if (types.length > 0) resolve(types.shift()!);
      });
    },
    say: (text) => void said.push(text.trim()),
    now: () => now,
    wait: async () => { now += 1000; await new Promise((next) => setImmediate(next)); },
  });
  return { run, sent, asked, said, time: () => now };
}
const over = 'This question is over. If nobody has said yes in the app, the device was not let in.';

test('a device from outside is asked about where the code was made, by its words, and let in by a yes alone', async () => {
  const yes = set({ looks: [[], [phone]], types: ['y'] });
  await yes.run;
  assert.match(yes.asked[0]!, /iPhone · Safari.*"amber otter"/);
  assert.deepEqual(yes.sent, [['k', true]]);
  for (const typed of ['n', 'no', 'no, yes']) {
    const no = set({ looks: [[phone]], types: [typed] });
    await no.run;
    assert.deepEqual(no.sent, [['k', false]], typed);
    assert.ok(no.time() < 3000, 'its code is used up, so nobody comes any more');
  }
  const unsure = set({ looks: [[phone]], types: ['', 'what?', 'YES'] });
  await unsure.run;
  assert.deepEqual([unsure.asked.length, unsure.sent], [3, [['k', true]]], 'neither yes nor no is no answer');
});

test('it ends with the code when nobody has come', async () => {
  const none = set({ looks: [[]] });
  await none.run;
  assert.deepEqual([none.asked, none.sent, none.said, none.time()], [[], [], [], 3000]);
});

test('whoever came with another code is asked about too, and after that it goes on waiting for the one of its own', async () => {
  for (const [typed, isLetIn] of [['n', false], ['y', true]] as const) {
    const both = set({ looks: [[other, phone]], types: [typed, 'y'] });
    await both.run;
    assert.deepEqual(both.sent, [['l', isLetIn], ['k', true]], 'one after the other');
    const later = set({ looks: [[other], [], [], [phone]], types: [typed, 'y'] });
    await later.run;
    assert.deepEqual(later.sent, [['l', isLetIn], ['k', true]]);
    const alone = set({ looks: [[other]], types: [typed] });
    await alone.run;
    assert.deepEqual([alone.sent, alone.time()], [[['l', isLetIn]], 3000], 'as long as its code is good');
  }
  const elsewhere = set({ looks: [[other], [other], [], [phone]], leaves: 7 });
  await elsewhere.run;
  assert.deepEqual([elsewhere.asked.length, elsewhere.said], [2, [over, 'The question still stands in the app.']], 'one that was answered in the app makes room for the next');
});

test('a question that was answered in the app, or is over, ends here too, and nothing is said that nobody knows', async () => {
  const elsewhere = set({ looks: [[phone], [phone], []] });
  await elsewhere.run;
  assert.deepEqual([elsewhere.sent, elsewhere.said], [[], [over]]);
  // Typed in the moment after somebody else has answered.
  const late = set({ looks: [[phone], []], types: ['y'], over: true });
  await late.run;
  assert.deepEqual([late.sent.length, late.said], [1, [over]]);
  const broken = set({ looks: [[phone]], types: ['y'], over: true });
  await assert.rejects(broken.run, { code: 'over' }, 'one that stands and is not taken is a fault that is told');
});

test('Ctrl+C ends it at once, while it waits for a device and while it asks, and says that the question stands', async () => {
  const waiting = set({ looks: [[]], leaves: 1 });
  await waiting.run;
  assert.deepEqual([waiting.asked, waiting.said], [[], []]);
  const asking = set({ looks: [[other]], leaves: 2 });
  await asking.run;
  assert.deepEqual([asking.sent, asking.said], [[], ['The question still stands in the app.']]);
  const both = set({ looks: [[phone], []], leaves: 2 });
  await both.run;
  assert.deepEqual(both.said, [over]);
});
