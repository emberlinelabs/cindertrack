import { Menu, nativeImage, Tray } from 'electron';
import path from 'node:path';
import type { Standing } from '../core/command/standing.ts';
import type { Release } from '../protocol/more-settings.ts';
import type { Words } from './words.ts';

const isMac = process.platform === 'darwin';
const mostNamed = 8;

/** The mark in the menu bar: what works and what waits, also while no window is open. */
export function trayOn(parts: { words(): Words; open(place?: string): void; start(): void; quit(): void; update(release: Release): void }) {
  const icon = nativeImage.createFromPath(path.join(import.meta.dirname, '../icons', isMac ? 'barTemplate.png' : 'tray.png'));
  const tray = new Tray(icon);
  if (!isMac) tray.on('click', () => parts.open());
  let shown = '';

  return {
    show(standing: Standing | null, release: Release | null): void {
      const words = parts.words();
      const { working = [], waiting = [] } = standing ?? {};
      const now = JSON.stringify([words('open'),standing !== null, working, waiting, release]);
      // A menu that is open would be taken away under the pointer.
      if (now === shown) return;
      shown = now;
      const named = <T extends { title: string; project: string }>(list: T[], placeOf: (one: T) => string) =>
        list.slice(0, mostNamed).map((one) => ({ label: short(`${one.title} · ${one.project}`), click: () => parts.open(placeOf(one)) }));
      const line = { type: 'separator' } as const;
      const sum = !standing ? words('noCore') : working.length === 0 ? words('nothing') : words('atWork', { count: working.length });
      const waits = words('waits', { count: waiting.length });
      if (isMac) tray.setTitle(waiting.length > 0 ? String(waiting.length) : '');
      tray.setToolTip([`CinderTrack: ${sum}`, waiting.length > 0 && waits].filter(Boolean).join('\n'));
      tray.setContextMenu(Menu.buildFromTemplate([
        ...(waiting.length > 0 ? [{ label: waits, enabled: false }, ...named(waiting, ({ goalId, chatId }) => (goalId ? `/goal/${goalId}` : `/chat/${chatId}`)), line] : []),
        { label: sum, enabled: false },
        ...named(working, ({ chatId }) => `/chat/${chatId}`),
        line,
        ...(release ? [{ label: words('newer', { version: release.version }), click: () => parts.update(release) }] : []),
        standing ? { label: words('open'), click: () => parts.open() } : { label: words('start'), click: () => parts.start() },
        { label: words('quit'), click: parts.quit },
      ]));
    },
  };
}

export const short = (text: string) => (text.length > 60 ? `${text.slice(0, 59)}…` : text).replaceAll('&', '&&');
