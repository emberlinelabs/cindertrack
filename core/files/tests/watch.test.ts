import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { until } from '../../tests/house.ts';
import { createWatch } from '../watch.ts';
import { openProject } from './help.ts';

async function watched(t: TestContext, files: Record<string, string>, options?: Parameters<typeof createWatch>[0]) {
  const project = openProject(t, files);
  const room = await project.places.room(project.folder);
  const watch = createWatch({ quiet: 20, longest: 200, every: 300, ...options });
  t.after(watch.close);
  const look = async (name: string) => {
    const seen = { told: 0, stop: () => {} };
    seen.stop = watch.watch(await project.places.at(room, name), () => void seen.told++);
    return seen;
  };
  /** Until the system's own watching has begun, which it does not say. */
  const awake = async (seen: { told: number }, touch: (n: number) => void) => {
    const before = seen.told;
    let tries = 0;
    await until(() => {
      if (tries++ % 500 === 0) touch(tries);
      return seen.told > before;
    }, 'the first change');
  };
  return { ...project, watch, look, awake, at: (name: string) => path.join(project.folder, name) };
}

test('a folder tells of new and gone names, a file of new text, also when it is replaced', async (t) => {
  const { look, awake, at } = await watched(t, { 'd/a': 'x', 'd/b': 'x' });
  const [folder, file] = [await look('d'), await look('d/a')];
  await awake(file, () => appendFileSync(at('d/a'), 'y'));
  await awake(folder, (n) => writeFileSync(at(`d/new${n}`), ''));
  let before = file.told;
  writeFileSync(at('d/.next'), 'new');
  renameSync(at('d/.next'), at('d/a'));
  await until(() => file.told > before);
  before = file.told;
  appendFileSync(at('d/a'), 'still seen after it was replaced');
  await until(() => file.told > before);
  before = folder.told;
  rmSync(at('d/b'));
  await until(() => folder.told > before);
});

test('what nobody looks at any more is not watched; one watch serves many', async (t) => {
  const { look, watch, awake, at } = await watched(t, { a: 'x' });
  const [one, two] = [await look(''), await look('a')];
  assert.equal(watch.count(), 1);
  await awake(one, (n) => writeFileSync(at(`b${n}`), ''));
  one.stop();
  one.stop();
  assert.equal(watch.count(), 1);
  const before = one.told;
  await awake(two, () => appendFileSync(at('a'), 'y'));
  assert.equal(one.told, before);
  two.stop();
  assert.equal(watch.count(), 0);
});

test('a flood is gathered into a few words', async (t) => {
  const { look, awake, at } = await watched(t, {});
  const seen = await look('');
  await awake(seen, (n) => writeFileSync(at(`first${n}`), ''));
  const before = seen.told;
  for (let n = 0; n < 3000; n++) writeFileSync(at(`f${n}`), '');
  writeFileSync(at('last'), '');
  await until(() => seen.told > before);
  assert.ok(seen.told - before < 100, `${seen.told - before} for 3000 files`);
});

test('what the system does not tell is seen by a look now and then, and told once', async (t) => {
  const failing = () => {
    throw Object.assign(new Error('no more watches'), { code: 'ENOSPC' });
  };
  const deaf = () => ({ on: () => {}, close: () => {} });
  // Looks without a pause, so that one falls into the moment in which the last is being told of.
  for (const start of Array.from({ length: 20 }, () => [failing, deaf]).flat()) {
    const { look, at } = await watched(t, { 'd/a': 'x' }, { start, every: 1, quiet: 1 });
    const [folder, file] = [await look('d'), await look('d/a')];
    appendFileSync(at('d/a'), 'longer');
    await until(() => file.told > 0);
    mkdirSync(at('d/new'));
    await until(() => folder.told > 0);
    appendFileSync(at('d/a'), 'and longer');
    await until(() => file.told > 1);
    assert.deepEqual([folder.told, file.told], [1, 2]);
  }
});

test('a folder that goes away is told of, and heard again when it comes back', async (t) => {
  const { look, awake, at, watch } = await watched(t, { 'd/a': 'x' }, { every: 40 });
  const [folder, file] = [await look('d'), await look('d/a')];
  await awake(folder, (n) => writeFileSync(at(`d/b${n}`), ''));
  const before = [folder.told, file.told] as const;
  rmSync(at('d'), { recursive: true });
  await until(() => folder.told > before[0] && file.told > before[1]);
  mkdirSync(at('d'));
  await awake(folder, (n) => writeFileSync(at(`d/c${n}`), ''));
  await awake(file, () => writeFileSync(at('d/a'), String(Math.random())));
  assert.equal(watch.count(), 1);
});
