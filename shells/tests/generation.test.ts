import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { z } from 'zod';
import { ShellAskSchema } from '../../protocol/shells.ts';
import { generation } from '../socket.ts';

/** What each generation of the process understands. A line that stands here is never changed: processes like that may still have somebody's shells. */
const understands: Record<number, string> = {
  2: '036a9460b398a26d',
};

const source = readFileSync(path.join(import.meta.dirname, '../socket.ts'), 'utf8');
/** What the core and a window may say, without the comments. */
function wordsOf(text: string): string {
  const [from, to] = [text.indexOf('export interface Run {'), text.indexOf('export type Fault')];
  assert.ok(from > 0 && to > from && text.slice(from, to).includes('export type Wish ='), 'the wishes stand between Run and Fault');
  const wishes = text.slice(from, to).replace(/\/\*[^]*?\*\/|\/\/.*/g, '').replace(/export const generation = \d+;/, '').replace(/\s+/g, '');
  return createHash('sha256').update(wishes + JSON.stringify(z.toJSONSchema(ShellAskSchema))).digest('hex').slice(0, 16);
}

test('whoever adds a wish or a field raises the generation, so that a process from before an update is not asked for it', () => {
  assert.equal(understands[generation], wordsOf(source), 'What the process of the shells understands has changed: raise `generation` in shells/socket.ts and add a line for it here');
  assert.equal(Math.max(...Object.keys(understands).map(Number)), generation);
  const more = source.replace("| { do: 'end'; id: string }", "| { do: 'end'; id: string; hard?: boolean }");
  assert.notEqual(more, source);
  assert.notEqual(wordsOf(more), wordsOf(source), 'a new field is seen');
  assert.equal(wordsOf(source.replace('/** Ends the program of a chat; its terminal stays. */', '/** Another comment. */')), wordsOf(source), 'a comment is not');
});
