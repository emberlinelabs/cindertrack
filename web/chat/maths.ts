/** Around a formula on its way through Markdown, as a piece of code no hand has written; the third stands for the end of a line. */
const [from, to, end] = ['\uE000', '\uE001', '\uE002'];

const functions = /\b(?:arccos|arcsin|arctan|arg|cos|cosh|cot|csc|deg|det|dim|exp|gcd|inf|ker|lcm|lim|ln|log|max|min|mod|sec|sin|sinh|sup|tan|tanh)\b/g;
const prose = /\b(?:an|as|at|be|by|do|go|if|in|is|it|me|my|no|of|on|or|so|to|up|us|we|cd|cp|ls|mv|rm)\b/i;

/** Whether this is surely a formula: not money, no name out of a shell, no sentence. `isAlone`: between `$$` on lines of their own, where words may stand. */
export function isFormula(tex: string, isAlone = false): boolean {
  const hasCommand = /\\(?:[a-zA-Z]+|[,;:!{}|\\])/.test(tex);
  const hasSign = hasCommand || /[\^_=]/.test(tex);
  if (isAlone) return hasSign || /^\s*\p{L}\s*$/u.test(tex);
  const rest = tex.replaceAll(/\\(?:text\w*|math\w+|operatorname\*?|mbox|begin|end)\s*\{[^{}]*\}/g, ' ').replaceAll(/\\[a-zA-Z]+/g, ' ').replaceAll(/([_^])\{[^{}]*\}/g, '$1 ').replaceAll(functions, ' ');
  // Words, a name such as MY_X, letters with marks, or an amount.
  if (/\p{L}{3}/u.test(rest) || prose.test(rest) || /^[A-Z]{2,}_/.test(rest) || /[\u00C0-\u024F\u1E00-\u1EFF]/.test(rest) || /^\s*\d[\d.,]*\s?[kmb]?\s*$/i.test(rest)) return false;
  return hasSign || /[a-zA-Z]/.test(rest);
}

/** Code, addresses, pictures and marks of HTML are passed over; what is left may be a formula. */
const pieces = new RegExp(
  [
    '(?<=^|\\n)[ \\t>]*(?:(?:[-+*]|\\d+[.)])[ \\t]+)*(`{3,}|~{3,})[^\\n`]*(?:\\n(?:[^]*?\\n)??[ \\t>]*\\1[`~]*[ \\t]*(?=\\n|$)|\\n[^]*$|$)',
    '(`+)(?!`)[^]*?(?<!`)\\2(?!`)',
    '!\\[[^\\]\\n]*\\]\\([^)\\n]*\\)|\\]\\([^)\\n]*\\)|https?://\\S+|<[a-zA-Z/!][^>\\n]*>|\\\\\\$',
    '(\\$\\$(?:\\\\.|[^$\\\\`])+?\\$\\$|\\\\\\[(?:(?!\\\\\\])[^`])+?\\\\\\](?!\\()|\\\\\\((?:(?!\\\\\\))[^`\\n])+?\\\\\\))',
    '((?<![\\w$\\\\])\\$(?![\\s$]|\\{\\w+\\})(?:\\\\.|[^$\\\\\\n`])+?(?<!\\s)\\$(?![\\w$({]))',
  ].join('|'),
  'g',
);

const inside = (written: string): string => {
  const cut = written.startsWith('$') && !written.startsWith('$$') ? 1 : 2;
  return written.slice(cut, -cut);
};

