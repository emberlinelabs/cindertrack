import { stripVTControlCharacters } from 'node:util';

const names = /(?:\b|_|py|vi|c|nex|unit)tests?(?![a-z])|\b(?:e2e|jest|mocha|rspec|phpunit|playwright|tox|make check|(?:npm|pnpm|yarn|cargo) t)\b/;
/** Whether this line runs tests, as far as its words say so. One too many costs a look at what it prints. */
export const runsTests = (command: string): boolean => names.test(command);

/** Lines that say how far a run is: so many of so many, or so many of a hundred. A build counts its steps alike (`[4/4] Building…`, `[ 50%] Linking`), so each asks for more than the numbers. */
const told = [
  // `tests/run.mjs` of this project, and whatever says nothing else on its line; Playwright (line)
  /^\s*\[(\d{1,7})\/(\d{1,7})\](?:\s*$|.* › )/,
  // cargo nextest, also `TRY 2 PASS` and `FLAKY 2/2`
  /^\s*[A-Z][A-Z0-9 +/-]* \[[^\]]*\] \(\s*(\d{1,7})\/(\d{1,7})\)/,
  // CTest
  /^\s*(\d{1,7})\/(\d{1,7}) Test\s+#/,
  // PHPUnit
  /\s(\d{1,7}) \/ (\d{1,7}) \(\s*\d{1,3}%\)$/,
  // pytest: with the files, with `-q` in dots, and with several workers
  /^(?:\S+\.py\b.*|[.FEsxXR]+\s*)\s\[\s*(\d{1,3})%\]$/,
  /^\[gw\d+\] \[\s*(\d{1,3})%\]/,
];
/** Playwright (list) and `cargo test` say at the beginning how many there are, and then only name each. */
const begins = /^[Rr]unning (\d{1,7}) tests?\b/;
const named = /^test .+ \.\.\. |^\s*[✓✘-]\s+\d+ (?=.* › )(?!.*\(retry #)/;
/** No line of the above is longer, with its colours; one of 64 KB, looked at by each of them, would hold up the whole core. */
const longest = 500;

/**
 * How much of its tests is over, from 0 to 1 in whole per cent, by the end of what a run has printed. Undefined: it does not tell.
 * shortcut: Jest, Vitest, Mocha, `go test` and `node --test` never say in a log how many there are; more only with a reporter of ours in them.
 * shortcut: `begins` is out of sight once 64 KB came after it (`adapters/printed.ts`), some 600 tests; more only if the runner reads the whole file.
 */
export function testsOver(text: string): number | undefined {
  let share: number | undefined;
  let [over, all] = [0, 0];
  // Rounded down: it is not all before the last one is over.
  const set = (some: number, of: number) => { if (of > 0) share = Math.min(100, Math.floor((some * 100) / of)) / 100; };
  // What writes over its own line parts it with `\r` alone.
  for (const raw of text.split(/[\r\n]+/)) {
    if (raw.length > longest) continue;
    const line = stripVTControlCharacters(raw);
    const begun = begins.exec(line);
    if (begun) {
      [over, all] = [0, Number(begun[1])];
      // Until it names the first one: with dots alone it never does.
      if (all > 0) share = undefined;
    } else if (named.test(line)) set(++over, all);
    for (const one of told) {
      const [, some, of = '100'] = one.exec(line) ?? [];
      if (some) set(Number(some), Number(of));
    }
  }
  return share;
}
