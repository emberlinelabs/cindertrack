import type { HighlighterCore, ThemeRegistrationRaw } from 'shiki/core';

export type CodeKind = 'key' | 'val' | 'num' | 'fn' | 'type' | 'note';
export interface CodePiece { text: string; kind?: CodeKind }

const scopes: Record<CodeKind, string[]> = {
  note: ['comment', 'punctuation.definition.comment'],
  key: ['keyword', 'storage', 'keyword.operator.new', 'keyword.operator.expression', 'variable.language', 'support.type.primitive', 'support.type.builtin', 'entity.name.tag', 'markup.heading'],
  val: ['string', 'markup.inline.raw'],
  num: ['constant', 'constant.numeric', 'constant.language', 'support.constant'],
  fn: ['entity.name.function', 'support.function', 'meta.function-call entity.name.function', 'entity.other.attribute-name', 'support.type.property-name'],
  type: ['entity.name.type', 'entity.name.class', 'support.class', 'entity.other.inherited-class', 'entity.name.namespace'],
};
const colourOf = (kind: string) => `var(--code-${kind})`;
const theme: ThemeRegistrationRaw = {
  name: 'cinder', type: 'dark',
  settings: [
    { settings: { foreground: colourOf('plain'), background: colourOf('back') } },
    // Signs like "=" and "+" are read, not looked for.
    { scope: ['keyword.operator'], settings: { foreground: colourOf('plain') } },
    ...Object.entries(scopes).map(([kind, scope]) => ({ scope, settings: { foreground: colourOf(kind) } })),
  ],
};

let ready: Promise<HighlighterCore> | undefined;
async function load(): Promise<HighlighterCore> {
  const [{ createHighlighterCore }, { createJavaScriptRegexEngine }] = await Promise.all([import('shiki/core'), import('shiki/engine/javascript')]);
  return createHighlighterCore({ themes: [theme], langs: [], engine: createJavaScriptRegexEngine({ forgiving: true }) });
}

/** Lines of pieces, or nothing for a language that is not known. The first of a language can take a second of hard work: not for the page's own thread. */
export async function piecesOf(text: string, language: string): Promise<CodePiece[][] | null> {
  const { bundledLanguages } = await import('shiki/langs');
  const name = language.toLowerCase() as keyof typeof bundledLanguages;
  if (!Object.hasOwn(bundledLanguages, name)) return null;
  const highlighter = await (ready ??= load());
  await highlighter.loadLanguage(bundledLanguages[name]);
  return highlighter.codeToTokensBase(text, { lang: name, theme: 'cinder', tokenizeTimeLimit: 0 }).map((line) =>
    line.map(({ content, color }) => {
      const kind = /--code-(\w+)/.exec(color ?? '')?.[1];
      return kind && kind in scopes ? { text: content, kind: kind as CodeKind } : { text: content };
    }),
  );
}
