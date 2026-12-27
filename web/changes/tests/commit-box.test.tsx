import { act, fireEvent, render, screen } from '@testing-library/react';
import { expect, test, vi } from 'vitest';
import { CommitBox } from '../commit-box.tsx';

/** The box, and what ends the writing of a proposal. */
function open(files = 'a') {
  const asked: { answer(text: string): Promise<void>; signal: AbortSignal }[] = [];
  const onPropose = (signal: AbortSignal) => new Promise<string>((done, fail) => {
    signal.addEventListener('abort', () => fail(new Error('aborted')));
    asked.push({ signal, answer: (text) => act(async () => done(text)) });
  });
  const box = (its: string) => <CommitBox folder={`f ${expect.getState().currentTestName}`} branch="main" files={its} chosen={1} hidden={0} onCommit={vi.fn()} onClose={vi.fn()} onDiscard={vi.fn()} onPropose={onPropose} />;
  const { rerender } = render(box(files));
  const field = screen.getByRole<HTMLTextAreaElement>('textbox');
  return { asked, field, choose: (its: string) => rerender(box(its)), press: () => fireEvent.click(screen.getByRole('button', { name: 'Write it for me' })) };
}

test('what the model wrote comes into the field, and can be dropped while it is written', async () => {
  const { asked, field, press } = open();
  press();
  fireEvent.click(await screen.findByRole('button', { name: 'Never mind' }));
  expect(asked[0]!.signal.aborted).toBe(true);
  press();
  await asked[1]!.answer('Open the door');
  expect(field.value).toBe('Open the door');
  expect(screen.queryByText('Writing…')).toBeNull();
});

test('it never takes the place of what was typed meanwhile, nor comes for other files', async () => {
  const { asked, field, press, choose } = open();
  press();
  fireEvent.change(field, { target: { value: 'mine' } });
  await asked[0]!.answer('theirs');
  expect(field.value).toBe('mine');
  press();
  choose('a\nb');
  expect(asked[1]!.signal.aborted).toBe(true);
  expect(field.value).toBe('mine');
});
