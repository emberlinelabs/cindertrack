import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { Language } from '../protocol/languages.ts';
import type { Texts } from '../protocol/words.ts';

export const root = path.join(import.meta.dirname, '..');
/** Five files a language: what the screens say, what the core says, what the code of the core and the agents says in English, what only a terminal says, and what the desktop app says around its window. */
export const folders = ['web/words', 'core/words', 'protocol/words', 'tui/words', 'desktop/words'] as const;
export type Folder = (typeof folders)[number];
/** By plural form; a plain text stands as `other`. */
export type Forms = Record<string, string>;

export function filesOf(folder: Folder, language: Language): Texts | null {
  const file = path.join(root, folder, `${language}.json`);
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null;
}

/** Keys that stand twice in one group of a file: only the last is read, so the text of the first is lost without a word. */
export function twiceIn(json: string): string[] {
  const groups: Set<string>[] = [];
  const twice: string[] = [];
  for (const [, key, sign] of json.matchAll(/("(?:[^"\\]|\\.)*")(?=\s*:)|"(?:[^"\\]|\\.)*"|([{}])/g)) {
    if (sign === '{') groups.push(new Set());
    else if (sign === '}') groups.pop();
    else if (key) { if (groups.at(-1)!.has(key)) twice.push(key.slice(1, -1)); groups.at(-1)!.add(key); }
  }
  return twice;
}

/** Every key with the texts that stand under it. */
export function formsIn(texts: Texts, before = ''): Map<string, Forms> {
  return new Map(Object.entries(texts).flatMap(([name, value]): [string, Forms][] => {
    if (typeof value === 'string') return [[before + name, { other: value }]];
    if (typeof value.other === 'string') return [[before + name, value as Forms]];
    return [...formsIn(value, `${before}${name}.`)];
  }));
}

/** Names, units and words of the trade that are written alike in many languages. */
const alike = new Set(`Browser Folder Normal Output Tablet Tip Version Agent Agents App Branch Cache Chat Chats Claude CinderTrack Cloud Code Codex Console Commit Commits Diff Email English Enter Fetch File Files Git GitHub Goal Goals Host ID Issue Key Link Log Merge Mode Model Models MB OK PR Pi
Min Plugin Plugins Port Ports Prompt Pull Push QR Rebase Repository Server Servers Skill Skills Slash Stage SVG System Tag Tailscale Terminal Terminals Token Tokens Unix URL Web Worktree Worktrees Xcode iOS iPhone API Webhook Esc Shift Simulator Tab Text Name Status Start Stop Test Tests Plan Panel Pause Menu Info`.split(/\s+/));
const holes = (text: string) => [...new Set(text.match(/\{\w+\}/g))].sort();
/** What is left of it when holes, marks, names with a dot in them and the words above are gone. */
const ownWords = (text: string) => (text.replaceAll(/\{\w+\}|\S+\.\w\S*/g, ' ').match(/\p{L}[\p{L}\p{N}]+/gu) ?? []).filter((word) => !alike.has(word[0]!.toUpperCase() + word.slice(1)) && !alike.has(word));

/** The forms a whole number can take in it; others, such as the one for a million in French, may be there. */
export function formsNeeded(language: string): string[] {
  const rules = new Intl.PluralRules(language);
  return [...new Set([...Array.from({ length: 201 }, (_, count) => rules.select(count)), 'other'])];
}

/** What is wrong with a file of texts beside the English one, in words. `same`: keys that may read as in English. */
export function faultsOf(language: string, texts: Texts, english: Texts, same: ReadonlySet<string> = new Set()): string[] {
  const [mine, model] = [formsIn(texts), formsIn(english)];
  const may = new Intl.PluralRules(language).resolvedOptions().pluralCategories;
  const faults = [...mine.keys()].filter((key) => !model.has(key)).map((key) => `${key}: not in English`);
  for (const [key, theirs] of model) {
    const own = mine.get(key);
    if (!own) {
      faults.push(`${key}: missing`);
      continue;
    }
    if (Object.keys(theirs).length > 1) for (const form of formsNeeded(language)) if (own[form] === undefined) faults.push(`${key}: no form "${form}"`);
    for (const [form, text] of Object.entries(own)) {
      if (form !== 'other' && !may.includes(form as Intl.LDMLPluralRule)) faults.push(`${key}: "${form}" is no form of ${language}`);
      if (text.trim() === '') faults.push(`${key}: empty`);
      // One, two and none may be said in words, without the number.
      const extra = holes(text).filter((hole) => !holes(theirs.other!).includes(hole));
      const lost = holes(theirs[form] ?? theirs.other!).filter((hole) => !holes(text).includes(hole) && !(form !== 'other' && hole === '{count}'));
      if (extra.length + lost.length > 0) faults.push(`${key}: other holes (${[...extra, ...lost].join(' ')})`);
    }
    if (language === 'en') continue;
    if (own.other === theirs.other && !same.has(key) && ownWords(own.other!).length > 0) faults.push(`${key}: as in English`);
    // A label stands where there is little room; a sentence may break.
    const isLabel = theirs.other!.length <= 24 && !/[.:,\n]|\{/.test(theirs.other!);
    if (isLabel && own.other!.length > Math.max(2 * theirs.other!.length, 20)) faults.push(`${key}: more than twice as long (${own.other})`);
  }
  return faults;
}
