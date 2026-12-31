import { Menu, shell, type Session, type WebContents } from 'electron';
import { isForBrowser, isOwn, isScreen } from './links.ts';

/** What a page may have without asking. Notes, camera, microphone, place and the rest are refused. */
const granted = new Set(['clipboard-sanitized-write', 'fullscreen']);
export function mayOnly(its: Session, isIts: (contents: WebContents | null, asking: string) => boolean): void {
  const allow = (contents: WebContents | null, permission: string, asking: string) => granted.has(permission) && isIts(contents, asking);
  its.setPermissionRequestHandler((contents, permission, answer, { requestingUrl }) => answer(allow(contents, permission, requestingUrl)));
  its.setPermissionCheckHandler((contents, permission, asking) => allow(contents, permission, asking));
}

/** A window holds the pages of one address and nothing else: what leads away from it opens in the person's browser. */
export function keepAt(webContents: WebContents, own: () => string): void {
  webContents.setWindowOpenHandler(({ url }) => {
    // A window on a CinderTrack elsewhere has no bridge to ask, so its screens come this way. The browser signs in there by itself.
    if (isOwn(url, own()) && !isScreen(URL.parse(url)!.pathname)) void webContents.loadURL(url);
    else if (isForBrowser(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  webContents.on('will-frame-navigate', (event) => {
    if (isOwn(event.url, own()) || (!event.isMainFrame && /^(about|blob|data):/.test(event.url))) return;
    event.preventDefault();
    if (event.isMainFrame && isForBrowser(event.url)) void shell.openExternal(event.url);
  });
  webContents.on('will-redirect', (event) => { if (!isOwn(event.url, own())) event.preventDefault(); });
  webContents.on('will-attach-webview', (event) => event.preventDefault());
  webContents.on('context-menu', (_, { editFlags, isEditable, selectionText }) => {
    const roles = isEditable ? (['cut', 'copy', 'paste', 'selectAll'] as const) : selectionText.trim() ? (['copy'] as const) : [];
    if (roles.length > 0) Menu.buildFromTemplate(roles.map((role) => ({ role, enabled: { cut: editFlags.canCut, copy: editFlags.canCopy, paste: editFlags.canPaste, selectAll: true }[role] }))).popup();
  });
}
