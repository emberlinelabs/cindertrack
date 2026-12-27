import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { chromium } from 'playwright-core';

import { measure, type Numbers } from '../once.ts';
import { judge, limits, names } from '../run.ts';

const root = path.join(import.meta.dirname, '../../..');
const of = (value: number): Numbers => ({ letter: { value, saw: '' } });

test('every number has a name and a limit', () => {
  assert.deepEqual(Object.keys(names).sort(), Object.keys(limits).sort());
});

test('worse is only what is more than 15 % and more than the runs differ among themselves', () => {
  const verdict = (now: number[], before: number[]) => judge(now.map(of), before.map(of))[0]!.verdict;
  assert.equal(verdict([20, 21, 22], [20, 21, 20]), 'good');
  assert.equal(verdict([26, 27, 28], [20, 21, 20]), 'worse');
  assert.equal(verdict([26, 12, 40], [20, 21, 20]), 'good', 'the runs differ by more');
  assert.equal(verdict([60, 61, 60], [60, 60, 60]), 'over');
});

test('all of it is taken once from a small home, and nothing stays', { skip: !existsSync(chromium.executablePath()) && 'this browser is not installed', timeout: 300_000 }, async (t) => {
  if (!existsSync(path.join(root, 'web/dist/index.html'))) execFileSync('npm', ['run', 'build:web'], { cwd: root, stdio: 'ignore' });
  const top = mkdtempSync(path.join(tmpdir(), 'cindertrack-measure-'));
  t.after(() => rmSync(top, { recursive: true, force: true }));
  const numbers = await measure(top, 'small');
  assert.deepEqual(Object.keys(numbers).sort(), Object.keys(names).sort());
  assert.ok(Object.values(numbers).every(({ value }) => Number.isFinite(value) && value >= 0));
  assert.deepEqual(readdirSync(top).sort(), ['kept', 'made.json']);
});
