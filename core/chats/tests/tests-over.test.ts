import assert from 'node:assert/strict';
import { test } from 'node:test';

import { runsTests, testsOver } from '../tests-over.ts';

test('a line that says how far its run is gives the share that is over, and the last one counts', () => {
  const said: [string, number][] = [
    ['✔ a boat leaves (3ms)\n[3/176]\n✔ another (1ms)\n[120/176]\n✔ a third (1ms)\n', 0.68],
    ['  [12/80] [chromium] › board.spec.ts:3:1 › opens\n', 0.15],
    ['collected 9 items\n\ntests/test_board.py ...F.   [ 55%]\n', 0.55],
    ['[gw1] [ 45%] PASSED tests/test_board.py::test_opens\n', 0.45],
    ['        PASS [   0.005s] (12/45) board tests::opens\n', 0.26],
    ['        PASS [   0.005s] ( 99/100) board tests::opens\n  TRY 2 PASS [   0.005s] (100/100) board tests::shuts\n', 1],
    ['   FLAKY 2/2 [   0.005s] (3/4) board tests::shuts\n', 0.75],
    ['.......F....x....                        [ 45%]\n', 0.45],
    ['\r[1/10] [chromium] › a.spec.ts:3:1 › opens\r[5/10] [chromium] › a.spec.ts:9:1 › shuts\r', 0.5],
    [' 3/10 Test  #3: board_opens ......   Passed    0.02 sec\n', 0.3],
    ['...............................  63 / 126 ( 50%)\n', 0.5],
    ['tests/test_board.py::test_opens PASSED                       [ 33%]\n', 0.33],
    ['\u001b[2m[7/10]\u001b[22m\r\n', 0.7],
  ];
  assert.deepEqual(said.map(([text]) => testsOver(text)), said.map(([, share]) => share));
});

test('where only the beginning says how many there are, the lines after it are counted', () => {
  assert.equal(testsOver('Running 8 tests using 2 workers\n\n  ✓  1 [chromium] › a.spec.ts:3:1 › opens (1.2s)\n  ✘  2 [chromium] › a.spec.ts:9:1 › shuts (2s)\n'), 0.25);
  assert.equal(testsOver('Running 4 tests using 1 worker\n  - 1 note about the setup\n  -  1 [chromium] › a.spec.ts:3:1 › opens\n'), 0.25);
  assert.equal(testsOver('running 4 tests\ntest boat::leaves ... ok\ntest boat::sinks ... FAILED\ntest boat::waits ... ignored\n'), 0.75);
  // A second program of tests begins anew, and one without any says nothing.
  assert.equal(testsOver('running 1 test\ntest a ... ok\n\nrunning 2 tests\ntest b ... ok\n'), 0.5);
  assert.equal(testsOver('running 1 test\ntest a ... ok\n\nrunning 0 tests\n'), 1);
  // With dots alone nobody can say which of them are over, and none is not the truth.
  assert.equal(testsOver('running 19 tests\n...................\n'), undefined);
});

test('it is not over before the last one is, never more than all, and unknown where nothing tells', () => {
  assert.equal(testsOver('[999/1000]\n'), 0.99);
  assert.equal(testsOver('Running 1 test using 1 worker\n  ✘  1 a.spec.ts:3:1 › opens (1s)\n  ✓  2 a.spec.ts:3:1 › opens (retry #1) (1s)\n'), 1);
  assert.equal(testsOver('Running 4 tests using 1 worker\n  ✘  1 a.spec.ts:3:1 › opens (1s)\n  ✘  2 a.spec.ts:3:1 › opens (retry #1) (1s)\n  ✓  3 a.spec.ts:3:1 › opens (retry #2) (1s)\n'), 0.25, 'tried again it is the same test');
  for (const text of ['', '✔ a boat leaves (3ms)\nℹ tests 12\n', '[0/0]\n', 'expected 3/4 to be 1\n', 'see [1/2] in the text\n']) assert.equal(testsOver(text), undefined, text);
});

test('the steps of a build before the tests are none of them', () => {
  for (const text of ['[4/4] Building fresh packages...\n', '[120/120] Linking board\n', '[100%] Built target board\n', '[ 50%] Building CXX object board.o\n', '[45/45] Compiling Board\n', 'Build finished [100%]\n', 'Downloading [ 42%]\n']) assert.equal(testsOver(text), undefined, text);
});

test('a line without an end does not hold up the core', () => {
  for (const line of ['1'.repeat(64_000), `[${'1'.repeat(64_000)}`, '1 / '.repeat(16_000), ' '.repeat(64_000), `test ${' ... '.repeat(12_000)}`, '\u001b]'.repeat(32_000), `A${' A'.repeat(32_000)}`]) {
    const from = performance.now();
    assert.equal(testsOver(line), undefined);
    assert.ok(performance.now() - from < 500, line.slice(0, 8));
  }
});

test('a line that runs tests is known by its words', () => {
  const does = ['npm run e2e', 'python -m unittest', 'npm test', 'npm t', 'make check', 'cd ~/app; npm run build > x; npm run test:changed -- main', 'pytest -q', 'npx vitest run', 'cargo nextest run', 'node --test a.ts', './gradlew testDebugUnitTest', 'npx playwright test', 'bin/rspec', 'python -m pytest tests/test_a.py', 'node tests/run.mjs unit'];
  const not = ['npm run dev', 'npm i react@latest', 'tail -f server.log', 'docker compose up', 'node contest.js'];
  assert.deepEqual([does.filter((line) => !runsTests(line)), not.filter(runsTests)], [[], []]);
});
