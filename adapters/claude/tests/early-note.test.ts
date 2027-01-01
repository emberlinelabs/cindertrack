import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

import type { StartInput } from '../../../protocol/commands.ts';
import { joined, opening } from '../early-note.ts';
import { claude } from '../index.ts';
import type { Asked } from './stand-in.ts';
import { openChat, openWorld, type Chat } from './world.ts';

const world = await openWorld();
const { standIn } = world;

const isNote = ({ body }: Asked) => JSON.stringify(body.messages).includes('Write the handover note');
/** What Claude's own compaction asks for, to which its summary is the answer. */
const isSummary = ({ body }: Asked) => JSON.stringify((body.messages as unknown[]).at(-1)).includes('CRITICAL: Respond with TEXT ONLY');
const note = 'What the person wants stands here. '.repeat(20).trim();
const script = (steps: number) => `${Array.from({ length: steps }, (_, at) => `run: echo step-${at}`).join('\n')}\nsay: ready`;

interface Course {
  chat: Chat;
  start: StartInput;
  /** All that was asked in this chat, oldest first. */
  asked: Asked[];
  /** Those of the work itself. */
  steps: Asked[];
}
/**
 * A chat whose context Claude takes for full at 67,000 tokens, so a note is due at 50,250. `fills`: how much each request of the work is said to
 * have held; after that little.
 */
async function course(change: Partial<StartInput>, { fills, says = `<note>${note}</note>`, holds = 60_000, onNote, onStep }: {
  fills: number[]; says?: string; holds?: number; onNote?(): Promise<void> | void; onStep?(at: number, chat: Chat): Promise<void> | void;
}, work: (course: Course) => Promise<void>) {
  const start = world.start({ options: { model: null, effort: null, permission: 'free', fast: false }, notesAhead: true, ...change, environment: { ...world.environment, CLAUDE_CODE_AUTO_COMPACT_WINDOW: '100000', ...change.environment } });
  const first = standIn.asked.length;
  let at = 0;
  let chat: Chat | undefined;
  const plain = { ...standIn.usage };
  standIn.words = (asked) => (isNote(asked) ? says : isSummary(asked) ? '<summary>As Claude does it.</summary>' : undefined);
  standIn.before = async (asked) => {
    const mine = isNote(asked) || isSummary(asked);
    if (isNote(asked)) await onNote?.();
    if (!mine) await onStep?.(at, chat!);
    standIn.usage = { ...plain, input_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: isNote(asked) ? holds : mine ? 60_000 : (fills[at++] ?? 20_000) };
  };
  try {
    chat = await openChat(start);
    const own = () => standIn.asked.slice(first);
    await work({ chat, start, get asked() { return own(); }, get steps() { return own().filter((one) => !isNote(one) && !isSummary(one)); } });
  } finally {
    await chat?.agent.close();
    Object.assign(standIn, { usage: plain, before: null, words: null });
    for (const name of Object.keys(standIn.headers)) delete standIn.headers[name];
  }
}
const full = [1_000, 52_000, 54_000, 56_000, 90_000];
const sent = (asked: Asked) => JSON.stringify(asked.body.messages);

