import type { MenuItemConstructorOptions as Item } from 'electron';
import type { Words } from './words.ts';

const line: Item = { type: 'separator' };

/** The menus every app has. Electron knows what each item does, but names them in English only. `goTo` stands among them. */
export function menuOf(words: Words, goTo: Item, { isMac, isPackaged }: { isMac: boolean; isPackaged: boolean }): Item[] {
  const quit: Item = { role: 'quit', label: words('quit') };
  const close: Item = { role: 'close', label: words('menu.close') };
  const all: Item = { role: 'selectAll', label: words('menu.selectAll') };
  const gone: Item = { role: 'delete', label: words('menu.delete') };
  return [
    ...(isMac ? [{ role: 'appMenu', label: 'CinderTrack', submenu: [
      { role: 'about', label: words('menu.about') }, line, { role: 'services', label: words('menu.services') }, line,
      { role: 'hide', label: words('menu.hide') }, { role: 'hideOthers', label: words('menu.hideOthers') }, { role: 'unhide', label: words('menu.showAll') }, line, quit,
    ] } satisfies Item] : []),
    // On a Mac it has nothing but Close Window, and ⌘W hangs on that.
    { role: 'fileMenu', label: words('menu.file'), submenu: [isMac ? close : quit] },
    { role: 'editMenu', label: words('menu.edit'), submenu: [
      { role: 'undo', label: words('menu.undo') }, { role: 'redo', label: words('menu.redo') }, line,
      { role: 'cut', label: words('menu.cut') }, { role: 'copy', label: words('menu.copy') }, { role: 'paste', label: words('menu.paste') },
      ...(isMac ? [
        { role: 'pasteAndMatchStyle', label: words('menu.pastePlain') } satisfies Item, gone, all, line,
        { label: words('menu.substitutions'), submenu: [
          { role: 'showSubstitutions', label: words('menu.showSubstitutions') }, line,
          { role: 'toggleSmartQuotes', label: words('menu.smartQuotes') }, { role: 'toggleSmartDashes', label: words('menu.smartDashes') }, { role: 'toggleTextReplacement', label: words('menu.textReplacement') },
        ] } satisfies Item,
        { label: words('menu.speech'), submenu: [{ role: 'startSpeaking', label: words('menu.startSpeaking') }, { role: 'stopSpeaking', label: words('menu.stopSpeaking') }] } satisfies Item,
      ] : [gone, line, all]),
    ] },
    { label: words('view'), submenu: [
      { role: 'reload', label: words('reload') }, line,
      { role: 'resetZoom', label: words('menu.actualSize') }, { role: 'zoomIn', label: words('menu.zoomIn') }, { role: 'zoomOut', label: words('menu.zoomOut') }, line,
      { role: 'togglefullscreen', label: words('menu.fullScreen') }, ...(isPackaged ? [] : [{ role: 'toggleDevTools', label: words('menu.tools') } satisfies Item]),
    ] },
    goTo,
    { role: 'windowMenu', label: words('menu.window'), submenu: [
      { role: 'minimize', label: words('menu.minimize') }, { role: 'zoom', label: words('menu.zoom') }, ...(isMac ? [line, { role: 'front', label: words('menu.front') } satisfies Item] : [close]),
    ] },
  ];
}
