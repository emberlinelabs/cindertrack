import { undo } from '@codemirror/commands';
import { EditorView } from '@codemirror/view';
import { afterEach, expect, test } from 'vitest';
import { createEditor, type Editor } from '../editor.ts';
import { editorLook } from '../editor-look.ts';

const editors: Editor[] = [];
afterEach(() => editors.splice(0).forEach((editor) => editor.end()));

let changes = 0;
function edit(text: string, more: Partial<Parameters<typeof createEditor>[0]> = {}): Editor {
  changes = 0;
  const editor = createEditor({ path: 'a.txt', text, changed: () => void changes++, ...more });
  editors.push(editor);
  document.body.append(editor.dom);
  return editor;
}
const type = ({ view }: Editor, at: number, insert: string) => view.dispatch({ changes: { from: at, insert }, userEvent: 'input.type' });

test('a text comes out as it went in, whatever its line ends are', () => {
  for (const text of ['a\nb\n', 'a\r\nb', 'a\r\nb\nc\r', 'a\rb', '', '\n', 'a\u2028b\u0085c']) expect(edit(text).text()).toBe(text);
});

test('the caret is seen: the border that is taken away for the other direction comes before ours', () => {
  const { view } = edit('one', { look: editorLook(() => {}) });
  const rules = view.state.facet(EditorView.styleModule).map((module) => module.getRules()).join('\n');
  const [, caret] = /\.cm-cursor[^{]*\{([^}]*border-inline-start[^}]*)\}/.exec(rules)!;
  expect(caret!.indexOf('border-left-width: 0')).toBeGreaterThanOrEqual(0);
  expect(caret!.indexOf('border-left-width')).toBeLessThan(caret!.indexOf('border-inline-start'));
});

test('new lines get the line ends the file has', () => {
  const editor = edit('a\r\nb\r\n');
  type(editor, 1, '\nx');
  expect(editor.text()).toBe('a\r\nx\r\nb\r\n');
  const mixed = edit('a\r\nb\nc');
  type(mixed, mixed.view.state.doc.length, '\nd');
  expect(mixed.text()).toBe('a\r\nb\nc\nd');
});

test('it is told of what the person changes, not of what comes from the disk', () => {
  const editor = edit('one\ntwo\nthree\n');
  editor.view.dispatch({ selection: { anchor: 9 } });
  editor.take('zero\none\ntwo\nthree\n');
  expect([editor.text(), changes]).toEqual(['zero\none\ntwo\nthree\n', 0]);
  expect(editor.view.state.selection.main.head).toBe(14);
  type(editor, 0, 'x');
  expect(changes).toBe(1);
  undo(editor.view);
  expect(editor.text()).toBe('zero\none\ntwo\nthree\n');
  undo(editor.view);
  expect(editor.text(), 'what the disk said cannot be undone').toBe('zero\none\ntwo\nthree\n');
  editor.take('a\r\nb');
  expect(editor.text()).toBe('a\r\nb');
});

test('a line beyond the end lands on the last; what is selected comes with its lines', () => {
  const editor = edit('one\ntwo\nthree');
  editor.goTo(99);
  expect(editor.view.state.selection.main.head).toBe(8);
  editor.goTo(2, 2);
  expect(editor.view.state.selection.main.head).toBe(5);
  expect(editor.selected()).toBeNull();
  editor.view.dispatch({ selection: { anchor: 1, head: 5 } });
  expect(editor.selected()).toEqual({ from: 1, to: 2, text: 'one\ntwo' });
  editor.view.dispatch({ selection: { anchor: 0, head: 4 } });
  expect(editor.selected(), 'the line after a whole one is not meant').toEqual({ from: 1, to: 1, text: 'one' });
});

test('for reading only: nothing can be typed, and it can be reached by the keyboard', () => {
  const editor = edit('one', { readOnly: true });
  const content = editor.dom.querySelector('.cm-content')!;
  expect([content.getAttribute('contenteditable'), content.getAttribute('tabindex'), content.getAttribute('aria-label')]).toEqual(['false', '0', 'a.txt']);
  editor.setReadOnly(false);
  expect(content.getAttribute('contenteditable')).toBe('true');
});

test('colours come when the language is there, as names for the look; huge texts get none', async () => {
  const editor = edit('const a = 1;', { path: 'x/a.ts' });
  expect(await editor.coloured).toBe(true);
  expect(editor.dom.querySelector('.tok-keyword')?.textContent).toBe('const');
  expect(await edit('const a = 1;'.repeat(30_000), { path: 'a.ts' }).coloured).toBe(false);
  expect(await edit(`const a = "${'x'.repeat(10_001)}";`, { path: 'a.ts' }).coloured).toBe(false);
  expect(await edit('x', { path: 'a.unknown' }).coloured).toBe(false);
});

test('wrapping can be switched', () => {
  const editor = edit('one', { wrap: true });
  const isWrapped = () => editor.dom.querySelector('.cm-lineWrapping') !== null;
  expect(isWrapped()).toBe(true);
  editor.setWrap(false);
  expect(isWrapped()).toBe(false);
});
