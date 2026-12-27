import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, test, vi } from 'vitest';
import { LanguageMenu } from '../language-menu.tsx';
import { setLanguage } from '../words.ts';

beforeEach(() => setLanguage('en'));

test('all sixteen stand there by their own names, and the one that holds has the tick', async () => {
  const onChange = vi.fn();
  render(<LanguageMenu value="vi-VN" onChange={onChange} />);
  await userEvent.click(screen.getByRole('button', { name: 'Tiếng Việt' }));
  const names = screen.getAllByRole('menuitemradio');
  expect(names.map((one) => one.textContent)).toEqual([
    'As the browser', 'Čeština', 'Deutsch', 'English', 'Español', 'Français', 'עברית', 'Bahasa Indonesia', 'Italiano', '日本語', '한국어', 'Português (Brasil)', 'Русский', 'Türkçe', 'Tiếng Việt', '简体中文', '繁體中文',
  ]);
  expect(names.filter((one) => one.getAttribute('aria-checked') === 'true').map((one) => one.textContent)).toEqual(['Tiếng Việt']);
  await userEvent.type(screen.getByRole('searchbox'), 'cestina{Enter}');
  expect(onChange).toHaveBeenLastCalledWith('cs');
});

test('where nothing else says what is chosen, it says that it is the language', () => {
  render(<LanguageMenu quiet value={null} onChange={() => {}} />);
  expect(screen.getByRole('button').textContent).toBe('Language: as the browser');
});
