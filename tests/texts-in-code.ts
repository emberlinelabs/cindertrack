import { globSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { parseSync } from 'vite';

const root = path.join(import.meta.dirname, '..');

/** Calls whose words may reach a person, and fields of what is sent to one. */
const calls = new Set(['refuse', 'Refusal', 'Refused', 'RunnerError', 'trouble', 'not', 'no', 'say', 'said', 'sayOnce', 'warn', 'rest', 'over', 'bye', 'Error', 'Silent', 'refusalOf']);
const fields = new Set(['text', 'trouble', 'reason', 'why', 'undrawable', 'said', 'error']);

export interface TextInCode {
  file: string;
  line: number;
  /** Each value in it is `{}`. */
  text: string;
  /** Words that stand in the code for one of its holes: no language can reach them there. */
  inHoles: string[];
}
/** A node of the tree of a program; every kind has other fields. */
type Node = { type: string; start: number } & Record<string, any>;

const wholeOf = ({ quasis }: Node): string => quasis.map(({ value }: Node) => value.cooked).join('{}');

/** The words an expression can become, as far as they stand in it: what is handed to a call, or asked about, does not count. */
function wordsIn(node: Node): string[] {
  switch (node.type) {
    case 'Literal': return typeof node.value === 'string' && /\p{L}{2}/u.test(node.value) ? [node.value] : [];
    case 'TemplateLiteral': return [wholeOf(node)].filter((text) => /\p{L}{2}/u.test(text)).concat(node.expressions.flatMap(wordsIn));
    case 'ConditionalExpression': return [node.consequent, node.alternate].flatMap(wordsIn);
    case 'LogicalExpression': return [node.left, node.right].flatMap(wordsIn);
    default: return [];
  }
}

/** Every sentence of the core, the agents, the runner, the shells and the line to the core that may reach a person: there English stands in the code. */
export function textsInCode(where = '{core,adapters,runner,shells,web/live}/**/*.ts'): TextInCode[] {
  const files = globSync(where, { cwd: root }).filter((file) => !/\/(tests|testkit)\//.test(file)).sort();
  return files.flatMap((file) => textsOf(file, readFileSync(path.join(root, file), 'utf8')));
}

export function textsOf(file: string, code: string): TextInCode[] {
  const { program, errors } = parseSync(file, code);
  if (errors.length > 0) throw new Error(`${file}: ${errors[0]!.message}`);
  const found: TextInCode[] = [];
  const lineOf = ({ start }: Node) => code.slice(0, start).split('\n').length;
  const take = (node: Node, text: string) => {
    // A sentence: it begins large or with a value, and has three words at least.
    if (/^(\p{Lu}|["`]?\{\}).* .* /su.test(text)) found.push({ file, line: lineOf(node), text, inHoles: (node.expressions ?? []).flatMap(wordsIn) });
  };
  /** The sentences an expression can become. */
  function read(node: Node): void {
    if (node.type === 'Literal' && typeof node.value === 'string') take(node, node.value);
    if (node.type === 'TemplateLiteral') take(node, wholeOf(node));
    if (node.type === 'ConditionalExpression') [node.consequent, node.alternate].forEach(read);
    if (node.type === 'LogicalExpression') [node.left, node.right].forEach(read);
    if (node.type === 'ArrowFunctionExpression' && node.expression) read(node.body);
  }
  function walk(node: Node): void {
    if (node.type === 'CallExpression' || node.type === 'NewExpression') {
      const [, values] = node.arguments;
      if (/^(web|core)\//.test(file) && ['t', 'say'].includes(node.callee.name) && values?.type === 'ObjectExpression') {
        // `{file}`: how a hole is written, for whoever writes one. "~/": a path.
        const inHoles = values.properties.flatMap((one: Node) => (one.value ? wordsIn(one.value) : [])).filter((text: string) => !/^(\{\w+\}|~\/.*)$/.test(text));
        if (inHoles.length > 0) found.push({ file, line: lineOf(node), text: '', inHoles });
      }
      if (calls.has(node.callee.name ?? node.callee.property?.name)) node.arguments.forEach(read);
    // Of an agent a note is for the person (`About.note`); in the core it is what the agent is told.
    } else if (node.type === 'Property' && (fields.has(node.key.name) || (node.key.name === 'note' && file.startsWith('adapters/')))) read(node.value);
    for (const value of Object.values(node)) for (const child of Array.isArray(value) ? value : [value]) if (child && typeof child.type === 'string') walk(child);
  }
  walk(program as unknown as Node);
  return found;
}
