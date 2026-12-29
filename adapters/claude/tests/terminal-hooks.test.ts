import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';

import { openHooks } from '../terminal-hooks.ts';

/** Asks as Claude's program does, by what its settings say of this event. */
async function door(t: TestContext, hear: Parameters<typeof openHooks>[0]) {
  t.mock.method(console, 'error', () => {});
  const hooks = await openHooks(hear);
  t.after(() => hooks.close());
  return async (event: string, body = JSON.stringify({ hook_event_name: event, session_id: 's' })) => {
    const { url, headers } = hooks.settings([event])[event]![0]!.hooks[0]!;
    const answer = await fetch(url, { method: 'POST', headers, body });
    return (await answer.json()) as { hookSpecificOutput?: { permissionDecision: string } };
  };
}

test('a call about which nobody could be asked is refused, and does not go through', async (t) => {
  const ask = await door(t, () => { throw new Error('It fell over'); });
  assert.equal((await ask('PreToolUse')).hookSpecificOutput?.permissionDecision, 'deny');
  assert.equal((await ask('PreToolUse', '{ half')).hookSpecificOutput?.permissionDecision, 'deny');
  assert.equal((await ask('PreToolUse', '')).hookSpecificOutput?.permissionDecision, 'deny', 'too large, or nothing at all');
  assert.deepEqual(await ask('Stop'), {}, 'what only tells holds nothing up');
});

test('what was heard is answered as it is', async (t) => {
  const ask = await door(t, () => ({}));
  assert.deepEqual(await ask('PreToolUse'), {});
});