test('the note takes the place of the summary, all that was said since stays, and hooks of the person run', async () => {
  const config = path.join(world.home, 'with-hooks');
  fs.mkdirSync(config);
  const touch = (name: string) => [{ hooks: [{ type: 'command', command: `touch ${name}` }] }];
  fs.writeFileSync(path.join(config, 'settings.json'), JSON.stringify({ hooks: { PreCompact: touch('before'), PostCompact: touch('after') } }));
  const environment = { ...world.environment, CLAUDE_CONFIG_DIR: config };
  await course({ environment }, { fills: full }, async (its) => {
    await its.chat.say(script(6));
    assert.equal((await its.chat.turns(1)).how, 'done');
    assert.equal(its.asked.filter(isNote).length, 1);
    assert.equal(its.asked.filter(isSummary).length, 0);
    const held = sent(its.asked.find(isNote)!);
    const after = sent(its.steps[5]!);
    assert.ok(after.includes(opening) && after.includes(note));
    for (const at of [0, 1, 2, 3, 4]) assert.ok(held.includes(`"step-${at}"`) || after.includes(`"step-${at}"`), `step ${at} is lost`);
    assert.ok(!after.includes('"step-0"'));
    assert.deepEqual(['before', 'after'].filter((name) => fs.existsSync(path.join(its.start.folder, name))), ['before', 'after']);
    const folded = its.chat.all('folded');
    assert.equal(folded[0]!.reason, 'full');
    assert.ok(folded.at(-1)!.summary!.includes(note));
    // What the note read is counted with the turn.
    assert.equal(its.chat.all('used').reduce((sum, { cacheRead }) => sum + cacheRead, 0), full.reduce((sum, one) => sum + one, 0) + 20_000 + 60_000);

    // Claude saved it without its own sign: the chat read from its file is still the same, and can be taken back to the fold.
    const session = its.chat.all('identity')[0]!.agentSession;
    const outside = (await claude.outsideChat!(session, environment))!;
    const told = [];
    for await (const { event } of claude.readOutside!(outside)) told.push(event);
    assert.equal(told.filter((event) => event.type === 'words' && event.who === 'person').length, 1);
    assert.equal(new Set(told.flatMap((event) => (event.type === 'act' ? [event.itemId] : []))).size, 5);
    assert.ok(told.some((event) => event.type === 'folded' && event.summary?.includes(note)));
    await its.chat.agent.close();
    const back = await openChat({ ...its.start, resume: { agentSession: session, asNew: true, upTo: folded[0]!.itemId } });
    await back.say('say: gone back');
    await back.turns(1);
    await back.agent.close();
    const again = sent(its.asked.at(-1)!);
    assert.ok(again.includes(note) && again.includes('"step-4"') && !again.includes('"step-5"'));
  });
});

test('switched on it changes nothing of what Claude is sent; off, or in a chat without hands, no note is written', async () => {
  const first: unknown[] = [];
  for (const change of [{}, { notesAhead: undefined }, { handsOff: true as const }]) {
    await course(change, { fills: full }, async (its) => {
      await its.chat.say(script(6));
      await its.chat.turns(1);
      const isOn = first.length === 0;
      assert.deepEqual([its.asked.filter(isNote).length, its.asked.filter(isSummary).length], isOn ? [1, 0] : [0, 1]);
      const { system, tools } = its.asked[0]!.body as { system: Array<{ text: string }>; tools: unknown };
      // What differs from chat to chat anyway: the first block, and the folder.
      first.push(JSON.stringify([system.slice(1), tools]).replaceAll(its.start.folder, '').replaceAll(its.start.chatId, ''));
    });
  }
  assert.equal(first[0], first[1]);
});

test('a chat can be taken back to a compaction Claude made by itself', async () => {
  await course({ notesAhead: undefined }, { fills: full }, async (its) => {
    await its.chat.say(script(6));
    await its.chat.turns(1);
    const upTo = its.chat.all('folded')[0]!.itemId;
    const agentSession = its.chat.all('identity')[0]!.agentSession;
    await its.chat.agent.close();
    const back = await openChat({ ...its.start, resume: { agentSession, asNew: true, upTo } });
    await back.say('say: gone back');
    await back.turns(1);
    await back.agent.close();
    assert.ok(sent(its.asked.at(-1)!).includes('As Claude does it.'));
  });
});

test('each filling of the context has one note', async () => {
  // The script went with the rest, so the note brings one.
  const says = `<note>${note}\n${script(12)}</note>`;
  await course({}, { says, fills: [...full, 20_000, ...full.slice(1)] }, async (its) => {
    await its.chat.say(script(12));
    await its.chat.turns(1);
    assert.deepEqual([its.asked.filter(isNote).length, its.asked.filter(isSummary).length], [2, 0]);
    assert.equal(its.chat.all('folded').filter(({ summary }) => summary).length, 2);
  });
});

const falls: Record<string, Parameters<typeof course>[1] & { notes?: number }> = {
  'too short': { fills: full, says: '<note>Nothing.</note>' },
  'cut off': { fills: full, says: `<note>${note}` },
  'of less than it stands for': { fills: full, holds: 51_000 },
  // The program itself asks a second time without streaming.
  'that failed': { fills: full, notes: 2, onNote: () => standIn.fail(404) },
  'of another model': { fills: full, onStep: (at, chat) => { if (at === 4) void chat.agent.change!({ model: 'claude-opus-5-6' }); } },
};
for (const [name, { notes = 1, ...how }] of Object.entries(falls)) {
  test(`with a note ${name}, Claude compacts as ever, and no second one is tried`, async () => {
    await course({}, how, async (its) => {
      await its.chat.say(script(6));
      assert.equal((await its.chat.turns(1)).how, 'done');
      assert.deepEqual([its.asked.filter(isNote).length, its.asked.filter(isSummary).length], [notes, 1]);
      assert.ok(!its.steps.some((one) => sent(one).includes(opening)));
    });
  });
}

