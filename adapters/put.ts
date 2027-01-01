import { lstatSync, readFileSync, renameSync, writeFileSync } from 'node:fs';

/** In one step, for somebody may be reading it; and in the place of a link, never through it. */
export function put(place: string, text: string): void {
  if (lstatSync(place, { throwIfNoEntry: false })?.isFile() && readFileSync(place, 'utf8') === text) return;
  const next = `${place}.${process.pid}`;
  writeFileSync(next, text, { mode: 0o600 });
  renameSync(next, place);
}
