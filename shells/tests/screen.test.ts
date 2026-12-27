import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Follower, Past } from '../screen.ts';

const bytes = (text: string) => Buffer.from(text);
function follow(text: string): Follower {
  const follower = new Follower();
  // One byte at a time: chunks end anywhere.
  for (const byte of bytes(text)) follower.feed(Buffer.of(byte));
  return follower;
}

test('modes are kept as what sets them again, and only those that differ from a fresh screen', () => {
  const cases: [string, string][] = [
    ['\x1b[?1049h\x1b[?25l', '\x1b[?1049h\x1b[?25l'],
    ['\x1b[?1049h\x1b[?25l\x1b[?25h\x1b[?1049l', ''],
    ['\x1b[?2004h\x1b[?1h\x1b=', '\x1b[?2004h\x1b[?1h\x1b='],
    ['\x1b[?1000;1006h', '\x1b[?1000h\x1b[?1006h'],
    ['\x1b[?1000h\x1b[?1002h', '\x1b[?1002h'],
    ['\x1b[?1000h\x1b[?1003l', ''],
    ['\x1b[4 q', '\x1b[4 q'],
    ['\x1b[?1049h\x1b[?2004h\x1bc', ''],
    ['\x1b[?25l\x1b[?1049h\x1b[!p', '\x1b[?1049h'],
    ['\x1b[31mred\x1b[?9999h', ''],
    // Inside a title nothing is a command.
    ['\x1b]0;[?25l\x07', ''],
  ];
  for (const [text, modes] of cases) assert.equal(follow(text).modes, modes, JSON.stringify(text));
});

test('the title is the last one given, whichever way it ends', () => {
  assert.equal(follow('\x1b]0;Déjà 🎄\x07').title, 'Déjà 🎄');
  assert.equal(follow('\x1b]2;one\x1b\\\x1b]1;icon\x07').title, 'one');
  assert.equal(follow('\x1b]0;a\u202eb\nc\x07').title, 'a b c');
  assert.equal(follow(`\x1b]0;${'x'.repeat(1_000_000)}\x07`).title.length, 200);
});

test('it rests only where neither a letter nor a sequence is open', () => {
  for (const open of ['\xc3', '\x1b', '\x1b[', '\x1b[31', '\x1b(', '\x1b]0;x', '\x1b]0;x\x1b', '\x1bP1$r'])
    assert.equal(new Follower().feed(Buffer.from(open, 'latin1')).rests, false, JSON.stringify(open));
  assert.equal(new Follower().feed(bytes('🎄').subarray(0, 3)).rests, false);
  for (const whole of ['€', '🎄', '\x1b[31m', '\x1b(B', '\x1b]0;x\x1b\\', '\x1b[3\x18', '\x1b7'])
    assert.equal(follow(whole).rests, true, JSON.stringify(whole));
});

test('what falls out of the past is cut at a line, and never in a letter or a sequence', () => {
  const pieces = ['Crème brûlée ', '🎄👩‍👩‍👧', '\x1b[38;5;196m', 'né', '\x1b[0m', '\x1b]0;déjà\x07'];
  for (const end of ['', '\n']) {
    const past = new Past(1000);
    let text = '';
    for (let n = 0; n < 5000; n++) {
      const piece = pieces[n % pieces.length]! + (n % 7 === 0 ? end : '');
      text += piece;
      const raw = bytes(piece);
      const middle = n % (raw.length + 1);
      past.add(raw.subarray(0, middle));
      past.add(raw.subarray(middle));
    }
    const kept = past.since(past.start);
    assert.ok(kept.length <= 1000 && kept.length > 800, String(kept.length));
    assert.equal(past.end, bytes(text).length);
    assert.ok(bytes(text).subarray(-kept.length).equals(kept));
    assert.ok(!kept.toString().includes('\ufffd'));
    const before = text.slice(0, -kept.toString().length);
    if (end) assert.equal(before.at(-1), '\n');
    assert.equal(follow(before).rests, true);
  }
});

test('modes set in what fell out are still known, and those of the end apart from them', () => {
  const past = new Past(1000);
  past.add(bytes('\x1b[?1049h\x1b[?1006h'));
  for (let n = 0; n < 300; n++) past.add(bytes(`line ${n}\r\n`));
  past.add(bytes('\x1b[?1049l'));
  assert.equal(past.modesAtStart, '\x1b[?1049h\x1b[?1006h');
  assert.equal(past.follower.modes, '\x1b[?1006h');
  assert.equal(past.follower.secondScreen, false);
});
