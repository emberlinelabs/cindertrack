import type { CDPSession, Page } from 'playwright-core';

import type { Hand, ToScreen } from '../../protocol/browser.ts';

const mostWaiting = 500;

type Chosen = Extract<ToScreen, { type: 'chooses' }>['list'];

/** One person's hands on one window. What they do is done one after the other. `chooses` hears of a list of the page that was opened, which no picture shows. */
export function handsOn(page: Page, cdp: CDPSession, chooses: (list: Chosen) => void = () => {}) {
  const waiting: Hand[] = [];
  const held = new Set<string>();
  const buttons = new Set<'left' | 'middle' | 'right'>();
  let working = false;

  async function act(hand: Hand): Promise<void> {
    const { mouse, keyboard } = page;
    switch (hand.type) {
      case 'move':
        return mouse.move(hand.x, hand.y);
      case 'press': {
        const { down, button, clicks: clickCount } = hand;
        await mouse.move(hand.x, hand.y);
        if (down) buttons.add(button);
        else buttons.delete(button);
        if (down) return mouse.down({ button, clickCount });
        await mouse.up({ button, clickCount });
        // Nobody waits for it: a page that is on its way elsewhere answers only when the next one is there.
        if (button === 'left') void page.evaluate(openList, { x: hand.x, y: hand.y }).then(chooses, () => {});
        return;
      }
      case 'wheel':
        await mouse.move(hand.x, hand.y);
        return mouse.wheel(hand.dx, hand.dy);
      case 'touch': {
        const type = ({ start: 'touchStart', move: 'touchMove', end: 'touchEnd', cancel: 'touchCancel' } as const)[hand.how];
        return void (await cdp.send('Input.dispatchTouchEvent', { type, touchPoints: hand.points }));
      }
      case 'key': {
        const { key, down } = hand;
        if (!down && !held.delete(key)) return;
        if (!down) return keyboard.up(key);
        try {
          await keyboard.down(key);
          held.add(key);
        } catch {
          // A letter that is on no American keyboard. Keys without a letter that it does not know do nothing.
          if ([...key].length === 1) await keyboard.insertText(key);
        }
        return;
      }
      case 'text':
        return keyboard.insertText(hand.text);
      case 'paste':
        if (!(await page.evaluate(pasteInto, hand.text))) await keyboard.insertText(hand.text);
        return;
      case 'choose':
        return page.evaluate(chooseIn, hand.index);
      case 'compose':
        return void (await cdp.send('Input.imeSetComposition', { text: hand.text, selectionStart: hand.text.length, selectionEnd: hand.text.length }));
    }
  }

  async function work(): Promise<void> {
    if (working) return;
    working = true;
    for (let hand = waiting.shift(); hand; hand = waiting.shift()) {
      // The window may close or go elsewhere in the middle of it.
      await act(hand).catch(() => {});
    }
    working = false;
  }

  return {
    do(hand: Hand): void {
      const last = waiting.at(-1);
      // A page that is slow hears only where the hand is now, not every place it was.
      if (hand.type === 'move' && last?.type === 'move') waiting.pop();
      if (waiting.length < mostWaiting) waiting.push(hand);
      void work();
    },
    /** Who goes away in the middle holds nothing any more. */
    letGo(): void {
      for (const key of held) waiting.push({ type: 'key', down: false, key });
      for (const button of buttons) void page.mouse.up({ button }).catch(() => {});
      buttons.clear();
      void work();
    },
  };
}

/** Lets the page take the words as pasted, as editors do; says whether it did. shortcut: within a frame they are only typed. */
function pasteInto(text: string): boolean {
  const clipboardData = new DataTransfer();
  clipboardData.setData('text/plain', text);
  const pasted = new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true, composed: true });
  return !(document.activeElement ?? document.body).dispatchEvent(pasted);
}

// The two below are sent to the page as text, so each has to stand alone.

/** shortcut: a list within a frame is not seen. */
function openList(at: { x: number; y: number }): Chosen {
  let found = document.elementFromPoint(at.x, at.y);
  while (found?.shadowRoot) {
    const deeper = found.shadowRoot.elementFromPoint(at.x, at.y);
    if (!deeper || deeper === found) break;
    found = deeper;
  }
  const list = found?.closest('select');
  if (!list || list.disabled || list.multiple || list.size > 1) return null;
  const { x, y, width, height } = list.getBoundingClientRect();
  const lines = [...list.options].slice(0, 1000).map(({ label, disabled, parentElement }) => ({ text: label.slice(0, 200), off: disabled || (parentElement as HTMLOptGroupElement).disabled === true }));
  return { lines, at: list.selectedIndex, place: { x, y, width, height } };
}

function chooseIn(index: number): void {
  let list = document.activeElement;
  while (list?.shadowRoot?.activeElement) list = list.shadowRoot.activeElement;
  if (!(list instanceof HTMLSelectElement)) return;
  // Chrome's own list is still open behind the picture, and would swallow the next press.
  list.blur();
  list.focus();
  if (list.selectedIndex === index || !list.options[index]) return;
  list.selectedIndex = index;
  list.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
  list.dispatchEvent(new Event('change', { bubbles: true }));
}
