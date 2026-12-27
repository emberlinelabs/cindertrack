import { useEffect, useRef, useState, type KeyboardEvent } from 'react';

import { untilThere } from '../live/until-there.ts';
import type { Made, Vim } from './vim.ts';

/** The keys of vim over a field. `replace` puts words into it as a person would, so that the browser can take them back. */
export function useVim(isOn: boolean, replace: (from: number, to: number, words: string) => void) {
  const vim = useRef<Vim>({ isNormal: false, typed: '', held: '' });
  const [isNormal, setNormal] = useState(false);
  // Few switch them on, so the first page does not bring them. Until they are there, a letter in normal mode does nothing.
  const press = useRef<typeof import('./vim.ts').press>(null);
  useEffect(() => {
    if (isOn) void untilThere(() => import('./vim.ts')).then((keys) => (press.current = keys.press));
  }, [isOn]);
  const enter = (next: Vim) => {
    vim.current = next;
    setNormal(next.isNormal);
  };
  function carryOut({ vim: next, edit, caret, undo }: Made, field: HTMLTextAreaElement): void {
    // An empty deletion would take the letter before.
    if (edit && (edit.words !== '' || edit.to > edit.from)) {
      // Safari takes a change and all that was typed before it for one step; one step back and forth parts them.
      if (document.execCommand?.('undo')) document.execCommand('redo');
      replace(edit.from, edit.to, edit.words);
    }
    if (undo) document.execCommand?.(undo);
    if (caret !== undefined) field.setSelectionRange(caret, caret);
    enter(next);
  }
  return {
    isNormal: isOn && isNormal,
    /** After a message has gone, one writes the next. */
    write: () => enter({ ...vim.current, isNormal: false, typed: '' }),
    /** True: the key was for vim. */
    onKey(event: KeyboardEvent<HTMLTextAreaElement>): boolean {
      const { key, ctrlKey, metaKey, altKey, currentTarget: field, nativeEvent } = event;
      if (!isOn || metaKey || altKey) return false;
      const isBack = key === 'Escape' || (ctrlKey && key === '[');
      const { selectionStart: from, value } = field;
      if (!vim.current.isNormal) {
        if (!isBack || nativeEvent.isComposing) return false;
        enter({ ...vim.current, isNormal: true, typed: '' });
        // On the last letter written, as vim does.
        const at = from > value.lastIndexOf('\n', from - 1) + 1 ? from - 1 : from;
        field.setSelectionRange(at, at);
        return true;
      }
      if (isBack) {
        // Only half an order is given up; else it is the Escape of everywhere.
        if (vim.current.typed === '') return ctrlKey;
        enter({ ...vim.current, typed: '' });
        return true;
      }
      const isRedo = ctrlKey && key === 'r';
      if ((ctrlKey && !isRedo) || (key.length !== 1 && !isRedo)) return false;
      if (press.current) carryOut(press.current(vim.current, value, from, isRedo ? 'redo' : key), field);
      return true;
    },
  };
}
