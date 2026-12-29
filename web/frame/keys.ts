import { useEffect, useEffectEvent } from 'react';
import type { WordKey } from '../words/words.ts';
import { useInFocus } from './in-focus.ts';

/**
 * Every key the app listens to, with what it does. The sheet of keys is made from here, and whoever listens takes the key from here too: one that is not in this table
 * cannot be used. Those that send and stop stand beside what decides about them, in `chat/box-keys.ts`. Each is the first key for what it does: the person may have laid it
 * elsewhere, so what is shown or listened to is always `keyOf` that.
 */
export const everywhere = {
  '⌘K': 'keys.does.find',
  '⌘F': 'keys.does.findHere',
  C: 'chat.new',
  M: 'keys.does.write',
  N: 'keys.does.next',
  J: 'keys.does.goalNext',
  K: 'keys.does.goalBefore',
  W: 'frame.flow',
  S: 'frame.stats',
  '1 … 9': 'keys.does.nth',
  '⇧J': 'keys.does.chatNext',
  '⇧K': 'keys.does.chatBefore',
  B: 'keys.does.chatLast',
  A: 'keys.does.aside',
  '+': 'keys.does.effortUp',
  '-': 'keys.does.effortDown',
  V: 'keys.does.detail',
  L: 'keys.does.list',
  R: 'keys.does.panel',
  H: 'keys.does.goals',
  X: 'keys.does.closeSecond',
  G: 'frame.changes',
  F: 'frame.files',
  T: 'frame.terminal',
  O: 'frame.browser',
  I: 'frame.simulator',
  '⌥↑': 'chat.askedBefore',
  '⌥↓': 'chat.askedAfter',
  Q: 'keys.does.quote',
  '⌘Z': 'keys.does.undo',
  Escape: 'keys.does.back',
  '?': 'keys.does.sheet',
} as const satisfies Record<string, WordKey>;
/** While a permission that is asked has the focus. */
export const onCard = { Enter: 'keys.does.allow', Escape: 'keys.does.refuse' } as const satisfies Record<string, WordKey>;
/** While a question or a plan has the focus, also in one of its fields. */
export const onQuestion = { Escape: 'keys.does.stop' } as const satisfies Record<string, WordKey>;
/** While a chat in the list has the focus. */
export const onLine = { F2: 'keys.does.rename', P: 'keys.does.pin', E: 'keys.does.archive' } as const satisfies Record<string, WordKey>;
/** While a file of an agent is written. */
export const onText = { '⌘S': 'keys.does.save' } as const satisfies Record<string, WordKey>;
/** In the message box, besides those that send, stop or break the line. */
export const inBox = { '⇧⌘E': 'keys.does.permission', '⌘S': 'box.putAside' } as const satisfies Record<string, WordKey>;

const tables = { everywhere, box: inBox, line: onLine, text: onText };
type Table = keyof typeof tables;
const all = new Map<WordKey, { first: string; table: Table }>((Object.keys(tables) as Table[]).flatMap((table) => Object.entries(tables[table]).map(([first, does]) => [does, { first, table }] as const)));
/** "Back" and the nine digits are no choice of anybody. */
export const canChange = (does: WordKey): boolean => all.has(does) && does !== 'keys.does.back' && does !== 'keys.does.nth';

let laid: Readonly<Record<string, string>> = {};
/** As the settings have it. */
export function layKeys(keys: Readonly<Record<string, string>>): void {
  laid = keys;
}
export const firstKeyOf = (does: WordKey): string => all.get(does)!.first;
/** In the place of a key: the person has switched it off. No press is ever named so. */
export const noKey = 'off';
/** The key that does this now. One the person has laid elsewhere counts before a first key that came with a later version. */
export const keyOf = (does: WordKey): string => {
  const { first, table } = all.get(does)!;
  if (!canChange(does)) return first;
  return laid[does] ?? (table === 'everywhere' && Object.values(laid).some((key) => isSameKey(key, first)) ? noKey : first);
};

/** The last one stands on its button. */
type Heard = keyof typeof everywhere | keyof typeof onText | '⌘Enter';
/** As `useKey` is called, by the first key: "mod" is ⌘ on a Mac, and Ctrl elsewhere. */
type Key = Heard extends infer K ? (K extends `⌘${infer Letter}` ? `mod+${Letter}` : K) : never;

const isMac = () => /mac|iphone|ipad/i.test(navigator.platform);

/** A key as it stands on this person's keyboard: "⌘K" reads "Ctrl K" away from a Mac. */
export const keyWords = (key: string): string => {
  if (key === noKey) return '';
  const words = (isMac() ? key : key.replaceAll('⌘', 'Ctrl ').replaceAll('⌥', 'Alt ').replaceAll('⇧', 'Shift ')).replace('Escape', 'Esc');
  // On a page that runs from right to left "⌘K" would read "K⌘".
  return document.dir === 'rtl' ? `\u2066${words}\u2069` : words;
};

/** What a line of a menu says of its key. Under a finger there is no such key. */
export const keyFact = (key: string): { fact?: string } => (key !== noKey && matchMedia('(hover: hover)').matches ? { fact: keyWords(key) } : {});

