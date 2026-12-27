import assert from 'node:assert/strict';
import { test } from 'node:test';
import { landingWords } from '../../goals/landing-words.ts';
import { hearLanguage, languageIn, shareIn, wordsIn } from '../words.ts';

function settings() {
  const kept = new Map<string, unknown>();
  return { get: (_: string, name: string) => kept.get(name) ?? null, set: (_: string, name: string, value: unknown) => void kept.set(name, value) };
}

test('the core speaks the language that was chosen, else that of the browser that came last', () => {
  const rows = settings();
  const language = () => languageIn((name) => rows.get('all', name));
  assert.equal(language(), 'en');
  hearLanguage(rows, 'nl,vi-VN;q=0.9,en;q=0.8');
  assert.equal(language(), 'vi-VN');
  for (const nothing of [undefined, '*', 'nl']) hearLanguage(rows, nothing);
  assert.equal(language(), 'vi-VN', 'a program that says nothing of a language changes nothing');
  rows.set('all', 'push-manner', { language: 'en', hidden: true });
  assert.equal(language(), 'en');
  rows.set('all', 'push-manner', { hidden: true });
  assert.equal(language(), 'vi-VN');
});

test('its words come from the files, by the region’s language too', () => {
  assert.equal(wordsIn('vi-VN')('goal.stopped', { count: 5 }), 'Bị dừng sau 5 phút vì chưa chạy xong');
  assert.equal(wordsIn('en-GB')('goal.stopped', { count: 1 }), 'Stopped after 1 minute: it did not end');
  assert.deepEqual([shareIn('vi', 0.125), shareIn('en', 0.125)], ['12,5%', '12.5%']);
});

test('a landing names at most ten files, and says how many more there are', () => {
  const files = Array.from({ length: 12 }, (_, at) => `f${at}`);
  const stuck = (tag: string) => landingWords(wordsIn(tag)).stuck({ kind: 'conflict', files }, 'main');
  assert.match(stuck('en'), /f8, f9, and 2 more\. Let/);
  assert.match(stuck('vi'), /f8, f9 và 2 file nữa\. Để/);
  const sentence = { key: 'land.merge-push', values: { branch: 'goal/a', into: 'main', server: 'origin', after: 'make', others: 2 } } as unknown as Parameters<ReturnType<typeof landingWords>['willDo']>[0];
  assert.equal(landingWords(wordsIn('en')).willDo(sentence), "Merges goal/a into main and pushes to origin. Then runs make. 2 earlier commits that are not this goal's go along.");
});

test('a landing says when the folder of the person does not have the new code', () => {
  const landed = (here: object) => landingWords(wordsIn('en')).landed({
    how: 'merge-push', commit: 'c', commits: 1, leftOut: [], branch: 'goal/a', into: 'main', server: 'origin/main', here, after: null, worktree: null, request: null,
  } as Parameters<ReturnType<typeof landingWords>['landed']>[0]);
  assert.doesNotMatch(landed({ state: 'up', folder: '/p' }), /\/p/);
  assert.match(landed({ state: 'left', folder: '/p', why: 'open', files: ['a.js'], said: '' }), /\/p does not have the new code yet, because .* a\.js\./);
  assert.match(landed({ state: 'left', folder: '/p', why: 'busy', files: [], said: '' }), /\/p was left as it is/);
});
