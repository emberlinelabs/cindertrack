import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';

import { asServed } from '../page.ts';

const scriptsOf = (html: string) => [...html.matchAll(/<script\b[^>]*>([^]*?)<\/script>/g)].map((found) => found[1]!);
const hashOf = (script: string) => `'sha256-${createHash('sha256').update(script).digest('base64')}'`;

test('only scripts that first take the way out away may run, and nothing else that looks like one', () => {
  const { html, policy } = asServed('<!doctype html>\r\n<script>a()\r\nb()</script><SCRIPT type="text/javascript">c()</SCRIPT ><script type=module>await d()</script><script type="application/json">{"e":1}</script><script type="speculationrules">{}</script>');
  const [bridge, one, two, ...rest] = scriptsOf(html.replace('</SCRIPT >', '</script>').replace('<SCRIPT', '<script'));
  const first = /^(?:delete this\.\w*RTCPeerConnection;){3}/;
  for (const script of [bridge!, one!, two!, rest[0]!]) {
    assert.match(script, first);
    assert.ok(policy.includes(hashOf(script)), script.slice(0, 200));
  }
  assert.ok(one!.endsWith('a()\nb()'), 'as the browser reads it');
  assert.match(rest[0]!, /DOMContentLoaded[^]*await d\(\)/);
  assert.deepEqual(rest.slice(1), ['{"e":1}', '{}']);
  assert.equal(policy.match(/'sha256-/g)!.length, 4);
  assert.doesNotMatch(policy, /script-src[^;]*unsafe-inline/);
});

test('the same script twice is known once, and a page without any has only ours', () => {
  // Still being written: no script of its own runs, neither one of its words.
  const half = asServed('<b onclick="x()">Go</b><script>x()</script>', true);
  assert.deepEqual([half.policy.match(/'sha256-/g)!.length, half.html.includes("getAttribute?.('on'")], [1, false]);
  assert.equal(asServed('<b>Go</b>').html.includes("getAttribute?.('on'"), true);
  assert.equal(asServed('<script>x()</script><script>x()</script>').policy.match(/'sha256-/g)!.length, 2);
  assert.equal(asServed('<p>x</p>').policy.match(/'sha256-/g)!.length, 1);
});
