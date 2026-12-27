import assert from 'node:assert/strict';
import { test } from 'node:test';

import { openChat, openWorld, type Chat } from './world.ts';

const world = await openWorld();
/** How often the preface stands in the last request that has this word in it. */
const told = (word: string) => JSON.stringify(world.standIn.asked.findLast(({ body }) => JSON.stringify(body.messages).includes(word))!.body.messages).split('PREFACE').length - 1;

const forgets: [string, (one: Chat) => Promise<unknown>][] = [
  ['a /clear', (one) => one.say('/clear')],
  ['a fold', (one) => one.agent.fold!()],
];
for (const [what, forget] of forgets) {
  test(`after ${what} Claude has forgotten the preface, so the next message brings it again, once`, async () => {
    const one = await openChat(world.start({ preface: 'PREFACE: be brief' }));
    try {
      await one.say('say: first words');
      await one.turns(1);
      await forget(one);
      await one.turns(2);
      await one.say('say: second words');
      await one.turns(3);
      assert.equal(told('second words'), 1);
      await one.say('say: third words');
      await one.turns(4);
      assert.equal(told('third words'), 1);
    } finally {
      await one.agent.close();
    }
  });
}
