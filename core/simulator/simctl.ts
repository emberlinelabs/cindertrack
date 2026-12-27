import { execFile } from 'node:child_process';

/** Runs a program of the system and gives what it printed. Fails with what it said about its failure. */
export type Run = (program: 'xcrun' | 'plutil' | 'xcode-select', words: string[], limit?: number) => Promise<Buffer>;

export const runHere: Run = (program, words, limit = 60_000) =>
  new Promise((resolve, reject) => {
    execFile(program, words, { encoding: 'buffer', maxBuffer: 64 * 1024 * 1024, timeout: limit }, (error, output, said) => {
      if (error) reject(new Error(error.killed ? 'It took too long.' : lastWords(said) || error.message));
      else resolve(output);
    });
  });

/** simctl puts the reason at the end, behind lines about domains and codes. */
const lastWords = (said: Buffer) => said.toString().trim().split('\n').at(-1)!.trim().slice(0, 300);
