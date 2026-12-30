import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { generateVAPIDKeys } from 'web-push';
import { z } from 'zod';
import { writePrivate } from '../private-file.ts';

const KeysSchema = z.object({ publicKey: z.string(), privateKey: z.string() });
export type Keys = z.infer<typeof KeysSchema>;

/** The pair that signs every ring. New ones would make every address worthless, so a file that cannot be read is an error and never replaced. */
export function keysIn(home: string): Keys {
  const file = path.join(home, 'push-keys.json');
  if (!existsSync(file)) writePrivate(file, generateVAPIDKeys());
  try {
    return KeysSchema.parse(JSON.parse(readFileSync(file, 'utf8')));
  } catch (error) {
    throw new Error(`${file} cannot be read. Bring it back from a backup, or delete it: then every device has to turn notifications on again.`, { cause: error });
  }
}
