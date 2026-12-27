import { BookOpen, Braces, Database, File, FileCode2, FileText, Globe, Hash, Image, Settings2, SquareTerminal, type LucideIcon } from 'lucide-react';
import './code.css';
import './file-sign.css';

/** The colours are those of code: `[data-code]` in code.css. */
const kinds: [sign: LucideIcon, colour: 'key' | 'val' | 'num' | 'type' | undefined, endings: string][] = [
  [FileCode2, 'num', 'ts tsx mts cts py rb rs go java kt swift c h cc cpp hpp cs php lua dart vue svelte'],
  [FileCode2, 'type', 'js jsx mjs cjs'],
  [Hash, 'key', 'css scss sass less'],
  [Globe, 'key', 'html htm xml'],
  [Image, 'key', 'svg png jpg jpeg gif webp avif ico'],
  [Braces, 'type', 'json jsonc json5'],
  [Settings2, 'type', 'yml yaml toml ini env conf'],
  [Database, 'type', 'sql db sqlite csv'],
  [SquareTerminal, 'val', 'sh bash zsh fish ps1'],
  [BookOpen, 'num', 'md mdx'],
  [FileText, undefined, 'txt log pdf doc docx'],
];
const byEnding = new Map(kinds.flatMap(([Sign, colour, endings]) => endings.split(' ').map((ending) => [ending, { Sign, colour }] as const)));

/** A small drawing in a colour of its kind: what sort of file it is, before one has read its name. */
export function FileSign({ path }: { path: string }) {
  const name = path.slice(path.lastIndexOf('/') + 1);
  const { Sign, colour } = byEnding.get(name.slice(name.lastIndexOf('.') + 1).toLowerCase()) ?? { Sign: File, colour: undefined };
  return <i className="file-sign" data-code={/[._](?:test|spec)\./.test(name) ? 'val' : colour} aria-hidden><Sign /></i>;
}
