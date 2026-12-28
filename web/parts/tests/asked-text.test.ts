import { expect, test } from 'vitest';
import { askedIn } from '../asked-text.tsx';

test('the question is told from what leads to it, and a text that holds no end of a sentence stays whole', () => {
  expect(askedIn('Three things are done. Tests pass. What do you want me to do?')).toEqual(['Three things are done. Tests pass.', 'What do you want me to do?']);
  expect(askedIn('Test chưa chạy. Anh muốn em làm gì?')).toEqual(['Test chưa chạy.', 'Anh muốn em làm gì?']);
  expect(askedIn('テストは通りました。どうしますか？')).toEqual(['テストは通りました。', 'どうしますか？']);
  expect(askedIn('הבדיקות עברו. מה לעשות עכשיו?')).toEqual(['הבדיקות עברו.', 'מה לעשות עכשיו?']);
  expect(askedIn('Two ways:\n- keep it\n- drop it\nWhich one?')).toEqual(['Two ways:\n- keep it\n- drop it', 'Which one?']);
  expect(askedIn('It is done. Should I merge now? Or wait?')).toEqual(['It is done.', 'Should I merge now? Or wait?']);
  expect(askedIn('Tests pass. Which one do you want:\n- keep it\n- drop it?')).toEqual(['Tests pass.', 'Which one do you want:\n- keep it\n- drop it?']);
  expect(askedIn('The build runs `npm test. Then` and stops. Shall I go on?')).toEqual(['The build runs `npm test. Then` and stops.', 'Shall I go on?']);
  for (const whole of ['Is this OK with e.g. Node?', 'Nehmen wir z.B. Postgres?', 'Ask Dr. Brown?', 'Postgres vs. MySQL?', 'Fix bug no. 5 first?', 'Chuyển sang TP. HCM?', 'Which one:\n1. Keep it\n2. Drop it?', 'Should I run `a. B` now?', 'Merge now? Or wait?', 'Which colour?', 'Should src/main.ts go?', 'Soll ich z. B. das nehmen?', 'Soll ich z. B. Rot nehmen?', '1. Which colour?', 'Run this command.', 'Is it done? Then I go on.']) expect(askedIn(whole), whole).toEqual(['', whole]);
});
