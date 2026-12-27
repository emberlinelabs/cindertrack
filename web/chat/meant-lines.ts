import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

interface Node {
  type: string;
  value?: string;
  children?: Node[];
  position?: { start: { offset?: number }; end: { offset?: number } };
}

/** A list and a table make their own lines, and what goes on in an item was only wrapped. */
const own = new Set(['list', 'table']);

/** Remark: in a talk a line break is meant, where Markdown makes a space of it. */
export function meantLines() {
  return function walk(node: Node): void {
    if (own.has(node.type)) return;
    node.children = node.children?.flatMap((child): Node[] => {
      walk(child);
      if (child.type !== 'text' || !child.value?.includes('\n')) return [child];
      return child.value.split('\n').flatMap((value, index) => [...(index > 0 ? [{ type: 'break' }] : []), ...(value ? [{ type: 'text', value }] : [])]);
    });
  };
}

/** The same said in Markdown itself, for a reader that is not ours: two spaces before the end of such a line. */
export function withMeantLines(text: string): string {
  const breaks: number[] = [];
  const find = (node: Node): void => {
    const { start, end } = node.position ?? { start: {}, end: {} };
    if (own.has(node.type)) return;
    if (node.type === 'paragraph' && /\$\$|\\\[/.test(text.slice(start.offset, end.offset))) return;
    if (node.type === 'text' && node.value?.includes('\n')) for (const { index } of text.slice(start.offset, end.offset).matchAll(/\r?\n/g)) breaks.push(start.offset! + index);
    node.children?.forEach(find);
  };
  Markdown({ children: text, remarkPlugins: [remarkGfm, () => find] });
  return breaks.reduceRight((all, at) => `${all.slice(0, at)}  ${all.slice(at)}`, text);
}
