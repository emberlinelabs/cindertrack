import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { z } from 'zod';

import { faultsIn } from '../fault.ts';
import { finderIn } from '../said.ts';

const find = finderIn(JSON.parse(readFileSync(path.join(import.meta.dirname, '../words/en.json'), 'utf8')));
const wrong = (schema: z.ZodType, value: unknown) => faultsIn(schema.safeParse(value).error!);

test('what does not fit is said as a sentence that names the field and what is wanted, and each can be said in every language', () => {
  const Schema = z.strictObject({
    command: z.object({ name: z.string().min(1).max(60), command: z.string().min(3) }), set: z.record(z.string(), z.string().max(5)), url: z.url(), at: z.number().int().max(23).min(0), days: z.array(z.number()).max(1), kind: z.enum(['a', 'b']), code: z.string().regex(/^\d+$/),
    own: z.string().refine((text) => text === 'x', 'A name has letters only'), on: z.boolean(), either: z.union([z.string(), z.number()]),
  });
  const good = { command: { name: 'a', command: 'abc' }, set: {}, url: 'https://a.b', at: 1, days: [], kind: 'a', code: '1', own: 'x', on: true, either: 1 };
  const cases: [object, string][] = [
    [{ command: { name: 'x'.repeat(61), command: 'abc' } }, 'The name: too long, at most 60 characters fit.'],
    [{ command: { name: '', command: 'abc' } }, 'The name: nothing is written here yet.'],
    [{ command: { name: 'a', command: 'ab' } }, 'The command: too short, at least 3 characters are wanted.'],
    [{ set: { LONGVAL: 'x'.repeat(6) } }, 'LONGVAL: too long, at most 5 characters fit.'],
    [{ url: 'nowhere' }, 'The address: a whole address is wanted, such as https://example.com.'],
    [{ at: 24 }, 'at: at most 23 is possible.'],
    [{ at: -1 }, 'at: at least 0 is needed.'],
    [{ at: 1.5 }, 'at: a whole number is wanted.'],
    [{ at: 'x' }, 'at: a number is wanted.'],
    [{ days: [1, 2] }, 'days: at most 1 is possible.'],
    [{ days: ['x'] }, 'days.0: a number is wanted.'],
    [{ kind: 'c' }, 'kind: it has to be one of these: a, b.'],
    [{ kind: undefined }, 'kind: it has to be one of these: a, b.'],
    [{ code: 'x' }, 'code: it is not written the way it has to be.'],
    [{ code: undefined }, 'code: this is missing.'],
    [{ code: 1 }, 'code: text is wanted.'],
    [{ own: 'y' }, 'A name has letters only'],
    [{ on: 1 }, 'on: this cannot be used here.'],
    [{ either: true }, 'either: this cannot be used here.'],
    [{ more: 1 }, 'more: CinderTrack does not know this here.'],
  ];
  for (const [change, said] of cases) {
    assert.deepEqual(wrong(Schema, { ...good, ...change }), [said]);
    if (said.includes(':')) assert.match(find(said)!.key, /^fault\./, said);
  }
  assert.deepEqual(wrong(Schema, 'x'), ['What was sent: this cannot be used here.']);
  assert.equal(find('The name')!.key, 'fault.fields.name');
});