const signs = ['⇧', '⌃', '⌥', '⌘'] as const;
const partsOf = (key: string): [held: string, name: string] => {
  const [, held = '', name = ''] = /^([⇧⌃⌥⌘]*)(.+)$/su.exec(key) ?? [];
  return [signs.filter((sign) => held.includes(sign)).join(''), name.length === 1 ? name.toUpperCase() : name];
};
/** Written in whatever order. */
export const isSameKey = (one: string, other: string): boolean => partsOf(one).join('') === partsOf(other).join('');
type Press = Pick<KeyboardEvent, 'key' | 'code' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'>;
const arrows: Record<string, string> = { ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→' };

/** What was pressed, as the tables write it. Null: a key that is only held, or one that writes, sends or leaves by itself. */
export function pressedAs({ key, code = '', metaKey, ctrlKey, altKey, shiftKey }: Press): string | null {
  const letter = /^(?:Key([A-Z])|Digit(\d))$/.exec(code)?.slice(1).find(Boolean);
  // With Option a letter becomes another sign, so the key itself is meant; else what stands on it, whatever the keyboard.
  const name = arrows[key] ?? (altKey && letter ? letter : /^F\d{1,2}$/.test(key) ? key : key.length === 1 && key !== ' ' ? key.toUpperCase() : null);
  if (name === null) return null;
  const isMade = !/^(?:[A-Z\d↑↓←→]|F\d{1,2})$/.test(name);
  // A sign such as "?" is made with Shift and is itself.
  return partsOf([shiftKey && !isMade && '⇧', (isMac() ? ctrlKey : metaKey) && '⌃', altKey && '⌥', (isMac() ? metaKey : ctrlKey) && '⌘', name].filter(Boolean).join('')).join('');
}
/** Whether this key does it. */
export function does(event: Press, what: WordKey): boolean {
  const pressed = pressedAs(event);
  return pressed !== null && isSameKey(pressed, keyOf(what));
}
/** With these held, or as F1 to F12, a key writes nothing in a field. */
export const isHeld = (key: string): boolean => /[⌃⌥⌘]/.test(partsOf(key)[0]) || /^F\d/.test(partsOf(key)[1]);

/** Whether the app itself listens to this key somewhere. */
export const isAppKey = (key: string): boolean => [...all.keys()].some((one) => isSameKey(keyOf(one), key));
/** Everybody's fingers know them, or a field, a list and a dialog need them. */
const needed = ['⌘C', '⌘V', '⌘X', '⌘A', ...Array.from({ length: 9 }, (_, at) => String(at + 1))];
/** Why this key cannot do it: what it does already, or that it is needed (`known`), or that alone it writes (`held`). Null: it can. */
export function whyNot(what: WordKey, key: string): WordKey | 'known' | 'held' | null {
  const { table } = all.get(what)!;
  if (needed.some((one) => isSameKey(one, key))) return 'known';
  // These are pressed while one writes.
  if ((table === 'box' || table === 'text' || what === 'keys.does.find' || what === 'keys.does.findHere') && !isHeld(key)) return 'held';
  return [...all].find(([other, its]) => other !== what && (its.table === table || its.table === 'everywhere' || table === 'everywhere') && isSameKey(keyOf(other), key))?.[0] ?? null;
}

const isField = (target: EventTarget | null) => target instanceof Element && target.closest('input:not([type="radio"], [type="checkbox"], [type="range"]), textarea, select, [contenteditable]:not([contenteditable="false"])') !== null;

/** Keys that have no sign and cannot be laid elsewhere. */
const named = ({ key, metaKey, ctrlKey, altKey }: Press): string | null => (altKey || (isMac() ? ctrlKey : metaKey) ? null : `${(isMac() ? metaKey : ctrlKey) ? '⌘' : ''}${key}`);

/** `key` as the browser names it, a letter in capitals: 'N', 'Escape', 'mod+K'. A dialog or a menu that is open keeps its keys to itself.
 * Of two chats only the one with the focus hears it. `false` says that there was nothing to do: then the key is left to whoever hears it next. */
export function useKey(key: Key, act: () => void | false, options: { inFields?: boolean } = {}): void {
  const isMine = useInFocus();
  const first = key.replace('mod+', '⌘');
  const what = ({ ...everywhere, ...onText } as Record<string, WordKey>)[first];
  const press = useEffectEvent((event: KeyboardEvent) => {
    if (!isMine()) return;
    if (event.defaultPrevented || event.isComposing || event.repeat) return;
    const now = what ? keyOf(what) : first;
    const pressed = first === 'Escape' || first === '⌘Enter' ? named(event) : pressedAs(event);
    if (pressed === null || !isSameKey(pressed, now)) return;
    if (!(options.inFields && isHeld(now)) && isField(event.target)) return;
    if (document.querySelector('dialog:modal, .over:popover-open:not(.tip)')) return;
    if (act() !== false) event.preventDefault();
  });
  useEffect(() => {
    const hear = (event: KeyboardEvent) => press(event);
    document.addEventListener('keydown', hear);
    return () => document.removeEventListener('keydown', hear);
  }, []);
}

/** `1` to `9`, outside of every field. `false`: there is no such one. */
export function useDigits(act: (digit: number) => void | false): void {
  const press = useEffectEvent((event: KeyboardEvent) => {
    if (!/^[1-9]$/.test(event.key) || event.defaultPrevented || event.isComposing || event.repeat || event.altKey || event.metaKey || event.ctrlKey || isField(event.target)) return;
    if (document.querySelector('dialog:modal, .over:popover-open:not(.tip)')) return;
    if (act(Number(event.key)) !== false) event.preventDefault();
  });
  useEffect(() => {
    const hear = (event: KeyboardEvent) => press(event);
    document.addEventListener('keydown', hear);
    return () => document.removeEventListener('keydown', hear);
  }, []);
}