/** The text with every formula in it as a piece of code, which Markdown leaves as it is. `grows`: a formula at the end may still be open. */
export function withFormulas(text: string, grows = false): string {
  if (!/\$|\\[([]/.test(text) || text.includes(from)) return text;
  let out = '';
  let last = 0;
  const put = (at: number, written: string) => {
    const isInTable = /^\s*\|/.test(text.slice(text.lastIndexOf('\n', at - 1) + 1, at));
    out += `${text.slice(last, at)}\`${from}${(isInTable ? written.replaceAll('|', '\\|') : written).replaceAll('\n', end)}${to}\``;
    last = at + written.length;
  };
  pieces.lastIndex = 0;
  for (let found = pieces.exec(text); found; found = pieces.exec(text)) {
    const written = found[3] ?? found[4];
    if (written === undefined) continue;
    const at = found.index;
    const isAlone = /^(?:\$\$|\\\[)/.test(written) && /(?:^|\n)[ \t>]*$/.test(text.slice(0, at)) && /^[ \t]*(?:\n|$)/.test(text.slice(at + written.length));
    const tex = inside(written);
    // `\[x\]` is also how a bracket is written that is no link.
    if (/\n[ \t>]*\n/.test(written) || !isFormula(tex, isAlone) || (written.startsWith('\\[') && !/[\\^_=]/.test(tex))) pieces.lastIndex = at + (found[3] ? 2 : 1);
    else put(at, written);
  }
  const open = grows ? text.slice(last).search(/(?<=^|\n)[ \t]*(?:\$\$|\\\[)(?![^]*(?:\$\$|\\\]|`))/) : -1;
  if (open >= 0) put(last + open, text.slice(last + open));
  return out + text.slice(last);
}

export interface Formula {
  /** As it stands in the text, with its signs around it. */
  written: string;
  tex: string;
  isDisplay: boolean;
}
/** The formula this piece of code is, if it is one. */
export function formulaIn(code: string): Formula | null {
  if (!code.startsWith(from) || !code.endsWith(to)) return null;
  const written = code.slice(1, -1).replaceAll(end, '\n').trim();
  const tex = inside(written);
  const lines = tex.split('\n');
  const isQuoted = lines.length > 1 && lines.slice(1).every((line) => /^\s*>/.test(line));
  return { written, tex: isQuoted ? lines.map((line) => line.replace(/^\s*>\s?/, '')).join('\n') : tex, isDisplay: /^(?:\$\$|\\\[)/.test(written) };
}
/** Code that is set in by four blanks was not seen above: there everything stands as it was. */
export const asWritten = (code: string): string => code.replaceAll(new RegExp(`\`${from}([^${to}]*)${to}\``, 'g'), (_, written: string) => written.replaceAll(end, '\n'));

let draw: typeof import('temml').default | null = null;
export const canDraw = (): boolean => draw !== null;
/** Comes only when a formula is there. */
export async function learnToDraw(): Promise<void> {
  const [temml] = await Promise.all([import('temml'), import('temml/dist/Temml-Local.css')]);
  draw = temml.default;
}
/** MathML; null when it is broken. Commands that lead or load somewhere are not known to it. */
export function drawn({ tex, isDisplay }: Formula): string | null {
  try {
    return draw!.renderToString(tex, { displayMode: isDisplay, throwOnError: true, trust: false, maxSize: [40, 400] });
  } catch {
    return null;
  }
}

/** What is marked in the page, with every formula as it was written; null when there is none in it. */
export function markedWithFormulas(marked: Selection | null): { text: string; html: string } | null {
  if (!marked || marked.isCollapsed || marked.rangeCount === 0) return null;
  const range = marked.getRangeAt(0).cloneRange();
  const formulaAt = (node: Node) => (node instanceof Element ? node : node.parentElement)?.closest('[data-tex]');
  const [first, last] = [formulaAt(range.startContainer), formulaAt(range.endContainer)];
  if (first) range.setStartBefore(first);
  if (last) range.setEndAfter(last);
  const copy = document.createElement('div');
  copy.className = 'sr-only';
  copy.append(range.cloneContents());
  const formulas = copy.querySelectorAll<HTMLElement>('[data-tex]');
  if (formulas.length === 0) return null;
  for (const one of formulas) {
    const tex = document.createElement('span');
    // A formula of several lines stays one.
    tex.style.whiteSpace = 'pre-wrap';
    tex.textContent = one.dataset.tex!;
    one.replaceWith(tex);
  }
  const html = copy.innerHTML;
  // Where a line ends is known only of what stands in the page.
  document.body.append(copy);
  const text = copy.innerText;
  copy.remove();
  return { text, html };
}
