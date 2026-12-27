import assert from 'node:assert/strict';
import { test } from 'node:test';

import { outlineOf } from '../outline.ts';

const page = [
  {
    role: 'generic', ref: 'e1', children: [
      { role: 'heading', name: 'List', level: 1, ref: 'e2' },
      { role: 'generic', ref: 'e3', children: ['Some\n  words', { role: 'strong', ref: 'e4', text: 'bold' }] },
      { role: 'textbox', name: 'Name', ref: 'e5', text: 'Alex' },
      { role: 'textbox', name: 'Password', ref: 'e6', text: 'hunter2' },
      { role: 'textbox', ref: 'e7', placeholder: 'Search' },
      { role: 'list', ref: 'e8', children: [{ role: 'listitem', ref: 'e9', children: [{ role: 'checkbox', name: 'Done', ref: 'e10', checked: true }] }] },
      { role: 'link', name: 'Far', ref: 'e11', url: `https://example.com/${'x'.repeat(300)}` },
      { role: 'generic', ref: 'e12', cursor: 'pointer', text: 'A card' },
      { role: 'iframe', ref: 'e13', children: [{ role: 'button', name: 'Pay', ref: 'f1e2', disabled: true }] },
    ],
  },
];

test('a page as lines: what can be pressed has its number, boxes are left out, a password stays hidden', () => {
  assert.equal(
    outlineOf(page, { hidden: ['hunter2', ''] }),
    [
      'heading "List"',
      'Some words',
      'strong : bold',
      '[e5] textbox "Name" : Alex',
      '[e6] textbox "Password" (hidden)',
      '[e7] textbox (Search)',
      'list',
      '  listitem',
      '    [e10] checkbox "Done" checked',
      `[e11] link "Far" -> https://example.com/${'x'.repeat(80)}…`,
      '[e12] : A card',
      'iframe',
      '  [f1e2] button "Pay" disabled',
    ].join('\n'),
  );
});

test('a long page is cut and says so; a word finds what was cut', () => {
  const long = Array.from({ length: 3000 }, (_, n) => ({ role: 'button', name: `Row ${n}`, ref: `e${n}` }));
  const cut = outlineOf(long);
  assert.ok(cut.length < 8200);
  assert.match(cut, /\((\d+) more lines: .*"find"\)$/);
  assert.equal(cut.split('\n').length - 1 + Number(cut.match(/\((\d+) more/)![1]), 3000);
  assert.equal(outlineOf(long, { find: 'row 2999' }), '[e2999] button "Row 2999"');
  assert.match(outlineOf(long, { find: 'nothing' }), /Nothing/);
  assert.match(outlineOf([]), /empty/);
});
