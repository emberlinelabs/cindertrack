import assert from 'node:assert/strict';
import { test } from 'node:test';
import { directionOf, firstOf, languageOf, languageTags } from '../languages.ts';
import { readerOf, type Texts } from '../words.ts';

test('sixteen languages, each found by its own tag', () => {
  assert.deepEqual([...languageTags].sort(), ['cs', 'de', 'en', 'es', 'fr', 'he', 'id', 'it', 'ja', 'ko', 'pt-BR', 'ru', 'tr', 'vi', 'zh-CN', 'zh-TW']);
  for (const tag of languageTags) assert.equal(languageOf(tag), tag);
});

test('what a browser asks for finds the one that serves it', () => {
  const asked = {
    'vi-VN': 'vi', 'en-GB': 'en', EN: 'en', pt: 'pt-BR', 'pt-PT': 'pt-BR', zh: 'zh-CN', 'zh-SG': 'zh-CN', 'zh-Hans-HK': 'zh-CN',
    'zh-Hant': 'zh-TW', 'zh-HK': 'zh-TW', 'zh-MO': 'zh-TW', iw: 'he', 'he-IL': 'he', in: 'id', nl: null, '*': null, '': null, 'no such tag': null,
  };
  for (const [tag, ours] of Object.entries(asked)) assert.equal(languageOf(tag), ours, tag);
  assert.equal(firstOf(['nl-NL', 'de-AT', 'en']), 'de-AT', 'the first we have, with its region for the dates');
  assert.equal(firstOf(['nl']), 'en');
  assert.deepEqual(['iw', 'he-IL', 'vi', 'nl'].map(directionOf), ['rtl', 'rtl', 'ltr', 'ltr']);
});

const english: Texts = {
  found: { one: '{count} file found', other: '{count} files found' },
  asks: '{who} asks: {what}',
  run: 'Run this?\n\n{command}',
  names: 'Changed: {files}',
};

test('the plural is that of the language, and for a text it lacks that of English', () => {
  const russian = readerOf('ru', { found: { one: '{count} файл', few: '{count} файла', many: '{count} файлов', other: '{count} файла' } }, english);
  assert.deepEqual([1, 3, 5, 1.5].map((count) => russian('found', { count })), ['1 файл', '3 файла', '5 файлов', '1,5 файла']);
  const japanese = readerOf('ja', {}, english);
  assert.deepEqual([1, 2].map((count) => japanese('found', { count })), ['1 file found', '2 files found']);
  // 0 is one for Brazil, not for Portugal: the file is the one of Brazil.
  assert.equal(readerOf('pt-PT', { found: { one: 'um', other: 'mais' } }, english)('found', { count: 0 }), 'um');
});

test('numbers and lists are written as the language writes them; a value is never read as a hole', () => {
  const read = (tag: string) => readerOf(tag, english, english);
  assert.equal(read('de')('found', { count: 12558 }), '12.558 files found');
  assert.equal(read('vi')('names', { files: ['a', 'b', 'c'] }), 'Changed: a, b và c');
  assert.equal(read('en')('asks', { who: '{what} $&', what: 'x' }), '{what} $& asks: x');
  assert.equal(read('en')('asks', { who: 'x' }), 'x asks: {what}', 'a hole without a value stays to be seen');
  assert.equal(readerOf('de', null, english)('found', { count: 12558 }), '12,558 files found', 'without a file all is English');
});

test('a value of another direction is held apart, but a command alone on its line can be copied as it is', () => {
  const hebrew = readerOf('he', english, english);
  assert.equal(hebrew('asks', { who: 'Claude', what: '/tmp/a' }), '\u2068Claude\u2069 asks: \u2068/tmp/a\u2069');
  assert.equal(hebrew('run', { command: 'npm test' }), 'Run this?\n\nnpm test');
  assert.equal(readerOf('en', english, english)('asks', { who: 'שלום', what: 'x' }), '\u2068שלום\u2069 asks: x');
});
