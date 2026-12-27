/** What `ariaSnapshotJSON` of Playwright gives of a page: things with a role, a name and a number to reach them by, and plain texts. */
interface Node {
  role: string;
  name?: string;
  text?: string;
  children?: (Node | string)[];
  ref?: string;
  cursor?: string;
  url?: string;
  placeholder?: string;
  [state: string]: unknown;
}

const pressed = new Set([
  'button', 'link', 'textbox', 'searchbox', 'combobox', 'listbox', 'option', 'checkbox', 'radio', 'switch', 'slider', 'spinbutton', 'tab', 'menuitem',
  'menuitemcheckbox', 'menuitemradio', 'treeitem',
]);
const states = ['checked', 'disabled', 'expanded', 'pressed', 'selected', 'invalid'];
const longest = 8000;

const short = (text: string, most: number) => {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > most ? `${flat.slice(0, most)}…` : flat;
};

/**
 * What can be read and pressed on a page, one thing a line, with a number where something can be pressed or typed into. `hidden` are values
 * that are not shown on the page either. With `find` only the lines that hold it.
 */
export function outlineOf(nodes: unknown, { hidden = [], find }: { hidden?: string[]; find?: string } = {}): string {
  const lines: string[] = [];
  const secret = new Set(hidden.filter(Boolean));

  function walk(node: Node | string, depth: number): void {
    const add = (text: string) => void (text && lines.push('  '.repeat(Math.min(depth, 12)) + text));
    if (typeof node === 'string') return add(short(node, 500));
    const { role, name, text, children = [], ref, cursor, url, placeholder } = node;
    const canPress = pressed.has(role) || cursor === 'pointer';
    // A box that only holds others tells nothing.
    if (!canPress && !name && (role === 'generic' || role === 'none' || role === 'text')) {
      if (text) add(short(text, 500));
      for (const child of children) walk(child, depth);
      return;
    }
    const isSecret = role === 'textbox' && text !== undefined && secret.has(text);
    add(
      [
        canPress && ref && `[${ref}]`,
        role === 'generic' ? '' : role,
        name && JSON.stringify(short(name, 200)),
        ...states.filter((state) => node[state] !== undefined && node[state] !== false).map((state) => (node[state] === true ? state : `${state}=${node[state]}`)),
        text && (isSecret ? '(hidden)' : `: ${short(text, 500)}`),
        !text && placeholder && `(${short(placeholder, 100)})`,
        url && !/^(data|javascript|blob):/.test(url) && `-> ${short(url, 100)}`,
      ]
        .filter(Boolean)
        .join(' '),
    );
    for (const child of children) if (child !== name) walk(child, depth + 1);
  }

  for (const node of Array.isArray(nodes) ? nodes : [nodes]) walk(node as Node, 0);
  const wanted = find ? lines.filter((line) => line.toLowerCase().includes(find.toLowerCase())).map((line) => line.trim()) : lines;
  if (wanted.length === 0) return find ? `Nothing on the page holds ${JSON.stringify(find)}.` : 'The page is empty.';
  const whole = wanted.join('\n');
  if (whole.length <= longest) return whole;
  const cut = whole.slice(0, whole.lastIndexOf('\n', longest) + 1 || longest);
  return `${cut}(${wanted.length - cut.split('\n').length + 1} more lines: look for some of them with "find")`;
}
