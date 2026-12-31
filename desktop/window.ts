import { BrowserWindow, nativeTheme, screen, session, type Rectangle, type WebContents } from 'electron';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { keepAt, mayOnly } from './guard.ts';
import { isOwn } from './links.ts';

const isMac = process.platform === 'darwin';

/** The one window, around the web app of the core. It is made when it is opened and gone when it is closed. */
export function windowOn({ boundsFile }: { boundsFile: string }) {
  let window: BrowserWindow | null = null;
  /** Whose pages may stand in it. */
  let own = '';
  /** Where the window was when it was closed. */
  let last = '/';

  mayOnly(session.defaultSession, (contents, asking) => contents === window?.webContents && isOwn(asking, own));

  function make(): BrowserWindow {
    const made = new BrowserWindow({
      width: 1280, height: 820, ...lastBounds(), minWidth: 380, minHeight: 480, show: false,
      title: 'CinderTrack',
      // The ground of the page, so that nothing flashes before it is there.
      backgroundColor: nativeTheme.shouldUseDarkColors ? '#0b0a09' : '#f2f1ee',
      autoHideMenuBar: true,
      ...(isMac && { titleBarStyle: 'hidden' as const, trafficLightPosition: { x: 12, y: 8 } }),
      webPreferences: { preload: path.join(import.meta.dirname, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, webviewTag: false, spellcheck: true },
    });
    const { webContents } = made;
    const sayFull = () => webContents.send('full-screen', made.isFullScreen());
    made.on('enter-full-screen', sayFull).on('leave-full-screen', sayFull);
    webContents.on('dom-ready', sayFull);
    made.once('ready-to-show', () => made.show());
    made.on('close', () => {
      keepBounds(made.getNormalBounds());
      last = placeNow();
    });
    made.on('closed', () => { if (window === made) window = null; });

    keepAt(webContents, () => own);
    return made;
  }

  function lastBounds(): Partial<Rectangle> {
    try {
      const bounds = JSON.parse(readFileSync(boundsFile, 'utf8')) as Rectangle;
      const { workArea } = screen.getDisplayMatching(bounds);
      // The screen it stood on may be gone.
      const isSeen = bounds.x < workArea.x + workArea.width - 80 && bounds.x + bounds.width > workArea.x + 80 && bounds.y >= workArea.y - 10 && bounds.y < workArea.y + workArea.height - 80;
      return isSeen ? bounds : { width: bounds.width, height: bounds.height };
    } catch {
      return {};
    }
  }
  function keepBounds(bounds: Rectangle): void {
    try {
      writeFileSync(boundsFile, JSON.stringify(bounds));
    } catch (error) {
      console.error('Where the window stood could not be kept:', error);
    }
  }

  function placeNow(): string {
    const at = URL.parse(window?.webContents.getURL() ?? '');
    return at && isOwn(at.href, own) ? at.pathname + at.search : last;
  }

  /** Opens a page of this core and brings the window to the front. Without a place it is where one was. */
  async function show(address: string, place?: string): Promise<void> {
    const isNew = window === null || own !== address;
    const there = place ?? placeNow();
    own = address;
    window ??= make();
    const { webContents } = window;
    if (isNew) await webContents.loadURL(address + there);
    // As a press on a link in the page would, so that nothing half written is lost: one step further (`web/frame/place.ts`), or it is taken for a way back.
    else if (place) await webContents.executeJavaScript(`history.pushState({ depth: (history.state?.depth ?? 0) + 1 }, '', ${JSON.stringify(place)}); dispatchEvent(new PopStateEvent('popstate'))`);
    if (window?.isMinimized()) window.restore();
    window?.show();
  }

  return {
    show,
    get isOpen() { return window !== null; },
    get isInFront() { return window?.isFocused() ?? false; },
    /** The window for a dialog to stand on. */
    get here() { return window; },
    isOurs: (contents: WebContents) => contents === window?.webContents,
  };
}
