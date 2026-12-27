import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';

import type { Files } from '../chats/files.ts';
import { pictureType } from '../files/read.ts';
import { Refused } from '../goals/states.ts';
import { sentence } from './catalog.ts';
import { inside } from './inside.ts';

/** Copies of the pictures on surfaces, so that they are seen on every device and do not change or vanish with the file. */
export function picturesIn(files: Pick<Files, 'keep' | 'folderOf'>) {
  /** `before`: the copy the last version has of it. The same picture is not kept twice. */
  function keepOne(surfaceId: string, folder: string, name: string, before: string | undefined): string {
    const no = (text: string) => new Refused('surface-picture', text);
    if (/^[a-z][a-z0-9+.-]*:/i.test(name)) throw no(`The picture "${name.slice(0, 200)}" would come from the network, which a surface never reaches. Save it into the project and name the file.`);
    const mime = pictureType(name);
    if (!mime) throw no(`"${name.slice(0, 200)}" is no picture a browser can show, such as .png, .jpg, .webp or .svg.`);
    const file = inside(folder, name);
    if (!statSync(file, { throwIfNoEntry: false })?.isFile()) throw no(`There is no picture "${name}" in the project.`);
    const data = readFileSync(file);
    if (before && read(surfaceId, before)?.bytes.equals(data)) return before;
    return path.basename(files.keep(surfaceId, { name: path.basename(name), mime }, data).path);
  }

  function read(surfaceId: string, copy: string): { bytes: Buffer; type: string } | null {
    const type = pictureType(copy);
    if (!type || !/^[a-z0-9]{12}\.[a-z0-9]+$/.test(copy) || !/^[a-z0-9]{12}$/.test(surfaceId)) return null;
    try {
      return { bytes: readFileSync(path.join(files.folderOf(surfaceId), copy)), type };
    } catch {
      return null;
    }
  }

  return {
    read,
    /** By the names they were given, the names of their copies. One that cannot be shown keeps no other from it. */
    keep(surfaceId: string, folder: string, given: string[], before: Record<string, string> = {}): { kept: Record<string, string>; faults: string[] } {
      const faults: string[] = [];
      const kept = given.flatMap((name): [string, string][] => {
        try {
          return [[name, keepOne(surfaceId, folder, name, Object.hasOwn(before, name) ? before[name] : undefined)]];
        } catch (error) {
          faults.push(sentence(error));
          return [];
        }
      });
      return { kept: Object.fromEntries(kept), faults };
    },
  };
}