test('with a plan that is nearly used up no note is begun', async () => {
  const resets = `${Math.round(Date.now() / 1000) + 3_600}`;
  const five = 'anthropic-ratelimit-unified-5h';
  for (const [used, notes] of [['0.5', 1], ['0.95', 0]] as const) {
    await course({}, { fills: full }, async (its) => {
      Object.assign(standIn.headers, { 'anthropic-ratelimit-unified-status': 'allowed', 'anthropic-ratelimit-unified-reset': resets, [`${five}-utilization`]: used, [`${five}-reset`]: resets, [`${five}-status`]: 'allowed' });
      await its.chat.say(script(6));
      await its.chat.turns(1);
      assert.deepEqual([its.asked.filter(isNote).length, its.asked.filter(isSummary).length], [notes, 1 - notes]);
    });
  }
});

test('a note that never comes does not hold the compaction', { timeout: 40_000 }, async () => {
  let isOver = () => {};
  const never = new Promise<void>((resolve) => { isOver = resolve; });
  await course({}, { fills: full, onNote: () => never }, async (its) => {
    await its.chat.say(script(6));
    await its.chat.turns(1);
    assert.equal(its.asked.filter(isSummary).length, 1);
    isOver();
  }).finally(isOver);
});

test('a hook of the person that forbids compacting is obeyed', async () => {
  const config = path.join(world.home, 'forbids');
  fs.mkdirSync(config);
  fs.writeFileSync(path.join(config, 'settings.json'), JSON.stringify({ hooks: { PreCompact: [{ hooks: [{ type: 'command', command: 'echo no >&2; exit 2' }] }] } }));
  await course({ environment: { ...world.environment, CLAUDE_CONFIG_DIR: config } }, { fills: full }, async (its) => {
    await its.chat.say(script(6));
    await its.chat.turns(1);
    assert.equal(its.chat.all('folded').length, 0);
    assert.deepEqual([its.asked.filter(isNote).length, its.asked.filter(isSummary).length], [1, 0]);
  });
});

test('asked for with words of its own, compacting obeys them; without any it takes the note', async () => {
  for (const [keep, summaries] of [['keep the names', 1], ['', 0]] as const) {
    await course({}, { fills: [52_000, 54_000, 55_000] }, async (its) => {
      await its.chat.say(script(2));
      await its.chat.turns(1);
      await its.chat.until('the note', () => its.asked.some(isNote));
      await its.chat.agent.fold!(keep);
      await its.chat.turns(2);
      assert.equal(its.asked.filter(isSummary).length, summaries);
      await its.chat.say('say: later');
      await its.chat.turns(3);
      assert.equal(sent(its.steps.at(-1)!).includes(opening), summaries === 0);
    });
  }
});

test('a note is joined only to the conversation it was written of, and no result is torn from its call', () => {
  const said = (role: 'user' | 'assistant', text: string, calls: string[] = [], results: string[] = []) =>
    ({ role, text, toolUses: calls.map((tool_use_id) => ({ tool_use_id })), ...(results.length > 0 && { toolResults: results.map((tool_use_id) => ({ tool_use_id })) }) });
  const talk = [said('user', 'Do it'), said('assistant', '', ['a']), said('user', '', [], ['a']), said('assistant', 'Done')];
  const marksTo = (count: number) => talk.slice(0, count).map(({ role, text, toolUses, toolResults = [] }) => JSON.stringify([role, text, [...toolUses, ...toolResults].map((one) => one.tool_use_id)]));
  const at = (count: number, messages = talk, text: string | null = 'N', most = 1_000) => joined({ marks: marksTo(count), text }, messages, most);
  assert.deepEqual(at(3)!.slice(1), talk.slice(3));
  assert.equal(at(3)![0]!.text, `${opening}\n\nN`);
  assert.equal(at(4)!.length, 1);
  assert.equal(at(2), null, 'the call is in the note, its result is not');
  assert.equal(at(3, talk.slice(0, 2)), null, 'taken back');
  assert.equal(at(3, [said('user', 'Something else'), ...talk.slice(1)]), null);
  assert.equal(at(3, talk, null), null);
  assert.equal(at(1, [talk[0]!, said('assistant', 'x'.repeat(5_000))]), null, 'too much came since');
});
