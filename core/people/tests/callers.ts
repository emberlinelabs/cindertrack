import { globSync, readFileSync } from 'node:fs';
import path from 'node:path';

export type Known = { method: string; path: string };

const root = path.join(import.meta.dirname, '../../..');
/** The app, `ct`, the computer's own app, the command line, and what the documents promise to scripts. */
const places = ['web/**/*.{ts,tsx}', 'tui/src/**/*.rs', 'desktop/*.ts', '*.mjs', 'core/command/**/*.ts', 'core/people/*.ts', 'docs/*.md', 'skills/**/*.md'];

/** What the files of one folder say, together: a way is often begun in one of them and ended in another. */
function said(): string[] {
  const files = globSync(places, { cwd: root }).filter((file) => !/(^|\/)tests\/|show-world|\/show\.tsx/.test(file));
  return [...Map.groupBy(files, (file) => path.dirname(file)).values()].map((some) => some.map((file) => readFileSync(path.join(root, file), 'utf8')).join('\n'));
}

/**
 * The routes nobody calls: in no folder of code stand its last word, written as a part of an address, the thing it is about, and its method.
 * A net and no proof: a word that is also said for something else hides a route.
 */
export function uncalled(routes: Known[]): string[] {
  const folders = said();
  const isCalled = ({ method, path: way }: Known) => {
    const parts = way.split('/').slice(2);
    const last = parts.findLastIndex((part) => !part.startsWith(':'));
    const isOfOne = last < parts.length - 1;
    // `'issues'`, `git/issues?`, `/${id}/back`; and with one of them behind it, `people/${id}`, or `${where}/${id}` beside its beginning.
    const word = new RegExp(`['"\`/]${parts[last]}${isOfOne ? '(?:/[$:{]|\\$\\{)' : '(?:[\'"\`?]|\\$\\{)'}`);
    const isBegun = (text: string) => isOfOne && text.includes(`'/api/${parts.slice(0, last + 1).join('/')}'`) && /`\$\{\w+\}\/\$\{/.test(text);
    const about = parts[0] === 'projects' ? /\/api\/projects|\bway(?:To|Of)\(/ : new RegExp(`/api/${parts[0]}\\b`);
    return folders.some((text) => (word.test(text) || isBegun(text)) && about.test(text) && (method === 'GET' || new RegExp(`\\b${method}\\b|\\b${method.toLowerCase()}\\w*[(<]`).test(text)));
  };
  return routes.filter((route) => !isCalled(route)).map(({ method, path: way }) => `${method} ${way}`);
}
