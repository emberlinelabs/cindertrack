import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { ProofKind } from '../../../protocol/goals.ts';
import { levels, stillMissing, wants } from '../levels.ts';

const files = (count: number, lines: number) => Array.from({ length: count }, (_, at) => ({ path: `src/${at}.ts`, added: at === 0 ? lines : 0, removed: 0 }));
const one = (path: string, lines = 3) => [{ path, added: lines, removed: 0 }];

test('Frugal wants tests; Balanced wants read at 201 lines or 6 files, not at 200 and 5; Thorough wants tests, read, tried', () => {
  assert.deepEqual(wants(levels.saver, files(90, 5000)), ['tests']);
  assert.deepEqual(wants(levels.balanced, files(5, 200)), ['tests']);
  assert.deepEqual(wants(levels.balanced, files(5, 201)), ['tests', 'read']);
  assert.deepEqual(wants(levels.balanced, files(6, 200)), ['tests', 'read']);
  assert.deepEqual(wants(levels.balanced, null), ['tests', 'read'], 'what nobody can measure counts as large');
  assert.deepEqual(wants(levels.thorough, files(1, 1)), ['tests', 'read', 'tried']);
});

test('what a program locks its packages with makes no change large, and hides nothing beside it', () => {
  for (const path of ['package-lock.json', 'web/pnpm-lock.yaml', 'tui/Cargo.lock', 'go.sum', 'Gemfile.lock']) assert.deepEqual(wants(levels.balanced, one(path, 4000)), ['tests'], path);
  assert.deepEqual(wants(levels.balanced, [...one('package-lock.json', 4000), ...files(5, 200)]), ['tests']);
  assert.deepEqual(wants(levels.balanced, [...one('package-lock.json', 4000), ...files(5, 201)]), ['tests', 'read']);
  assert.deepEqual(wants(levels.balanced, one('src/door.lock.ts', 4000)), ['tests', 'read'], 'only their own names');
});

test('signing in, the shape of a database and what builds and ships are read however small the change is', () => {
  for (const path of [
    'src/auth/session.ts', 'src/useAuth.ts', 'lib/OAuthClient.java', 'app/sign-in.tsx', 'app/SignIn.tsx', 'login.php', 'core/password_reset.py', 'api/HTTPAuth.go',
    'db/migrations/0004_add.sql', 'prisma/migrations/2026/migration.sql', 'core/migrate.ts',
    '.github/workflows/release.yml', '.gitlab-ci.yml', 'Jenkinsfile', '.circleci/config.yml',
  ]) assert.deepEqual(wants(levels.balanced, one(path)), ['tests', 'read'], path);
  for (const path of ['src/author.ts', 'authors/list.md', 'src/design.ts', 'src/immigration.ts', 'docs/workflows/a.md', 'signs/in.ts']) assert.deepEqual(wants(levels.balanced, one(path)), ['tests'], path);
  assert.deepEqual(wants(levels.saver, one('src/auth.ts')), ['tests'], 'only where the level has others read');
});

test('what was not checked, with a reason, stands in for tests, but never for red ones and never for a reader', () => {
  const proof = (kind: ProofKind, ok: boolean, old = false) => ({ kind, ok, old });
  assert.deepEqual(stillMissing(['tests'], []), ['tests']);
  assert.deepEqual(stillMissing(['tests'], [proof('missing', false)]), []);
  assert.deepEqual(stillMissing(['tests'], [proof('missing', false, true)]), ['tests']);
  assert.deepEqual(stillMissing(['tests'], [proof('tests', false), proof('missing', false)]), ['tests']);
  assert.deepEqual(stillMissing(['tests'], [proof('tests', false), proof('tests', true)]), []);
  assert.deepEqual(stillMissing(['tests'], [proof('tests', true), proof('tests', false)]), ['tests'], 'the last word counts');
  assert.deepEqual(stillMissing(['tests'], [proof('tests', true, true)]), ['tests']);
  assert.deepEqual(stillMissing(['tests', 'read', 'tried'], [proof('tests', true), proof('missing', false)]), ['read', 'tried']);
});
