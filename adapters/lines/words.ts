import { trouble } from '../acp/profile.ts';
import type { Part, Put } from './card.ts';

export type Values = Partial<Record<Exclude<Put, 'permission'>, string | readonly string[] | null>> & { permission: readonly string[] };

/** Linux takes no single word longer than this. */
const longest = 120_000;

/**
 * The words behind the program. No shell reads them. What comes from outside can never become an option: it stands behind `--`, or in one word
 * with the option it belongs to (`--prompt={}`), or it is refused when it begins with "-".
 */
export function wordsFor(parts: readonly Part[], values: Values): string[] {
  const words: string[] = [];
  let isPastOptions = false;
  for (const part of parts) {
    if (typeof part === 'string') {
      words.push(part);
      isPastOptions ||= part === '--';
    } else if (part.put === 'permission') words.push(...values.permission);
    else for (const value of [values[part.put] ?? []].flat()) {
      for (const word of part.as) {
        if (word.includes('{}') && word.startsWith('{}') && !isPastOptions && value.startsWith('-')) {
          throw trouble('looks-like-option', `This begins with "-", and the program would take it for one of its options: ${value.slice(0, 60)}. Write a word before it.`);
        }
        const whole = word.split('{}').join(value);
        if (whole.includes('\0')) throw trouble('bad-words', 'There is a letter in this (NUL) that no program can be given.');
        if (Buffer.byteLength(whole) > longest) throw trouble('too-long', 'This is too long for a command line. Put it into a file and name the file.');
        words.push(whole);
      }
    }
  }
  return words;
}
