/** What came of a cell. Nothing in it is trusted: `html` is only ever shown in the closed frame. */
export type Gave =
  | { is: 'text' | 'trouble' | 'words'; text: string }
  | { is: 'picture'; src: string; name: string }
  | { is: 'page'; html: string; text: string };
export type Cell = { is: 'words' | 'raw'; text: string } | { is: 'code'; text: string; turn: number | null; gave: Gave[] };
export interface Notebook {
  language: string;
  cells: Cell[];
}

type Loose = Record<string, any> | null | undefined;
const textOf = (said: unknown): string => (Array.isArray(said) ? said.filter((one) => typeof one === 'string').join('') : typeof said === 'string' ? said : '');

/** A Jupyter notebook as it was saved. Null: it is none, or one from before 2015, which had another shape. */
export function notebookOf(text: string): Notebook | null {
  let said: Loose;
  try {
    said = JSON.parse(text) as Loose;
  } catch {
    return null;
  }
  if (!Array.isArray(said?.cells)) return null;
  const language = said.metadata?.language_info?.name ?? said.metadata?.kernelspec?.language;
  return { language: typeof language === 'string' ? language.toLowerCase() : 'python', cells: (said.cells as Loose[]).flatMap(cellOf) };
}

function cellOf(cell: Loose): Cell[] {
  const text = textOf(cell?.source);
  if (cell?.cell_type === 'markdown' || cell?.cell_type === 'raw') return text.trim() ? [{ is: cell.cell_type === 'raw' ? 'raw' : 'words', text }] : [];
  if (cell?.cell_type !== 'code') return [];
  const gave = Array.isArray(cell.outputs) ? (cell.outputs as Loose[]).flatMap(gaveOf) : [];
  if (!text.trim() && gave.length === 0) return [];
  return [{ is: 'code', text, turn: typeof cell.execution_count === 'number' ? cell.execution_count : null, gave }];
}

/** Of several forms of one thing the best a page can show. */
function gaveOf(output: Loose): Gave[] {
  if (output?.output_type === 'stream') return [{ is: 'text', text: textOf(output.text) }];
  if (output?.output_type === 'error') {
    const lines = Array.isArray(output.traceback) ? output.traceback.filter((one: unknown) => typeof one === 'string').join('\n') : '';
    return [{ is: 'trouble', text: lines || `${textOf(output.ename)}: ${textOf(output.evalue)}` }];
  }
  const data = output?.data as Loose;
  if (!data) return [];
  const name = textOf(data['text/plain']);
  for (const type of ['image/png', 'image/jpeg', 'image/gif', 'image/webp']) {
    if (data[type]) return [{ is: 'picture', src: `data:${type};base64,${textOf(data[type]).replaceAll(/\s/g, '')}`, name }];
  }
  if (data['image/svg+xml']) return [{ is: 'picture', src: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(textOf(data['image/svg+xml']))}`, name }];
  if (data['text/html']) return [{ is: 'page', html: textOf(data['text/html']), text: name }];
  if (data['text/markdown'] || data['text/latex']) return [{ is: 'words', text: textOf(data['text/markdown'] ?? data['text/latex']) }];
  if (data['application/json'] !== undefined) return [{ is: 'text', text: JSON.stringify(data['application/json'], null, 2) }];
  return name ? [{ is: 'text', text: name }] : [];
}
