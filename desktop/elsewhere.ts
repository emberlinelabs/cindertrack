import { BrowserWindow, dialog, session } from 'electron';
import { readFileSync, writeFileSync } from 'node:fs';
import { keepAt, mayOnly } from './guard.ts';
import { addressOf } from './links.ts';
import type { Words } from './words.ts';

const mostKept = 5;
/** Nobody has this address: the form leads there, and is caught on its way. */
const caught = 'https://elsewhere.invalid/';
const safe = (text: string) => text.replace(/[&<>"]/g, (sign) => `&#${sign.charCodeAt(0)};`);

/** Windows on a CinderTrack of another computer, by its address. They get nothing of this app: no bridge, and a place of their own for what they keep. */
export function elsewhereOn({ file, words, changed }: { file: string; words(): Words; /** Another address is known. */ changed(): void }) {
  const open = new Map<string, BrowserWindow>();
  let asking: BrowserWindow | null = null;
  const place = () => {
    const its = session.fromPartition('persist:elsewhere');
    mayOnly(its, (contents, asker) => [...open].some(([address, { webContents }]) => webContents === contents && URL.parse(asker)?.origin === address));
    return its;
  };

  function known(): string[] {
    try {
      return (JSON.parse(readFileSync(file, 'utf8')) as string[]).flatMap((one) => addressOf(one) ?? []).slice(0, mostKept);
    } catch {
      return [];
    }
  }
  function note(address: string): void {
    try {
      writeFileSync(file, JSON.stringify([address, ...known().filter((one) => one !== address)].slice(0, mostKept)));
    } catch (error) {
      console.error('The address could not be kept:', error);
    }
    changed();
  }

  async function show(address: string): Promise<void> {
    const there = open.get(address);
    if (there) return there.show();
    const window = new BrowserWindow({ width: 1280, height: 820, minWidth: 380, minHeight: 480, title: address, autoHideMenuBar: true, webPreferences: { session: place(), contextIsolation: true, sandbox: true, nodeIntegration: false, webviewTag: false } });
    open.set(address, window);
    window.on('closed', () => open.delete(address));
    keepAt(window.webContents, () => address);
    try {
      await window.loadURL(address);
      note(address);
    } catch (error) {
      if (window.isDestroyed()) return;
      window.destroy();
      await dialog.showMessageBox({ type: 'warning', message: words()('notThere', { address }), detail: (error as Error).message });
    }
  }

  /** A small window with one field: Electron has no question that takes words. */
  function ask(given = '', isWrong = false): void {
    const say = words();
    const [elsewhere, address, look] = [say('elsewhere'), say('address'), say('look')];
    asking ??= new BrowserWindow({ width: 440, height: 170, resizable: false, minimizable: false, maximizable: false, title: elsewhere, autoHideMenuBar: true, webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false } });
    const mine = asking;
    mine.once('closed', () => { if (asking === mine) asking = null; });
    mine.webContents.removeAllListeners('will-navigate');
    mine.webContents.on('will-navigate', (event, to) => {
      event.preventDefault();
      if (!to.startsWith(caught)) return;
      const said = URL.parse(to)?.searchParams.get('at') ?? '';
      const its = addressOf(said);
      if (!its) return ask(said, true);
      mine.close();
      void show(its);
    });
    const page = `<!doctype html><meta charset="utf-8"><meta name="color-scheme" content="light dark"><title>${safe(elsewhere)}</title>
      <style>body{font:14px system-ui;margin:20px}label{display:grid;gap:6px}input{font:inherit;padding:7px 9px}button{font:inherit;margin-top:12px;padding:6px 14px}input[aria-invalid=true]{outline:2px solid #c33}</style>
      <form action="${caught}" dir="auto"><label>${safe(address)}<input name="at" required autofocus dir="ltr" autocomplete="off" spellcheck="false" placeholder="https://studio.example" value="${safe(given)}" aria-invalid="${isWrong}"></label><button>${safe(look)}</button></form>`;
    void mine.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(page)}`);
    mine.show();
  }

  return { ask: () => ask(), show, known };
}
