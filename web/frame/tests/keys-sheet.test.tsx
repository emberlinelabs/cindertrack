import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, test } from 'vitest';
import { boxKeys, deedOf, moreBoxKeys } from '../../chat/box-keys.ts';
import { isFreeKey, ourKeys } from '../../../protocol/agent-files.ts';
import { setLanguage } from '../../words/words.ts';
import { KeysSheet } from '../keys-sheet.tsx';
import { everywhere, onCard, onLine, onQuestion, onText } from '../keys.ts';

// Vietnamese: the names of the keys are found without their marks.
beforeEach(() => setLanguage('vi'));

test('"?" opens the sheet with every key that is listened to; one is found by its name or by what it does', async () => {
  render(<><input aria-label="field" /><KeysSheet /></>);
  await userEvent.type(screen.getByLabelText('field'), '?');
  expect(screen.queryByRole('dialog')).toBe(null);
  screen.getByLabelText('field').blur();
  await userEvent.keyboard('?');
  const sheet = within(screen.getByRole('dialog', { name: 'Phím tắt' }));
  const rows = [everywhere, onCard, onQuestion, onLine, onText].flatMap((table) => Object.keys(table)).length + boxKeys('enter').length + moreBoxKeys.length;
  expect(sheet.getAllByRole('definition')).toHaveLength(rows);
  await userEvent.type(sheet.getByRole('searchbox'), 'luu tru');
  expect(sheet.getAllByRole('term').map((term) => term.textContent)).toEqual(['Lưu trữ']);
  await userEvent.clear(sheet.getByRole('searchbox'));
  await userEvent.type(sheet.getByRole('searchbox'), 'ctrl z');
  expect(sheet.getAllByRole('term').map((term) => term.textContent)).toEqual(['Lấy lại việc vừa làm với một chat']);
});

test('no quick command can be laid on a key of the app', () => {
  const chords = [...[everywhere, onCard, onLine, onText].flatMap((table) => Object.keys(table)), ...[...boxKeys('enter'), ...boxKeys('mod-enter'), ...moreBoxKeys].map(({ key }) => key)].filter((key) => /[⌘⌥]/.test(key));
  const asKept = (key: string) => [key.includes('⌘') && 'mod', key.includes('⌥') && 'alt', key.includes('⇧') && 'shift', key.replaceAll(/[⌘⌥⇧]/g, '').toLowerCase().replace('↑', 'up').replace('↓', 'down')].filter(Boolean).join('+');
  expect(chords.map(asKept).filter((key) => !ourKeys.has(key))).toEqual([]);
  expect([...ourKeys].filter(isFreeKey)).toEqual([]);
});

test('what the sheet says of the message box is what the box does', () => {
  const now = { canSteer: true, canNow: true, isTouch: false, composedAt: null };
  const press = (key: string) => ({ key: key.replace(/[⇧⌘]/g, ''), shiftKey: key.includes('⇧'), metaKey: key.includes('⌘'), altKey: false, ctrlKey: false, repeat: false, isComposing: false, keyCode: 0, timeStamp: 0 });
  for (const sendWith of ['enter', 'mod-enter'] as const) {
    for (const { key, does } of boxKeys(sendWith)) {
      const isWorking = !['keys.does.send', 'keys.does.newLine'].includes(does);
      const deed = deedOf(press(key), { ...now, sendWith, isWorking });
      expect([sendWith, key, deed ?? 'newLine']).toEqual([sendWith, key, does.replace('keys.does.', '')]);
    }
  }
});
