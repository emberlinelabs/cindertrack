import { isOverWifi } from '../live/key.ts';

/** The code out of what was typed or pasted: also a whole link, small letters, spaces and dashes. */
export function codeIn(text: string): string {
  const [, behind = text] = /#in=([^&\s]+)/.exec(text) ?? [];
  return behind.toUpperCase().replaceAll(/[^A-Z0-9]/g, '').slice(0, 8);
}
/** What a picture for the same Wi-Fi holds beside its code, by that code: with it the page shows that it was scanned here, and nobody on the way gets to know it. */
const scanned = new Map<string, string>();
export function noteScanned(text: string): void {
  const [, shared] = /[#&]with=([\w-]{43})(?![\w-])/.exec(text) ?? [];
  if (shared) scanned.set(codeIn(text), shared);
}
export const scannedWith = (code: string): string | undefined => scanned.get(code);

/** In two groups, as it stands on the other screen. */
export const written = (code: string): string => code.replace(/^(.{4})(?=.)/, '$1 ');

/** Takes a code out of the address bar before anything is sent, so that no bookmark and no history keeps it. */
export function takeCode(): string | null {
  if (!location.hash.startsWith('#in=')) return null;
  const code = codeIn(location.hash);
  noteScanned(location.hash);
  history.replaceState(history.state, '', location.pathname + location.search);
  return code || null;
}

// The app on the Home Screen of an iPhone is a browser of its own; only a cookie goes over, once, when it is put there.
const cookie = 'cindertrack-code';
// Safari takes no `Secure` one on a page that came by plain HTTP.
const only = () => `Path=/; SameSite=Strict${location.protocol === 'https:' ? '; Secure' : ''}`;
export function leaveCode(code: string): void {
  document.cookie = `${cookie}=${code}; Max-Age=300; ${only()}`;
}
export function takeLeftCode(): string | null {
  const code = new RegExp(`(?:^|; )${cookie}=([A-Z0-9]+)`).exec(document.cookie)?.[1] ?? null;
  if (code) document.cookie = `${cookie}=; Max-Age=0; ${only()}`;
  return code;
}

/** An iPad calls itself a Mac; only its touch screen tells them apart. */
const isAppleTouch = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
export const isInstalled = (): boolean => matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;
/** Here the code is better kept for the app on the Home Screen: only that one can ring. Over Wi-Fi none can. */
export const shouldInstallFirst = (): boolean => isAppleTouch() && !isInstalled() && !isOverWifi();

/** A command helps only whoever sits at the computer. */
export const isThisComputer = (): boolean => /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
