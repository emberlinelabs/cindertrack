import { expect, test } from 'vitest';
import { notebookOf } from '../notebook.ts';

test('the cells of a notebook with what they gave, whichever way it writes a text', () => {
  const book = notebookOf(JSON.stringify({
    nbformat: 4, metadata: { language_info: { name: 'python' } },
    cells: [
      { cell_type: 'markdown', source: ['# One\n', 'two'] },
      { cell_type: 'code', execution_count: 3, source: 'print(1)', outputs: [
        { output_type: 'stream', name: 'stdout', text: ['1\n'] },
        { output_type: 'display_data', data: { 'image/png': 'iVBO\nRw0K', 'text/plain': '<Figure>' } },
        { output_type: 'execute_result', data: { 'text/html': ['<b>x</b>'], 'text/plain': ['   x'] } },
        { output_type: 'error', ename: 'E', evalue: 'no', traceback: ['\u001b[31mE\u001b[0m', 'no'] },
        { output_type: 'execute_result', data: { 'image/svg+xml': '<svg/>' } },
        { output_type: 'execute_result', data: { 'text/latex': '$x$' } },
      ] },
      { cell_type: 'raw', source: 'as it is' },
      { cell_type: 'code', source: '', outputs: [] },
    ],
  }))!;
  expect(book.language).toBe('python');
  expect(book.cells).toEqual([
    { is: 'words', text: '# One\ntwo' },
    { is: 'code', text: 'print(1)', turn: 3, gave: [
      { is: 'text', text: '1\n' },
      { is: 'picture', src: 'data:image/png;base64,iVBORw0K', name: '<Figure>' },
      { is: 'page', html: '<b>x</b>', text: '   x' },
      { is: 'trouble', text: '\u001b[31mE\u001b[0m\nno' },
      { is: 'picture', src: `data:image/svg+xml;charset=utf-8,${encodeURIComponent('<svg/>')}`, name: '' },
      { is: 'words', text: '$x$' },
    ] },
    { is: 'raw', text: 'as it is' },
  ]);
});

test('what is no notebook of this kind is said to be none', () => {
  for (const text of ['', '{', '[]', '{"cells":3}', '{"nbformat":3,"worksheets":[]}', 'null']) expect(notebookOf(text), text).toBeNull();
  expect(notebookOf('{"cells":[null,3,{"cell_type":"code","source":"x","outputs":[null,{"output_type":"execute_result"}]}]}')!.cells).toEqual([{ is: 'code', text: 'x', turn: null, gave: [] }]);
});
