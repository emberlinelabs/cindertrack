import { expect, test } from 'vitest';
import { shortOf } from '../short-command.ts';

test('a command is said by what it runs, not by the way there', () => {
  expect(shortOf('npm run build:web')).toBe('npm run build:web');
  expect(shortOf('cd ../app; npm run build:web')).toBe('npm run build:web');
  expect(shortOf('cd "/p/my app" && cd web && node tests/demo/sheets.ts')).toBe('node sheets.ts');
  expect(shortOf('cd /p')).toBe('cd p');
});

test('what is left out is never left out without a sign', () => {
  expect(shortOf('npm test && rm -rf build')).toBe('npm test …');
  expect(shortOf('git log | head -3')).toBe('git log …');
  expect(shortOf('node tests/demo/sheets.ts looks screens=agent-screen shapes=cinder,affect')).toBe('node sheets.ts looks …');
  expect(shortOf(`python3 - <<'E'\nprint(1)\nE`)).toBe("python3 - <<'E' …");
});

test('a sign within quotes ends nothing', () => {
  expect(shortOf('git grep -n "one\\|two; three" -- a.md')).toBe('git grep -n "one\\|two; three" -- a.md');
});
