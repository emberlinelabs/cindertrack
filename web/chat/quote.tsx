import { Copy, CornerLeftUp, ExternalLink, MessageCircleQuestion, MessageSquarePlus, Quote as Mark } from 'lucide-react';
import { useEffect, useRef, useState, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import { keep, keptNow, useKept } from '../frame/kept.ts';
import { useKey } from '../frame/keys.ts';
import { isForOwnBrowser, isOnComputer, isPage, openInOwnBrowser, openPageOutside } from '../frame/open-file.ts';
import { go, placeAt } from '../frame/place.ts';
import { tell } from '../list/way-back.ts';
import { useGuest } from '../live/guest.ts';
import { Button } from '../parts/button.tsx';
import { copy } from '../parts/copy-text.ts';
import { t } from '../words/words.ts';
import { putBehind } from './draft.ts';
import { leadsTo } from './links.ts';
import { markedWithFormulas } from './maths.ts';
import './quote.css';

const most = 8000;
/** What is too long ends in a sign that there was more. */
const cut = (text: string) => (text.length > most ? `${text.slice(0, most)}…` : text);
export const quoted = (text: string): string => `${cut(text.trim()).split('\n').map((line) => `> ${line}`.trimEnd()).join('\n')}\n\n`;

/** A quote that lies in a message box, and the row it was taken from. */
interface From { text: string; chatId: string; itemId: string }
const briefly = (quote: string) => { const line = quote.split('\n', 1)[0]!.replace(/^> ?/, ''); return line.length > 40 ? `${line.slice(0, 38).trimEnd()}…` : line; };
const none: From[] = [];
const keyOf = (box: string) => `quotes in ${box}`;

/** Puts marked words into this box, behind what is there, and remembers where they stand. */
export function quoteInto(box: string, { text, chatId, itemId }: From): void {
  const words = quoted(text);
  putBehind(box, words);
  if (itemId) keep(keyOf(box), [...keptNow(keyOf(box), none), { text: words.trim(), chatId, itemId }]);
}

/** Leads to where something was said. */
export function showRow(chatId: string, itemId: string): void {
  // The same address twice leads nowhere.
  go({ view: 'chat', chatId }, { replace: true });
  requestAnimationFrame(() => go({ view: 'chat', chatId, itemId }));
}

/** In the box: the ways back to where its quotes stand, as long as they are in it. shortcut: kept by the page, so that a reload forgets them; with the draft once somebody misses it. */
export function QuotesHere({ box, text }: { box: string; text: string }) {
  const [all] = useKept<From[]>(keyOf(box), none);
  const here = all.filter((one) => text.includes(one.text));
  if (here.length === 0) return null;
  return (
    <div className="blocked quotes-here">
      {here.map((one) => <Button key={`${one.itemId} ${one.text}`} kind="bare" icon={CornerLeftUp} label={briefly(one.text)} hint={t('chat.quoteBack')} onPress={() => showRow(one.chatId, one.itemId)} />)}
    </div>
  );
}

interface WayOut { to: string; open(): void }
/** Where the one link in what is marked leads, also an address written as code: to a place the computer's own browser can show. Of several nobody knows which is meant. */
function wayOutOf(range: Range, words: string, projectId: string, mayOpenFiles: boolean): WayOut | null {
  const around = range.commonAncestorContainer;
  const near = around instanceof Element ? around : around.parentElement!;
  const all = new Map<string, WayOut>();
  const add = (to: string) => void (isForOwnBrowser(to, projectId) && all.set(to, { to, open: () => openInOwnBrowser(to) }));
  for (const link of [near.closest('a'), ...near.querySelectorAll('a')]) {
    if (!link || !range.intersectsNode(link)) continue;
    if (link.matches('[target="_blank"][href^="http"]')) add(link.href);
    else if (mayOpenFiles && link.origin === location.origin) {
      const place = placeAt(link);
      if (place.view === 'files' && place.path && isPage(place.path)) all.set(place.path, { to: place.path, open: () => void openPageOutside(place) });
    }
  }
  if (all.size === 0 && /^https?:\/\/\S+$/.test(words)) add(leadsTo(words)?.href ?? '');
  return all.size === 1 ? [...all.values()][0]! : null;
}

/** Beside words the person has marked in the page: puts them into the message box. `itemId`: the row they stand in, empty where that is none. */
export function Quote({ within, projectId, onQuote, onNew, onAsk }: { within: RefObject<HTMLElement | null>; projectId: string; onQuote(text: string, itemId: string): void; /** The same in the box of a new chat. */ onNew(text: string, itemId: string): void; /** Asks about them beside the chat. */ onAsk(text: string): void }) {
  const tip = useRef<HTMLDivElement>(null);
  const [text, setText] = useState('');
  const [link, setLink] = useState<WayOut | null>(null);
  const mayOpenFiles = useGuest() === null && isOnComputer(projectId);
  const row = useRef('');
  useEffect(() => {
    let isDown = false;
    const look = () => {
      const it = tip.current;
      if (!it || isDown) return;
      const marked = document.getSelection();
      const range = marked && !marked.isCollapsed && marked.rangeCount > 0 ? marked.getRangeAt(0) : null;
      const words = range && within.current?.contains(range.commonAncestorContainer) ? (markedWithFormulas(marked)?.text ?? marked!.toString()).trim() : '';
      setText(words);
      if (!words) return it.hidePopover();
      const from = range!.startContainer;
      row.current = (from instanceof Element ? from : from.parentElement)?.closest<HTMLElement>('[data-row]')?.dataset.row ?? '';
      // At once: its line has to be there when the place is measured.
      flushSync(() => setLink(wayOutOf(range!, words, projectId, mayOpenFiles)));
      const { bottom, right, left } = range!.getBoundingClientRect();
      const place = within.current!.getBoundingClientRect();
      it.showPopover();
      const end = document.dir === 'rtl' ? left : right - it.offsetWidth;
      it.style.translate = `${Math.max(place.left + 8, Math.min(end, place.right - it.offsetWidth - 8))}px ${Math.max(place.top + 8, Math.min(bottom + 8, place.bottom - it.offsetHeight - 8))}px`;
    };
    // While a hand is still marking nothing stands in its way.
    const down = ({ target }: PointerEvent) => void (isDown = !tip.current?.contains(target as Node));
    const up = () => {
      isDown = false;
      requestAnimationFrame(look);
    };
    const page = within.current;
    const hide = () => tip.current?.hidePopover();
    document.addEventListener('selectionchange', look);
    document.addEventListener('pointerdown', down);
    document.addEventListener('pointerup', up);
    document.addEventListener('pointercancel', up);
    page?.addEventListener('scroll', hide, { passive: true });
    return () => {
      document.removeEventListener('selectionchange', look);
      document.removeEventListener('pointerdown', down);
      document.removeEventListener('pointerup', up);
      document.removeEventListener('pointercancel', up);
      page?.removeEventListener('scroll', hide);
    };
  }, [within, projectId, mayOpenFiles]);
  const put = (to: (text: string) => void) => {
    if (!text) return;
    // First: it would take the caret out of the field that `to` leads into.
    document.getSelection()?.removeAllRanges();
    tip.current?.hidePopover();
    to(text);
  };
  const quote = () => put((words) => onQuote(words, row.current));
  useKey('Q', quote);
  return (
    <div ref={tip} popover="manual" className="quote" onPointerDown={(event) => event.preventDefault()}>
      <Button icon={Mark} label={t('chat.quote')} hint="Q" onPress={quote} />
      <Button icon={MessageSquarePlus} label={t('chat.quoteNew')} onPress={() => put((words) => onNew(words, row.current))} />
      <Button icon={MessageCircleQuestion} label={t('chat.aside.about')} onPress={() => put(onAsk)} />
      <Button icon={Copy} label={t('frame.copy')} onPress={() => put((words) => void copy(words).then((isThere) => tell(() => t(isThere ? 'chat.copied' : 'chat.notCopied'))))} />
      {link && <Button icon={ExternalLink} label={t('browser.onComputer')} hint={link.to} onPress={() => put(link.open)} />}
    </div>
  );
}
