import { expect, test } from 'vitest';
import { tidy } from '../tidy.ts';

test.each([
  ['| Before | After', '| Before | After\n| --- | --- |'],
  ['| a | b |\n|--', '| a | b |\n| --- | --- |'],
  ['| a | b |\n|---|---|\n| 1', '| a | b |\n|---|---|\n| 1'],
  ['A word **bol', 'A word **bol**'],
  ['A word **', 'A word '],
  ['A word **bold*', 'A word **bold**'],
  ['run `npm ru', 'run `npm ru`'],
  ['`a ** b` done', '`a ** b` done'],
  ['see [the log](https://a.dev/ra', 'see the log'],
  ['![picture](https://a.d', ''],
  ['**done** [x](y) and', '**done** [x](y) and'],
  ['- a **b**\n- c **d', '- a **b**\n- c **d**'],
  ['```ts\nconst a = `', '```ts\nconst a = `'],
  ['a | b', 'a | b'],
])('%j is drawn as %j', (half, whole) => expect(tidy(half)).toBe(whole));
