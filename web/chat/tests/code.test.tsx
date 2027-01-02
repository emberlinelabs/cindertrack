import { act, render } from '@testing-library/react';
import { beforeEach, expect, test, vi } from 'vitest';
import type { CodePiece } from '../../parts/code-pieces.ts';
import { highlight } from '../../parts/highlight.ts';
import { CodeBlock } from '../code.tsx';
import { Prose } from '../markdown.tsx';

vi.mock('../../parts/highlight.ts', () => ({ highlight: vi.fn() }));

let answers: (() => void)[];
const asked = () => vi.mocked(highlight).mock.calls.map(([text]) => text);
const answer = () => act(async () => answers.shift()!());

beforeEach(() => {
  answers = [];
  vi.mocked(highlight).mockReset().mockImplementation((text) => new Promise((done) => {
    answers.push(() => done(text.split('\n').map((line): CodePiece[] => [{ text: line, kind: 'key' }])));
  }));
});

test('while code is being written one text of it is read at a time, and then only the newest', async () => {
  const { rerender, container } = render(<CodeBlock text="a" language="ts" />);
  for (const text of ['a\nb', 'a\nb\nc', 'a\nb\nc\nd']) rerender(<CodeBlock text={text} language="ts" />);
  expect(asked()).toEqual(['a']);
  await answer();
  expect(asked()).toEqual(['a', 'a\nb\nc\nd']);
  await answer();
  expect(asked()).toHaveLength(2);
  expect(container.querySelector('pre')!.textContent).toBe('a\nb\nc\nd');
});

test('a long piece of code that grows does not push the colours of others out', async () => {
  const other = <CodeBlock text="other" language="ts" />;
  const first = render(other);
  await answer();
  first.unmount();
  const { rerender } = render(<CodeBlock text="0" language="ts" />);
  await answer();
  for (let at = 1, text = '0'; at < 150; at++) {
    rerender(<CodeBlock text={(text += `\n${at}`)} language="ts" />);
    await answer();
  }
  vi.mocked(highlight).mockClear();
  render(other);
  expect(asked()).toEqual([]);
});

test('the file an agent names with a block stands over it, and a version is no file', () => {
  const over = (fence: string) => { const { container, unmount } = render(<Prose text={`\`\`\`${fence}\na\n\`\`\``} />); const name = container.querySelector('.code header')?.textContent; unmount(); return name; };
  expect(over('ts title="src/a.ts"')).toBe('src/a.ts');
  expect(over('ts src/a.ts')).toBe('src/a.ts');
  expect(over('ts')).toBeUndefined();
  expect(over('ts v1.2')).toBeUndefined();
});
