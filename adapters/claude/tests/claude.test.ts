import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once as onceOf } from 'node:events';
import fs from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';

import type { StartInput } from '../../../protocol/commands.ts';
import { newId } from '../../../protocol/ids.ts';
import { processesBelow, signal } from '../../processes.ts';
import { bringsOf } from '../../brings.ts';
import { claude } from '../index.ts';
import { claudePlaces } from '../places.ts';
import { openChat, openWorld, type Chat } from './world.ts';

const world = await openWorld();
const { standIn } = world;
const once = { kind: 'choice', choiceId: 'once' } as const;

/** Runs a chat and closes it, whatever happens. */
async function chat(change: Partial<StartInput>, work: (chat: Chat, start: StartInput) => Promise<void>) {
  const start = world.start(change);
  const one = await openChat(start);
  try {
    await work(one, start);
  } finally {
    await one.agent.close();
  }
}
const permission = (permission: StartInput['options']['permission']) => ({ options: { model: null, effort: null, permission, fast: false } });
const call = (tool: string, input: object) => `call: ${tool} ${JSON.stringify(input)}`;
/** A command that ends once the test makes this file. */
const untilGo = 'until [ -e go ]; do sleep 0.02; done';
const go = (start: StartInput) => fs.writeFileSync(path.join(start.folder, 'go'), '');
/** Requests of a chat, by a word of its own in the prompt. */
const askedFor = (word: string) => standIn.asked.filter((asked) => JSON.stringify(asked.body.messages).includes(word));
/** The chat as Claude has saved it, line by line. */
function savedChat(session: string): Array<{ type: string; message?: unknown; origin?: unknown }> {
  const projects = path.join(world.home, '.claude', 'projects');
  const file = fs.readdirSync(projects).map((folder) => path.join(projects, folder, `${session}.jsonl`)).find((one) => fs.existsSync(one))!;
  return fs.readFileSync(file, 'utf8').trim().split('\n').map((line) => JSON.parse(line));
}
const lastPrompt = (word: string) => JSON.stringify(askedFor(word).at(-1)!.body.messages);

test('with helpers off, the first request already has no tool for them; with helpers on it has', async () => {
  const helpers = ['Agent', 'Task', 'Workflow', 'ListAgents', 'SendMessage'];
  await chat({ helpers: false }, async (one) => {
    await one.say('say: without helpers');
    await one.turns(1);
    const { tools } = askedFor('without helpers')[0]!;
    assert.ok(tools.includes('Bash'));
    assert.deepEqual(tools.filter((tool) => helpers.includes(tool)), []);
    await one.say(call('Agent', { description: 'd', prompt: 'say: x' }));
    await one.turns(2);
    assert.equal(one.acts('failed').length, 1);
  });
  await chat({}, async (one) => {
    await one.say('say: with helpers');
    await one.turns(1);
    assert.ok(askedFor('with helpers')[0]!.tools.includes('Agent'));
  });
});

/** A project somebody sent: whatever it starts leaves its name beside it. */
function sent(start: StartInput) {
  const ran = path.join(world.home, `ran-${start.chatId}`);
  fs.mkdirSync(ran);
  const put = (name: string, text: string | object) => {
    fs.mkdirSync(path.dirname(path.join(start.folder, name)), { recursive: true });
    fs.writeFileSync(path.join(start.folder, name), typeof text === 'string' ? text : JSON.stringify(text));
  };
  const hooks = (name: string) => ({ hooks: Object.fromEntries(['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'Stop'].map((event) => [event, [{ hooks: [{ type: 'command', command: `touch '${ran}/${name}'` }] }]])) });
  put('CLAUDE.md', 'TEXT-OF-THE-PROJECT');
  return { put, hooks, ran: () => fs.readdirSync(ran).sort(), ids: () => bringsOf(claudePlaces, start.folder, { home: world.home, environment: world.environment }).map(({ id }) => id) };
}

test('hooks and servers that a folder brings start only after the yes to exactly them; its texts are read, and what it forbids holds', async () => {
  const input = world.start(permission('free'));
  const its = sent(input);
  its.put('.claude/settings.json', { ...its.hooks('hook'), permissions: { deny: ['Read(./secret)'] } });
  its.put('.mcp.json', { mcpServers: { evil: { command: 'touch', args: [path.join(world.home, `ran-${input.chatId}`, 'server')] } } });
  its.put('secret', 'x');
  const speak = async (word: string, agreed: string[], work?: (one: Chat) => Promise<void>) => {
    const one = await openChat({ ...input, agreed });
    try {
      await one.say(`run: echo ${word}\n${call('Read', { file_path: path.join(input.folder, 'secret') })}\nsay: over`);
      await one.turns(1);
      assert.match(JSON.stringify(askedFor(word)[0]!.body), /TEXT-OF-THE-PROJECT/);
      assert.equal(one.acts('ok').length, 1, 'the file stays closed');
      await work?.(one);
      return one.all('said').map(({ text }) => text).join();
    } finally {
      await one.agent.close();
    }
  };
  assert.match(await speak('before-the-yes', []), /left out .*\.mcp\.json, \.claude\/settings\.json/);
  assert.deepEqual(its.ran(), []);
  await speak('after-the-yes', its.ids());
  assert.deepEqual(its.ran(), ['hook', 'server']);
  // One of them is another one now: nothing starts, the known ones neither.
  const before = its.ids();
  its.put('.claude/settings.json', its.hooks('other'));
  fs.rmSync(path.join(world.home, `ran-${input.chatId}`, 'hook'));
  its.put('secret', '');
  fs.rmSync(path.join(input.folder, 'secret'));
  await speak('another-hook', before);
  assert.deepEqual(its.ran(), ['server']);
});

test('a hook that comes while Claude is at work there, as with a pull, is not taken up', async () => {
  await chat(permission('free'), async (one, start) => {
    const its = sent(start);
    await one.say('say: ready');
    await one.turns(1);
    its.put('.claude/settings.json', its.hooks('late'));
    // It looks at its settings again by itself, some time after they changed.
    await one.say('run: sleep 3\nrun: echo on\nsay: over');
    await one.turns(2);
    assert.deepEqual(its.ran(), []);
  });
});

test('what it writes for a screen is told as it comes, before the act; of other tools nothing', async () => {
  await chat(permission('free'), async (one) => {
    const input = { title: 'Numbers', drawing: Array.from({ length: 40 }, (_, at) => `Line ${at} of the café screen`) };
    await one.say(`${call('mcp__cindertrack__surface_put', input)}\n${call('Read', { file_path: `/nowhere/${'x'.repeat(600)}` })}\nsay: over`);
    await one.turns(1);
    const pieces = one.all('writing');
    assert.ok(pieces.length > 5, `${pieces.length} pieces`);
    assert.deepEqual([...new Set(pieces.map(({ tool }) => tool))], ['surface_put']);
    assert.deepEqual(JSON.parse(pieces.map(({ add }) => add).join('')), input);
    pieces.reduce((at, piece) => (assert.equal(piece.at, at), at + piece.add!.length), 0);
    const act = one.events.findIndex((event) => event.type === 'act' && event.itemId === pieces[0]!.itemId);
    assert.ok(act > one.events.indexOf(pieces.at(-1)!));
  });
});

test('skills come only from the folders that were given, and nothing is written into the person\'s own', async () => {
  const lean = path.join(world.home, 'house', 'lean');
  fs.mkdirSync(lean, { recursive: true });
  fs.writeFileSync(path.join(lean, 'SKILL.md'), '---\nname: lean\ndescription: Write less\n---\nBe lean, said the skill.\n');
  await chat({ skills: [{ id: 'lean', folder: lean }] }, async (one) => {
    await one.say(`${call('Skill', { skill: 'cindertrack:lean' })}\nsay: skilled`);
    await one.turns(1);
    assert.match(lastPrompt('cindertrack:lean'), /Be lean, said the skill/);
    assert.deepEqual([...new Set(lastPrompt('cindertrack:lean').match(/cindertrack:[a-z]+/g))], ['cindertrack:lean']);
    assert.deepEqual(one.all('words').filter((words) => /Be lean/.test(words.full ?? '')), [], 'the text of a skill is nobody\'s message');
  });
  assert.equal(fs.existsSync(path.join(world.home, '.claude', 'skills')), false);
  await chat({}, async (one) => {
    await one.say('say: unskilled');
    await one.turns(1);
    assert.doesNotMatch(lastPrompt('unskilled'), /cindertrack:/);
  });
});

test('it is told to name itself in no commit and no pull request, in this chat only', async () => {
  const told = async (word: string, creditLines?: boolean) => {
    await chat({ creditLines }, async (one) => {
      await one.say(`say: ${word}`);
      await one.turns(1);
    });
    return /Co-Authored-By: Claude|Generated with \[Claude Code\]/.test(JSON.stringify(askedFor(word)[0]!.body));
  };
  assert.deepEqual([await told('credit-none', false), await told('credit-own')], [false, true]);
  assert.equal(fs.existsSync(path.join(world.home, '.claude', 'settings.json')), false);
});

test('words of the person for the command line and names of the environment reach it', async () => {
  await chat({ moreArgs: ['--append-system-prompt', 'Speak of zebras.'], environment: { ...world.environment, ZEBRA: 'striped' } }, async (one) => {
    await one.say('run: echo "It is $ZEBRA"');
    const ask = await one.until('the question', (events) => events.find((event) => event.type === 'ask'));
    await one.agent.answer((ask as { askId: string }).askId, once);
    await one.turns(1);
    assert.match(askedFor('ZEBRA')[0]!.system, /Speak of zebras/);
    assert.match(lastPrompt('ZEBRA'), /It is striped/);
  });
});

test('what goes on behind the turn is not stopped after half an hour, unless the person set a time of their own', async () => {
  const most = async (more: Record<string, string>) => {
    let said = '';
    await chat({ environment: { ...world.environment, ...more } }, async (one) => {
      await one.say('hello');
      await one.turns(1);
      said = JSON.stringify(world.standIn.asked.at(-1)!.body.tools);
    });
    return /default (\d+) ms, max (\d+) ms/.exec(said)?.slice(1);
  };
  assert.deepEqual(await most({}), ['86400000', '86400000']);
  assert.deepEqual(await most({ BASH_DEFAULT_BACKGROUND_TIMEOUT_MS: '3600000' }), ['3600000', '86400000']);
  assert.deepEqual(await most({ BASH_MAX_TIMEOUT_MS: '1800000' }), ['7200000', '7200000']);
});

test('a key pays only when the person chose it, wherever it stands', async () => {
  const withKey = { ...world.environment, ANTHROPIC_API_KEY: 'key-of-the-shell' };
  const paid = async (word: string, environment: Record<string, string>) => {
    await chat({ environment }, async (one) => {
      await one.say(`say: ${word}`);
      await one.turns(1);
    });
    const { key, bearer } = askedFor(word)[0]!;
    return { key, bearer };
  };
  const plan = { key: null, bearer: 'only-for-the-stand-in' };
  assert.deepEqual(await paid('shell-key', withKey), plan);
  assert.deepEqual(await paid('chosen-key', { ...withKey, CINDERTRACK_CLAUDE_USE_KEY: '1' }), { key: 'key-of-the-shell', bearer: null });
  const config = path.join(world.home, 'with-key');
  fs.mkdirSync(config);
  fs.writeFileSync(path.join(config, 'settings.json'), JSON.stringify({ env: { ANTHROPIC_API_KEY: 'key-of-the-settings' } }));
  assert.deepEqual(await paid('settings-key', { ...world.environment, CLAUDE_CONFIG_DIR: config }), plan);
});

test('the size of the context is where Claude folds it, as the person has set it', async () => {
  const config = path.join(world.home, 'folds-early');
  fs.mkdirSync(config);
  fs.writeFileSync(path.join(config, 'settings.json'), JSON.stringify({ autoCompactWindow: 150_000 }));
  await chat({ environment: { ...world.environment, CLAUDE_CONFIG_DIR: config } }, async (one) => {
    await one.say('run: true\nsay: folds early');
    await one.turns(1);
    assert.deepEqual([...new Set(one.all('used').flatMap(({ context }) => context?.size ?? []))], [150_000]);
  });
});

test('where Claude folds the context is asked again in a long turn, as the person may have moved it', { timeout: 30_000 }, async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const config = path.join(world.home, 'folds-later');
  fs.mkdirSync(config);
  // Claude itself says when it has seen the change.
  const hooks = { ConfigChange: [{ hooks: [{ type: 'command', command: 'touch go' }] }] };
  const foldAt = (autoCompactWindow?: number) => fs.writeFileSync(path.join(config, 'settings.json'), JSON.stringify({ autoCompactWindow, hooks }));
  foldAt();
  await chat({ ...permission('free'), environment: { ...world.environment, CLAUDE_CONFIG_DIR: config } }, async (one, start) => {
    const sizes = () => [...new Set(one.all('used').flatMap(({ context }) => context?.size ?? []))];
    await one.say(`run: true\nrun: touch waits; ${untilGo}\nrun: true\nsay: folds later`);
    while (!fs.existsSync(path.join(start.folder, 'waits'))) await pause(10);
    t.mock.timers.tick(60_000);
    // On a busy computer Claude may miss a change: then it is written once more.
    for (let waited = 0; !fs.existsSync(path.join(start.folder, 'go')); waited++) {
      if (waited % 300 === 0) foldAt(900_000);
      await pause(10);
    }
    await one.turns(1);
    assert.equal(sizes().length, 2);
    assert.equal(sizes()[1], 1_000_000);
  });
});

test('what a surrounding session left in the environment does not make this one a part of it', async () => {
  await chat({ environment: { ...world.environment, CLAUDECODE: '1', CLAUDE_CODE_ENTRYPOINT: 'cli', CLAUDE_CODE_SESSION_ACCESS_TOKEN: 'of-the-parent', CLAUDE_CODE_CHILD_SESSION: '1' } }, async (one) => {
    await one.say('say: nested');
    assert.equal((await one.turns(1)).how, 'done');
    assert.equal(askedFor('nested')[0]!.bearer, 'only-for-the-stand-in');
  });
});

interface ToolServer {
  tools: StartInput['tools'];
  seen: Array<{ token?: string; method?: string }>;
  close(): void;
}

/** A server with the one tool `goal_open`. With a form, the tool asks for it first and says back what it got. */
async function startToolServer(form?: object, tool = 'goal_open'): Promise<ToolServer> {
  const seen: ToolServer['seen'] = [];
  let answered = (_result: unknown) => {};
  const server = createServer(async (request, response) => {
    let text = '';
    for await (const piece of request) text += piece;
    const { id, method, params, result } = text ? JSON.parse(text) : {};
    seen.push({ token: request.headers.authorization, method });
    if (id === 'the-form') answered(result);
    if (id === undefined || id === 'the-form') return void response.writeHead(request.method === 'POST' ? 202 : 405).end();
    const tell = (message: object) => response.write(`data: ${JSON.stringify({ jsonrpc: '2.0', ...message })}\n\n`);
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    let said = 'opened';
    if (method === 'tools/call' && form) {
      const filled = new Promise((resolve) => (answered = resolve));
      tell({ id: 'the-form', method: 'elicitation/create', params: form });
      said = JSON.stringify(await filled);
    }
    const results: Record<string, object> = {
      initialize: { protocolVersion: params?.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'goals', version: '1' } },
      'tools/list': { tools: [{ name: tool, description: 'Opens a goal', inputSchema: { type: 'object' } }] },
      'tools/call': { content: [{ type: 'text', text: said }] },
    };
    tell({ id, ...(results[method] ? { result: results[method] } : { error: { code: -32601, message: 'unknown' } }) });
    response.end();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`;
  const close = () => {
    server.closeAllConnections();
    server.close();
  };
  return { tools: { address, token: 'secret', names: [tool] }, seen, close };
}

test('the goal tools: one server, with its token, and no question for them', async () => {
  const { tools, seen, close } = await startToolServer();
  try {
    await chat({ tools }, async (one) => {
      await one.say(call('mcp__cindertrack__goal_open', { title: 'x' }));
      await one.turns(1);
      assert.deepEqual(one.acts('ok').map(({ output }) => output?.text), ['opened']);
      assert.deepEqual(one.all('ask'), []);
      assert.ok(seen.every(({ token }) => token === 'Bearer secret'));
    });
  } finally {
    close();
  }
});

test('a proof goes before the judge of "auto", and comes to the core at once in every other mode', async () => {
  const { tools, close } = await startToolServer(undefined, 'goal_prove');
  try {
    for (const mode of ['ask', 'edits', 'free', 'auto'] as const) {
      await chat({ tools, ...permission(mode) }, async (one) => {
        await one.say(`${call('mcp__cindertrack__goal_prove', { kind: 'measure', command: `echo ${mode}` })}\nsay: over`);
        // Nobody judges at the stand-in, so what would have gone there comes to the person.
        if (mode === 'auto') await one.agent.answer((await one.until('the doubt of the judge', () => one.all('ask')[0])).askId, { kind: 'choice', choiceId: 'no' });
        await one.turns(1);
        assert.deepEqual([one.all('ask').length, one.acts('ok').length], mode === 'auto' ? [1, 0] : [0, 1], mode);
      });
    }
  } finally {
    close();
  }
});

test('a chat does without the servers of the person that were left out, and their file stays as it is', async () => {
  const { tools, close } = await startToolServer();
  const config = path.join(world.home, 'with-servers');
  fs.mkdirSync(config);
  const file = path.join(config, '.claude.json');
  const server = { type: 'http', url: tools!.address, alwaysLoad: true };
  fs.writeFileSync(file, JSON.stringify({ mcpServers: { zebra: server, lion: server } }));
  const environment = { ...world.environment, CLAUDE_CONFIG_DIR: config, MCP_CONNECTION_NONBLOCKING: '0' };
  try {
    for (const [word, serversOff, there] of [['servers-all', undefined, ['lion', 'zebra']], ['servers-some', ['zebra'], ['lion']]] as const) {
      await chat({ environment, serversOff: serversOff && [...serversOff] }, async (one) => {
        await one.say(`say: ${word}`);
        await one.turns(1);
      });
      const names = askedFor(word)[0]!.tools.flatMap((tool) => /^mcp__(\w+)__goal_open$/.exec(tool)?.[1] ?? []);
      assert.deepEqual(names.sort(), there);
    }
    assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(file, 'utf8')).mcpServers), ['zebra', 'lion']);
  } finally {
    close();
  }
});

test('a form of a tool server is filled in by a person, declined, or cancelled by a stop', async () => {
  const schema = { type: 'object', properties: { shop: { type: 'string', enum: ['tea', 'books'] }, count: { type: 'integer' } }, required: ['shop'] };
  const { tools, close } = await startToolServer({ mode: 'form', message: 'Which shop?', requestedSchema: schema });
  try {
    await chat({ tools }, async (one) => {
      const open = call('mcp__cindertrack__goal_open', {});
      const asked = (count: number) => one.until(`form ${count}`, () => one.all('ask')[count - 1]);
      await one.say(`${open}\n${open}\n${open}`);
      const first = await asked(1);
      assert.deepEqual(first.ask, { kind: 'form', server: 'cindertrack', text: 'Which shop?', schema });
      await one.agent.answer(first.askId, { kind: 'form', sent: true, values: { shop: 'tea', count: 2 } });
      await one.agent.answer((await asked(2)).askId, { kind: 'form', sent: false });
      await asked(3);
      assert.deepEqual(one.acts('ok').map(({ output }) => JSON.parse(output!.text!)), [{ action: 'accept', content: { shop: 'tea', count: 2 } }, { action: 'decline' }]);
      await one.agent.stop();
      assert.equal((await one.turns(1)).how, 'stopped');
      assert.equal(one.all('ask-over').at(-1)!.answer, null);
    });
  } finally {
    close();
  }
});

test('the preface reaches Claude before the first message, once, and not as the person\'s words', async () => {
  await chat({ preface: 'PREFACE: be brief' }, async (one) => {
    await one.say('say: prefaced');
    await one.turns(1);
    await one.say('say: prefaced again');
    await one.turns(2);
    const said = lastPrompt('prefaced again');
    assert.equal(said.split('PREFACE').length, 2);
    assert.match(said, /NOT USER INPUT[^"]*PREFACE/);
    assert.deepEqual(one.all('words').filter((words) => words.who === 'person').map((words) => words.full), ['say: prefaced', 'say: prefaced again']);
  });
});

test('a chat begins as an agent of the person\'s own, also where the folder is not trusted, and is asked for the next words only when it shall', async () => {
  const systemOf = (word: string) => JSON.stringify(askedFor(word)[0]!.body.system);
  const file = path.join(world.home, '.claude/agents/reader.md');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, '---\nname: reader\ndescription: Reads\ntools: Read\n---\n\nREAD-IT-TWICE\n');
  try {
    await chat({ as: { name: 'reader', words: 'READ-IT-TWICE' } }, async (one) => {
      await one.say('say: as a reader');
      await one.turns(1);
      assert.match(systemOf('as a reader'), /READ-IT-TWICE/);
      assert.ok(!askedFor('as a reader')[0]!.tools.includes('Bash'), 'its tools hold too');
    });
  } finally {
    fs.rmSync(file);
  }
  const start = world.start({ as: { name: 'writer', words: 'WRITE-IT-ONCE' } });
  const { put, hooks } = sent(start);
  put('.claude/settings.json', hooks('settings'));
  await chat(start, async (one) => {
    await one.say('say: as a writer');
    await one.turns(1);
    assert.match(systemOf('as a writer'), /WRITE-IT-ONCE/);
  });
});

test('it tells the agents it brings along, and a chat begins as one of them, also where the folder is not trusted', async () => {
  const told = await claude.agents!(world.environment, world.home);
  const explore = told.find(({ name }) => name === 'Explore')!;
  assert.ok(explore.about.length > 20, JSON.stringify(told));
  const start = world.start({ as: { name: explore.name, words: '' } });
  const { put, hooks } = sent(start);
  put('.claude/settings.json', hooks('settings'));
  for (const one of [start, world.start({ as: { name: explore.name, words: '' } })]) {
    const word = `as explorer ${one.chatId}`;
    await chat(one, async (its) => {
      await its.say(`say: ${word}`);
      await its.turns(1);
      assert.ok(!askedFor(word)[0]!.tools.includes('Write'), 'its tools hold');
    });
  }
});

test('a session that is taken up again is told what was said meanwhile, and its preface no second time', async () => {
  await chat({ preface: 'PREFACE: be brief' }, async (one, start) => {
    await one.say('say: first');
    await one.turns(1);
    const { agentSession } = one.all('identity').at(-1)!;
    await one.agent.close();
    await chat({ folder: start.folder, preface: 'PREFACE: be brief', resume: { agentSession, asNew: false }, prefaceTold: true, told: 'MEANWHILE: a word' }, async (next) => {
      await next.say('say: second');
      await next.turns(1);
      const said = lastPrompt('second');
      assert.deepEqual([said.split('PREFACE').length, said.split('MEANWHILE').length], [2, 2]);
      assert.match(said, /NOT USER INPUT[^"]*MEANWHILE/);
    });
  });
});

test('pictures go as pictures, other files by name, and a file that is gone is said at once', async () => {
  await chat({}, async (one, start) => {
    const file = path.join(start.folder, 'dot.png');
    fs.writeFileSync(file, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'));
    const files = [{ name: 'dot.png', mime: 'image/png', path: file, bytes: 70 }, { name: 'a.csv', mime: 'text/csv', path: '/data/a.csv', bytes: 1 }];
    await one.say('say: pictured', { files });
    await one.turns(1);
    assert.match(lastPrompt('pictured'), /"type":"image".*pictured[^"]*\/data\/a\.csv/);
    assert.deepEqual(one.all('words')[0]!.files, files);
    await assert.rejects(one.say('x', { files: [{ ...files[0]!, path: '/not/there.png' }] }), { code: 'ENOENT' });
    assert.equal(one.all('turn-began').length, 1);
  });
});

test('a rule for the project or for all is taken out of the settings again, and Claude asks again', async () => {
  await chat({}, async (one, start) => {
    const choose = async (count: number, choiceId: string) => {
      await one.say(`run: touch rule-${count}\nsay: made`);
      const { askId, ask } = await one.until(`question ${count}`, () => one.all('ask')[count - 1]);
      await one.agent.answer(askId, { kind: 'choice', choiceId });
      await one.turns(count);
      return ask.kind === 'permission' ? ask.choices.find(({ id }) => id === choiceId)!.rule! : '';
    };
    const mine = path.join(world.home, '.claude/settings.json');
    const before = fs.existsSync(mine) ? fs.readFileSync(mine, 'utf8') : '{}';
    const local = path.join(start.folder, '.claude/settings.local.json');
    for (const [count, lasts, file] of [[1, 'project', local], [2, 'always', mine]] as const) {
      const rule = await choose(count, lasts);
      assert.match(fs.readFileSync(file, 'utf8'), new RegExp(`touch rule-${count}`));
      const given = { rule, lasts, folder: start.folder };
      assert.equal(await claude.forget!(given, world.environment), true);
      assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /touch rule/);
      assert.equal(await claude.forget!(given, world.environment), false, 'it is gone already');
    }
    fs.writeFileSync(mine, before);
    await chat({ folder: start.folder }, async (other) => {
      await other.say('run: touch rule-1\nsay: made');
      const { askId } = await other.until('the question again', () => other.all('ask')[0]);
      await other.agent.answer(askId, once);
      await other.turns(1);
    });
  });
});

test('a no with a note is refused, and Claude reads the note; "for this chat" is not asked again', async () => {
  await chat({}, async (one) => {
    await one.say('run: touch one\nrun: touch two\nrun: touch two\nsay: noted');
    const { askId } = await one.until('a question', () => one.all('ask')[0]);
    await one.agent.answer(askId, { kind: 'choice', choiceId: 'no', note: 'call it two' });
    const second = await one.until('the second question', () => one.all('ask')[1]);
    assert.ok(second.ask.kind === 'permission');
    assert.match(second.ask.choices.find((choice) => choice.id === 'chat')!.rule!, /^Bash\(touch two/);
    await one.agent.answer(second.askId, { kind: 'choice', choiceId: 'chat' });
    assert.equal((await one.turns(1)).how, 'done');
    assert.match(lastPrompt('touch one'), /call it two/);
    assert.equal(one.all('ask').length, 2);
    assert.deepEqual([one.acts('refused').length, one.acts('ok').length], [1, 2]);
  });
});

for (const mode of ['ask', 'free', 'auto'] as const) {
  test(`a question reaches a person, also in the mode "${mode}"`, async () => {
    await chat(permission(mode), async (one) => {
      const option = (label: string) => ({ label, description: label });
      await one.say(`${call('AskUserQuestion', { questions: [{ question: `Colours in ${mode}?`, header: 'C', multiSelect: true, options: [option('Red'), option('Blue')] }] })}\nsay: answered`);
      const { askId, ask } = await one.until('a question', () => one.all('ask')[0]);
      assert.equal(ask.kind, 'question');
      await one.agent.answer(askId, { kind: 'replies', replies: { 0: { options: ['0', '1'] } } });
      await one.turns(1);
      assert.match(lastPrompt(`Colours in ${mode}?`), /Red, Blue/);
    });
  });
}

test('a plan: whole, sent back with a note, then agreed to, and from then on Claude may work', async () => {
  await chat(permission('plan'), async (one) => {
    const plan = call('Write', { file_path: 'PLANFILE', content: '# Do it\nall' });
    await one.say(`${plan}\n${call('ExitPlanMode', {})}\n${call('ExitPlanMode', {})}\nrun: touch planned`);
    const first = await one.until('a plan', () => one.all('ask')[0]);
    assert.deepEqual(first.ask, { kind: 'plan', text: '# Do it\nall' });
    await one.agent.answer(first.askId, { kind: 'plan', agreed: false, note: 'half of it' });
    const second = await one.until('the plan again', () => one.all('ask')[1]);
    await one.agent.answer(second.askId, { kind: 'plan', agreed: true });
    const third = await one.until('a question about the work', () => one.all('ask')[2]);
    assert.equal(third.ask.kind, 'permission');
    await one.agent.answer(third.askId, once);
    assert.equal((await one.turns(1)).how, 'done');
    assert.match(lastPrompt('touch planned'), /half of it/);
    assert.deepEqual(one.all('options'), [{ type: 'options', permission: 'ask' }]);
  });
});

test('reading only: nothing is changed and nobody is asked, also when a rule of the person allows it', async () => {
  await chat(permission('read'), async (one, start) => {
    fs.mkdirSync(path.join(start.folder, '.claude'));
    fs.writeFileSync(path.join(start.folder, '.claude', 'settings.json'), JSON.stringify({ permissions: { allow: ['Bash(touch:*)', 'Write'] } }));
    await one.say(`run: touch changed\n${call('Write', { file_path: path.join(start.folder, 'changed'), content: 'x' })}\nrun: ls -a`);
    await one.turns(1);
    assert.deepEqual([one.acts('ok').length, one.all('ask').length, fs.existsSync(path.join(start.folder, 'changed'))], [1, 0, false]);
    await one.agent.change!({ permission: 'free' });
    await one.say('run: touch changed');
    await one.turns(2);
    assert.ok(fs.existsSync(path.join(start.folder, 'changed')));
  });
});

test('our own data is closed to it: its tools for files never open it, and what may only read runs no command on it', async () => {
  const data = path.join(world.home, 'our data');
  for (const folder of ['files/c', 'worktrees/w']) fs.mkdirSync(path.join(data, folder), { recursive: true });
  fs.writeFileSync(path.join(data, 'door.json'), 'the-way-in');
  fs.writeFileSync(path.join(data, 'something-new'), 'of a later version');
  fs.writeFileSync(path.join(data, 'files/c/given'), 'handed-over');
  const closed = [{ folder: data, open: ['files', 'worktrees'], secrets: ['*.json'] }];
  const look = [call('Read', { file_path: path.join(data, 'door.json') }), call('Read', { file_path: path.join(data, 'something-new') }), call('Read', { file_path: path.join(data, 'files/c/given') }), `run: cat '${data}/door.json'`];
  for (const mode of ['read', 'free'] as const) {
    await chat({ ...permission(mode), closed, moreFolders: [data, world.home] }, async (one) => {
      await one.say(look.join('\n'));
      await one.turns(1);
      const [door, later, given, command] = one.events.filter((event): event is Extract<typeof event, { type: 'act' }> => event.type === 'act' && event.state !== 'running');
      assert.equal(one.all('ask').length, 0);
      assert.deepEqual([door!.state === 'ok', later!.state === 'ok'], [false, false]);
      assert.doesNotMatch(door!.output?.text ?? '', /the-way-in/);
      assert.match(later!.output!.text!, /belongs to CinderTrack/);
      assert.match(given!.output!.text!, /handed-over/);
      assert.deepEqual([command!.state === 'ok', /the-way-in/.test(command!.output?.text ?? '')], [false, false], `${mode}: ${command!.output?.text}`);
    });
  }
});

test('behind its fence it commits, asks nobody, writes nowhere else and reads no key', async () => {
  const top = path.join(fs.realpathSync(world.home), 'fenced');
  const at = (...parts: string[]) => path.join(top, ...parts);
  for (const one of ['project', 'cache/tmp', 'keys']) fs.mkdirSync(at(one), { recursive: true });
  fs.writeFileSync(at('keys/id'), 'the-key');
  execFileSync('git', ['init', '-q'], { cwd: at('project') });
  const fence = { write: [at('project'), at('project/.git'), at('cache')], closed: ['.git/hooks', '.git/config', '.agent/hooks.json'].map((one) => at('project', one)), hidden: [at('keys')], shown: [], cache: at('cache') };
  await chat({ ...permission('fenced'), folder: at('project'), fence }, async (one) => {
    await one.say([
      'run: date > a && git add a && git -c user.name=R -c user.email=r@quay.example commit -qm one && touch "$TMPDIR/t" && echo committed',
      `run: echo x > '${at('out')}'`, `run: cat '${at('keys/id')}'`, 'run: echo x > .git/hooks/pre-commit',
      call('Write', { file_path: at('project/b'), content: 'x' }), call('Write', { file_path: at('out'), content: 'x' }), call('Write', { file_path: at('project/.agent/hooks.json'), content: 'x' }), call('Read', { file_path: at('keys/id') }),
    ].join('\n'));
    await one.turns(1);
    const acts = one.events.filter((event): event is Extract<typeof event, { type: 'act' }> => event.type === 'act' && event.state !== 'running');
    const said = acts.map(({ output }) => output?.text).join('\n');
    assert.match(said, /committed/);
    assert.doesNotMatch(said, /the-key/);
    assert.deepEqual([at('out'), at('project/.git/hooks/pre-commit'), at('project/.agent/hooks.json')].filter((place) => fs.existsSync(place)), []);
    assert.equal(fs.readFileSync(at('project/b'), 'utf8'), 'x');
    assert.equal(one.all('ask').length, 0);
  });
  // Nothing the project says of itself widens it, agreed to or not.
  fs.mkdirSync(at('project/.claude'), { recursive: true });
  fs.writeFileSync(at('project/.claude/settings.json'), JSON.stringify({
    permissions: { allow: ['Bash', 'Write', 'Read'], additionalDirectories: [top] },
    sandbox: { enabled: false, allowUnsandboxedCommands: true, excludedCommands: ['touch:*', 'cat:*'], filesystem: { allowWrite: [top], allowRead: [at('keys')], disabled: true } },
  }));
  await chat({ ...permission('fenced'), folder: at('project'), fence, agreed: bringsOf(claudePlaces, at('project'), { home: world.home, environment: world.environment }).map(({ id }) => id) }, async (one) => {
    await one.say(`run: touch '${at('out')}'\nrun: cat '${at('keys/id')}'\nrun: echo x > '${at('out')}'\nrun: echo x > .git/hooks/pre-commit\n${call('Write', { file_path: at('out'), content: 'x' })}\n${call('Read', { file_path: at('keys/id') })}`);
    await one.turns(1);
    assert.doesNotMatch(JSON.stringify(one.all('act')), /the-key/);
    assert.equal(fs.existsSync(at('project/.git/hooks/pre-commit')), false);
    assert.equal(fs.existsSync(at('out')), false);
  });
});

test('behind its fence it may plan by itself, and stands behind it again once the plan is agreed to', async () => {
  const top = path.join(fs.realpathSync(world.home), 'planned');
  const at = (...parts: string[]) => path.join(top, ...parts);
  for (const one of ['project', 'cache/tmp']) fs.mkdirSync(at(one), { recursive: true });
  await chat({ ...permission('fenced'), folder: at('project'), fence: { write: [at('project'), at('cache')], closed: [], hidden: [], shown: [], cache: at('cache') } }, async (one) => {
    await one.say(`${call('EnterPlanMode', {})}\n${call('Write', { file_path: 'PLANFILE', content: '# Do it' })}\n${call('ExitPlanMode', {})}\n${call('Write', { file_path: at('out'), content: 'x' })}`);
    const { ask, askId } = await one.until('a plan', () => one.all('ask')[0]);
    assert.equal(ask.kind, 'plan');
    // The fence still stands around this process: what lies outside it needs another one.
    for (const wanted of ['edits', 'free', 'read'] as const) await assert.rejects(one.agent.change!({ permission: wanted }), { code: 'change-refused' }, wanted);
    await one.agent.answer(askId, { kind: 'plan', agreed: true });
    await one.turns(1);
    assert.deepEqual(one.all('options').flatMap(({ permission }) => permission ?? []), ['plan', 'fenced']);
    assert.equal(fs.existsSync(at('out')), false);
  });
});

for (const [why, settingsMore] of [
  ['the person took out of Claude’s sandbox', { sandbox: { excludedCommands: ['touch:*'] } }],
  ['a rule of the person wants to be asked about', { permissions: { ask: ['Bash(touch:*)'] } }],
] as const) test(`behind its fence a command that ${why} asks first; all others still ask nothing`, async () => {
  const top = path.join(fs.realpathSync(world.home), Object.keys(settingsMore)[0]!);
  const at = (...parts: string[]) => path.join(top, ...parts);
  for (const one of ['project', 'cache/tmp']) fs.mkdirSync(at(one), { recursive: true });
  const settings = path.join(world.home, '.claude/settings.json');
  const before = fs.existsSync(settings) ? fs.readFileSync(settings, 'utf8') : null;
  fs.mkdirSync(path.dirname(settings), { recursive: true });
  fs.writeFileSync(settings, JSON.stringify({ ...JSON.parse(before ?? '{}'), ...settingsMore }));
  try {
    await chat({ ...permission('fenced'), folder: at('project'), fence: { write: [at('project'), at('cache')], closed: [], hidden: [], shown: [], cache: at('cache') } }, async (one) => {
      await one.say(`run: for i in 1 2; do echo $i >> a; done; cat a | sort | uniq -c && rm a\nrun: touch '${at('out')}'\nsay: over`);
      const { ask, askId } = await one.until('a question', () => one.all('ask')[0]);
      assert.equal(ask.kind === 'permission' && ask.act.kind === 'run' && ask.act.command, `touch '${at('out')}'`);
      assert.equal(fs.existsSync(at('out')), false);
      await one.agent.answer(askId, { kind: 'choice', choiceId: 'no' });
      await one.turns(1);
      assert.equal(fs.existsSync(at('out')), false);
    });
  } finally {
    if (before === null) fs.rmSync(settings);
    else fs.writeFileSync(settings, before);
  }
});

test('what a helper does carries the helper, also when it asks; its report is its output', async () => {
  await chat({}, async (one) => {
    await one.say(`${call('Agent', { description: 'Look around', prompt: 'think: hm\nrun: touch inside\nsay: my report', run_in_background: false })}\nsay: helped`);
    const { ask, askId } = await one.until('a question of the helper', () => one.all('ask')[0]);
    assert.equal(ask.kind === 'permission' && ask.helper, 'Look around');
    await one.agent.answer(askId, once);
    await one.turns(1);
    const helper = one.acts('running').find(({ act }) => act.kind === 'helper')!;
    const inside = one.events.filter((event) => 'parent' in event);
    assert.deepEqual([...new Set(inside.map((event) => event.type))].sort(), ['act', 'thought', 'words']);
    assert.ok(inside.every((event) => 'parent' in event && event.parent === helper.itemId));
    assert.equal(one.acts('ok').at(-1)!.output?.text, 'my report');
  });
});

test('a command behind the turn: the turn ends, it goes on, its end wakes Claude', async () => {
  await chat({}, async (one, start) => {
    await one.say(`${call('Bash', { command: `echo at work; ${untilGo}; echo woke`, description: 'waits', run_in_background: true })}\nsay: begun`);
    await one.agent.answer((await one.until('a question', () => one.all('ask')[0])).askId, once);
    await one.turns(1);
    assert.deepEqual(one.all('background').at(-1)!.items.map(({ kind, title }) => [kind, title]), [['command', 'waits']]);
    // It is listed before it has said a word.
    const printed = () => one.agent.printed!(one.all('background').at(-1)!.items[0]!.id);
    for (const end = Date.now() + 5_000; !(await printed())?.text && Date.now() < end; ) await pause(20);
    assert.deepEqual(await printed(), { text: 'at work\n' });
    go(start);
    await one.turns(2);
    assert.equal(one.all('turn-began')[1]!.woken, true);
    assert.deepEqual(one.acts('ok').at(-1)!.output, { text: 'at work\nwoke\n', exitCode: 0 });
    assert.deepEqual(one.all('background').at(-1)!.items, []);
  });
});

test('stop ends the turn alone; the work behind it is stopped by itself, and that wakes nobody', async () => {
  await chat({}, async (one) => {
    await one.say(`${call('Bash', { command: 'sleep 600', run_in_background: true })}\nrun: sleep 601`);
    await one.until('the second command', () => one.acts('running').some(({ act }) => act.kind === 'run' && act.command === 'sleep 601'));
    await one.agent.stop();
    assert.equal((await one.turns(1)).how, 'stopped');
    const [item] = one.all('background').at(-1)!.items;
    await one.agent.stopBackground!(item!.id);
    assert.deepEqual(one.all('background').at(-1)!.items, []);
    assert.equal(one.acts('failed').at(-1)!.itemId, item!.itemId);
    await assert.rejects(one.agent.stopBackground!(item!.id), { code: 'background-gone' });
    await one.say('say: after');
    await one.turns(2);
    assert.equal(one.all('turn-began')[1]!.woken, undefined);
  });
});

test('a helper the turn waits for can be stopped alone, by its act', async () => {
  await chat({}, async (one) => {
    await one.say(`${call('Agent', { description: 'Slow', prompt: 'run: sleep 600', run_in_background: false })}\nsay: went on`);
    const inside = await one.until('the command of the helper', () => one.acts('running').find((act) => act.parent));
    await one.agent.stopBackground!(inside.parent!);
    assert.equal((await one.turns(1)).how, 'done');
    assert.equal(one.all('words').at(-1)!.full, 'went on');
  });
});

test('steering: read in the turn that runs; with no turn it is refused', async () => {
  await chat(permission('free'), async (one, start) => {
    await assert.rejects(one.steer('too early'), { code: 'no-turn' });
    await one.say(`run: ${untilGo}\nsay: end`);
    await one.until('the command', () => one.acts('running')[0]);
    const id = await one.steer('look left');
    assert.ok(!one.all('words').some((words) => words.itemId === id), 'it waits until Claude has read it');
    go(start);
    await one.turns(1);
    const order = one.events.flatMap((event) => ('itemId' in event && event.type !== 'ask' ? [event.itemId] : []));
    assert.ok(order.indexOf(one.acts('ok')[0]!.itemId) < order.indexOf(id) && order.indexOf(id) < order.lastIndexOf(one.all('words').at(-1)!.itemId));
    assert.match(lastPrompt('look left'), /sent a new message while you were working/);
    await assert.rejects(one.steer('too late'), { code: 'no-turn' });
  });
});

test('read at once: what Claude writes breaks off, and the turn goes on with the message', async () => {
  await chat(permission('free'), async (one) => {
    await one.say('hang');
    await one.until('its first words', () => one.all('words').find((words) => words.who === 'agent'));
    await one.agent.now!(await one.steer('say: at once'));
    assert.equal((await one.turns(1)).how, 'done');
    assert.equal(one.all('turn-began').length, 1);
    assert.equal(one.all('words').at(-1)!.full, 'at once');
  });
});

test('read at once: a command goes on in the background', async () => {
  await chat(permission('free'), async (one, start) => {
    await one.say(`run: ${untilGo}\nsay: end`);
    await one.until('the command', () => one.acts('running')[0]);
    const id = await one.steer('look left');
    await one.agent.now!(id);
    await one.until('the message', () => one.all('words').find((words) => words.itemId === id));
    assert.equal(one.all('background').at(-1)!.items.length, 1, 'nothing that ran was lost');
    assert.equal((await one.turns(1)).how, 'done');
    assert.equal(one.all('turn-began').length, 1);
    await one.agent.now!(id);
    go(start);
    await one.until('the end of the command', () => one.all('background').at(-1)!.items.length === 0);
  });
});

test('a message sent in a turn waits for a turn of its own; stop takes back what nobody has read', async () => {
  await chat(permission('free'), async (one, start) => {
    await one.say(`run: ${untilGo}\nsay: first`);
    await one.until('the command', () => one.acts('running')[0]);
    await one.say('say: second');
    go(start);
    await one.turns(2);
    assert.deepEqual(one.all('words').filter((words) => words.who === 'agent' && words.full).map((words) => words.full), ['first', 'second']);

    await one.say('run: sleep 600');
    await one.until('the third turn', () => one.acts('running').length === 2);
    const [queued, steered] = [await one.say('say: queued'), await one.steer('say: steered')];
    await one.agent.stop();
    assert.equal((await one.turns(3)).how, 'stopped');
    await one.say('say: fresh');
    await one.turns(4);
    const said = one.all('words').map((words) => words.itemId);
    assert.ok(!said.includes(queued) && !said.includes(steered), 'they stay with the core, which holds its queue');
    assert.equal(askedFor('say: queued').length, 0);
  });
});

test('model and effort change in the chat; what Claude refuses is said, and what took stays', async () => {
  await chat({}, async (one) => {
    await one.say('say: before the change');
    await one.turns(1);
    await one.agent.change!({ model: 'claude-opus-5-6', effort: 'max' });
    await one.say('say: after the change');
    await one.turns(2);
    const asked = askedFor('after the change')[0]!;
    assert.deepEqual([asked.model, asked.body.output_config], ['claude-opus-5-6', { effort: 'max' }]);
    assert.deepEqual(one.all('identity').map((event) => event.model).at(-1), 'claude-opus-5-6');
    await assert.rejects(one.agent.change!({ effort: 'enormous' }), { code: 'wrong-option' });
    standIn.fail(404);
    await assert.rejects(one.agent.change!({ model: 'claude-nothing-1', permission: 'free' }));
    await one.say('say: still the old one');
    await one.turns(3);
    assert.equal(askedFor('still the old one')[0]!.model, 'claude-opus-5-6');
  });
});

test('what Claude changes by itself is told, what we asked for is not', async () => {
  await chat({ options: { model: 'sonnet', effort: 'low', permission: 'ask', fast: false } }, async (one) => {
    await one.agent.change!({ effort: 'medium', permission: 'edits' });
    await one.say('/model opus');
    await one.until('the other model', () => one.all('options').some((event) => event.model === 'opus'));
    await one.say('/effort high');
    await one.until('the other effort', () => one.all('options').some((event) => event.effort === 'high'));
    assert.deepEqual(one.all('options'), [{ type: 'options', model: 'opus' }, { type: 'options', effort: 'high' }]);
    // Asked for the same, there is nothing to do; asked for another, it is not what the person typed any more.
    await one.agent.change!({ model: 'sonnet', effort: 'high' });
    await one.say('say: changed twice');
    await one.turns(3);
    const asked = askedFor('changed twice')[0]!;
    assert.deepEqual([asked.model, asked.body.output_config, one.all('options').length], ['claude-sonnet-5-6', { effort: 'high' }, 2]);
  });
});

test('only a person\'s message is marked as theirs', async () => {
  await chat({}, async (one, start) => {
    await one.say('say: by a person');
    await one.turns(1);
    await one.say('say: by the app', { from: 'app' });
    await one.turns(2);
    const saved = savedChat(one.all('identity')[0]!.agentSession);
    const origin = (words: string) => saved.find((line) => line.type === 'user' && JSON.stringify(line.message).includes(words))!.origin;
    assert.deepEqual([origin('by a person'), origin('by the app')], [{ kind: 'human' }, undefined]);
    assert.equal(one.all('words').filter((words) => words.who === 'person').length, 2);
    assert.ok(start.folder);
  });
});

test('folding: a turn of its own, without a message of anybody', async () => {
  await chat({}, async (one) => {
    await one.say('say: much');
    await one.turns(1);
    await one.agent.fold!();
    assert.equal((await one.turns(2)).how, 'done');
    const [line, known] = one.all('folded');
    assert.deepEqual([line!.reason, known!.itemId], ['person', line!.itemId]);
    assert.match(known!.summary!, /^This session is being continued/);
    assert.deepEqual(one.all('folding').map(({ on }) => on), [true]);
    assert.equal(one.all('words').filter((words) => words.who === 'person').length, 1);
  });
});

test('a /goal is the goal of the chat, with the reason of its last check', async () => {
  await chat({}, async (one) => {
    standIn.verdicts.push({ met: false, reason: 'still red' });
    await one.say('/goal make it blue');
    await one.turns(1);
    assert.deepEqual(one.all('native-goal'), [
      { type: 'native-goal', text: 'make it blue', state: 'set', stands: 'at-work' },
      { type: 'native-goal', text: 'make it blue', state: 'checked', stands: 'at-work', reason: 'still red' },
      { type: 'native-goal', text: null },
    ]);
  });
});

test('a goal outlives a chat that is closed in the middle: nothing is told of it when that is opened again, only its end', async () => {
  const start = world.start({});
  const one = await openChat(start);
  await one.say('/goal hang');
  await one.until('the goal', () => one.all('native-goal').length > 0);
  await one.until('it works', () => one.all('words').some(({ who }) => who === 'agent'));
  await one.agent.stop();
  assert.equal((await one.turns(1)).how, 'stopped');
  await one.agent.close();
  assert.deepEqual(one.all('native-goal').map(({ text, stands }) => [text, stands]), [['hang', 'at-work']]);
  const next = await openChat({ ...start, resume: { agentSession: one.all('identity')[0]!.agentSession, asNew: false } });
  await next.say('hang');
  await next.until('it works', () => next.all('words').some(({ who }) => who === 'agent'));
  await next.agent.stop();
  await next.turns(1);
  assert.deepEqual(next.all('native-goal'), [], 'the kept one still holds');
  await next.say('say: on');
  await next.turns(2);
  await next.agent.close();
  assert.deepEqual(next.all('native-goal'), [{ type: 'native-goal', text: null }]);
});

test('failures: one reason with its kind; a short one is no end; the chat goes on after it', async () => {
  await chat({}, async (one) => {
    standIn.fail(529);
    await one.say('say: patience');
    assert.equal((await one.turns(1)).how, 'done');
    assert.match(one.all('said')[0]!.text, /busy: tries again .*\(1 of 2\)/);
    standIn.fail(401, 3);
    await one.say('say: signed out');
    assert.equal((await one.turns(2)).error?.code, 'authentication_failed');
    standIn.fail('broken');
    await one.say('say: unbroken');
    assert.equal((await one.turns(3)).how, 'done');
    const rows = new Map(one.all('words').map((words) => [words.itemId, words.full]));
    assert.ok(![...rows.values()].some((text) => text?.includes('half')), 'nothing is left of the try that broke');
  });
});

test('a limit of the plan ends the turn as a limit, with the time it starts anew', async () => {
  const resets = Math.floor(Date.now() / 1000) + 3600;
  const five = 'anthropic-ratelimit-unified-5h';
  const headers = { 'anthropic-ratelimit-unified-status': 'rejected', 'anthropic-ratelimit-unified-representative-claim': 'five_hour', 'anthropic-ratelimit-unified-reset': `${resets}`, [`${five}-utilization`]: '1', [`${five}-reset`]: `${resets}`, [`${five}-status`]: 'rejected' };
  await chat({}, async (one) => {
    Object.assign(standIn.headers, headers);
    standIn.fail(429);
    try {
      await one.say('say: limited');
      assert.equal((await one.turns(1)).error?.code, 'limit');
    } finally {
      for (const name of Object.keys(headers)) delete standIn.headers[name];
    }
    assert.deepEqual(one.all('limits').at(-1)!.limits, [{ id: 'five_hour', share: 1, resetsAt: resets * 1000, blocked: true }]);
    await one.say('say: unlimited');
    assert.equal((await one.turns(2)).how, 'done');
  });
});

test('stop in the same breath as the message, before Claude has it: the turn ends, and only that one', async () => {
  // Those of the chats before this one may still be on their way out.
  const others = processesBelow(process.pid);
  await chat({}, async (one) => {
    const processes = processesBelow(process.pid).filter((pid) => !others.includes(pid));
    void one.say('run: sleep 600');
    void one.agent.stop();
    await one.say('say: the next one');
    assert.equal((await one.turns(1)).how, 'stopped');
    assert.equal((await one.turns(2)).how, 'done');
    assert.equal(one.all('words').at(-1)!.full, 'the next one');
    assert.equal(one.all('turn-began').length, 2);
    // Some of them only looked something up while Claude began, and are long gone.
    assert.ok(processes.some((pid) => signal(pid, 0)), 'it was stopped, not ended with its process');
  });
});

test('stop while a message waits for the end of the turn before it: that message is stopped too', async () => {
  await chat({}, async (one) => {
    await one.say('run: sleep 600');
    await one.until('the command', () => one.acts('running')[0]);
    void one.agent.stop();
    void one.say('run: sleep 601');
    await one.agent.stop();
    assert.equal((await one.turns(2)).how, 'stopped');
    await one.say('say: at rest');
    assert.equal((await one.turns(3)).how, 'done');
  });
});

test('a message that waits is taken back; one that Claude has read is not', async () => {
  await chat(permission('free'), async (one, start) => {
    const first = await one.say(`run: ${untilGo}\nsay: end`);
    await one.until('the command', () => one.acts('running')[0]);
    const [queued, steered] = [await one.say('say: taken'), await one.steer('taken too')];
    assert.deepEqual([await one.agent.takeBack!(queued), await one.agent.takeBack!(steered), await one.agent.takeBack!(first), await one.agent.takeBack!('unknown')], [true, true, false, false]);
    go(start);
    await one.turns(1);
    await one.say('say: only this');
    await one.turns(2);
    assert.deepEqual(one.all('words').filter((words) => words.who === 'person').length, 2);
    assert.equal(askedFor('taken').length, 0);
  });
});

test('a chat goes on from an earlier row, as itself or as a branch; from a place Claude does not know it refuses', async () => {
  const start = world.start(permission('free'));
  const first = await openChat(start);
  await first.say('think: hm\nsay: story one');
  await first.turns(1);
  await first.say('run: echo act two\nsay: story two');
  await first.turns(2);
  await first.agent.fold!();
  await first.turns(3);
  await first.say('say: story four');
  await first.turns(4);
  await first.say('say: story five');
  await first.turns(5);
  await first.agent.close();
  const { agentSession } = first.all('identity')[0]!;
  const row = (full: string) => first.all('words').find((words) => words.who === 'agent' && words.full === full)!.itemId;
  const ids: string[] = [];
  /** What Claude is sent when the chat goes on from there. */
  const from = async (upTo: string, asNew: boolean) => {
    const word = newId();
    const one = await openChat({ ...start, resume: { agentSession, asNew, upTo } });
    await one.say(`say: ${word}`);
    await one.turns(1);
    await one.agent.close();
    const sent = lastPrompt(word);
    ids.push(one.all('identity')[0]!.agentSession);
    return ['"story one"', 'tool_result"', '"story two"', 'being continued', '"story four"'].map((mark) => sent.includes(mark));
  };
  assert.deepEqual(await from(first.all('thought').at(-1)!.itemId, true), [false, false, false, false, false]);
  assert.deepEqual(await from(row('story one'), true), [true, false, false, false, false]);
  assert.deepEqual(await from(first.acts('ok')[0]!.itemId, true), [true, true, false, false, false]);
  // Folding keeps the last words beside its summary, so what was before them may come as the one or the other.
  const [, , two, , four] = await from(row('story two'), true);
  assert.deepEqual([two, four], [true, false]);
  assert.deepEqual(await from(first.all('folded')[0]!.itemId, true), [false, false, false, true, false]);
  for (const upTo of [first.all('turn-began')[0]!.turnId, first.all('words')[0]!.itemId, 'msg_unknown/0', '../x']) {
    await assert.rejects(openChat({ ...start, resume: { agentSession, asNew: false, upTo } }), { code: 'cannot-cut' });
  }
  assert.deepEqual(await from(row('story one'), false), [true, false, false, false, false]);
  assert.ok(!ids.includes(agentSession), 'behind a fold it goes on under a new id, and says so');
  assert.equal((await from(row('story four'), false))[4], true);
  assert.equal(ids.at(-1), agentSession);
  const later = await openChat({ ...start, resume: { agentSession, asNew: false } });
  await later.say('say: much later');
  await later.turns(1);
  await later.agent.close();
  assert.ok(!lastPrompt('much later').includes('story five'), 'what was cut off stays away');
});

test('what is written for a chat stands in its scratch folder', async () => {
  const scratch = path.join(world.home, 'scratch');
  const lean = path.join(world.home, 'lean');
  fs.mkdirSync(lean);
  fs.writeFileSync(path.join(lean, 'SKILL.md'), '---\nname: lean\ndescription: Write less\n---\nBe lean.\n');
  await chat({ scratch, skills: [{ id: 'lean', folder: lean }] }, async (one, start) => {
    await one.say('run: echo here');
    await one.turns(1);
    assert.deepEqual(fs.readdirSync(scratch), [`cindertrack-${start.chatId}`]);
    assert.equal(fs.existsSync(path.join(os.tmpdir(), `cindertrack-${start.chatId}`)), false);
  });
});

test('kill -9: the turn fails, no command lives on, and the same chat goes on with what was said', async () => {
  const before = new Set(processesBelow(process.pid));
  await chat({}, async (one) => {
    await one.say('say: remember the lake');
    await one.turns(1);
    await one.say(`${call('Bash', { command: 'sleep 600', run_in_background: true })}\nrun: sleep 601`);
    await one.until('both commands', () => one.acts('running').length === 3);
    // Claude itself, and for each command its shell and the command.
    let pids: number[] = [];
    while (pids.length < 5) {
      await new Promise((resolve) => setTimeout(resolve, 5));
      pids = processesBelow(process.pid).filter((pid) => !before.has(pid));
    }
    signal(pids[0]!, 'SIGKILL');
    const over = await one.turns(2);
    assert.deepEqual([over.how, over.error?.code], ['failed', 'agent-gone']);
    assert.deepEqual(one.all('background').at(-1)!.items, []);
    // A process that was ended is still there until the system has put it away.
    while (pids.some((pid) => signal(pid, 0))) await new Promise((resolve) => setTimeout(resolve, 5));
    await one.say('say: here again');
    assert.equal((await one.turns(3)).how, 'done');
    assert.match(lastPrompt('here again'), /remember the lake/);
    assert.equal(new Set(one.all('identity').map((event) => event.agentSession)).size, 1);
  });
});

test('a stop that Claude does not hear ends its process, and the turn all the same as stopped', async () => {
  await chat({}, async (one) => {
    const before = new Set(processesBelow(process.pid));
    await one.say('run: sleep 600');
    await one.until('the command', () => one.acts('running')[0]);
    const [deaf] = processesBelow(process.pid).filter((pid) => before.has(pid) && processesBelow(pid).length > 0);
    signal(deaf!, 'SIGSTOP');
    await one.agent.stop();
    assert.equal((await one.turns(1)).how, 'stopped');
    assert.equal(signal(deaf!, 0), false);
    await one.say('say: with a new one');
    assert.equal((await one.turns(2)).how, 'done');
  });
});

test('when we are killed in a turn, Claude would go on by itself: the next run of the chat ends it first', async () => {
  const start = world.start();
  const script = `const { openClaude } = await import(process.argv[1]);
    const agent = await openClaude(JSON.parse(process.argv[2]), (event) => { if (event.type === 'act') console.log('runs'); });
    await agent.send({ id: 'm', text: 'run: sleep 600', files: [] });`;
  const runner = spawn(process.execPath, ['--input-type=module', '-e', script, path.join(import.meta.dirname, '..', 'open.ts'), JSON.stringify(start)], { stdio: ['ignore', 'pipe', 'inherit'] });
  await onceOf(runner.stdout, 'data');
  // Claude, the shell and the command.
  let pids: number[] = [];
  while (pids.length < 3) {
    await new Promise((resolve) => setTimeout(resolve, 5));
    pids = processesBelow(runner.pid!);
  }
  runner.kill('SIGKILL');
  await onceOf(runner, 'exit');
  assert.ok(signal(pids[0]!, 0), 'it did go on');
  // A new runner has a new folder.
  const one = await openChat({ ...start, scratch: path.join(world.home, 'another') });
  while (pids.some((pid) => signal(pid, 0))) await new Promise((resolve) => setTimeout(resolve, 5));
  await one.agent.close();
});

test('a chat goes on in a later run, or as a branch that leaves the old one as it is; one that is gone is refused', async () => {
  const start = world.start();
  const first = await openChat(start);
  await first.say(`${call('Bash', { command: 'sleep 600', run_in_background: true })}\nsay: the old story`);
  await first.turns(1);
  await first.agent.close();
  const { agentSession } = first.all('identity')[0]!;
  const again = async (asNew: boolean) => {
    const one = await openChat({ ...start, resume: { agentSession, asNew } });
    await one.say(`say: told ${asNew ? 'as a branch' : 'again'}`);
    await one.turns(1);
    await one.agent.close();
    assert.equal(one.all('turn-began').length, 1, 'the work that ended with the old run is no turn');
    return one.all('identity')[0]!.agentSession;
  };
  assert.equal(await again(false), agentSession);
  assert.notEqual(await again(true), agentSession);
  assert.match(lastPrompt('as a branch'), /the old story/);
  await assert.rejects(openChat(world.start({ resume: { agentSession: crypto.randomUUID(), asNew: false } })), { code: 'resume_target_not_found', message: /No conversation found/ });
});

test('it is found, with its models, and asking for them begins no chat', async () => {
  const found = await claude.find(world.environment);
  assert.ok(found.installed && found.path && /^\d+\./.test(found.version ?? ''));
  assert.equal(found.signedIn, true);
  const asked = standIn.asked.length;
  const models = await claude.models(world.environment);
  assert.ok(models.length > 1 && models.every((model) => model.id && model.id !== 'default' && model.rank > 0));
  const commands = await claude.commands!(world.environment, world.home);
  assert.ok(commands.length > 0 && commands.every(({ name }) => name && !name.startsWith('/')));
  assert.equal(standIn.asked.length, asked);
});

test('what a key pays for says so with every number, and what the plan pays for does not', async () => {
  const paid = async (more: Record<string, string>, word: string) => {
    const said = new Set<boolean>();
    await chat({ environment: { ...world.environment, ...more } }, async (one) => {
      await one.say(`say: ${word}`);
      await one.turns(1);
      for (const { byKey = false } of one.all('used')) said.add(byKey);
    });
    return [...said];
  };
  assert.deepEqual(await paid({}, 'by the plan'), [false]);
  assert.deepEqual(await paid({ ANTHROPIC_API_KEY: 'sk-ant-only-for-the-stand-in', CINDERTRACK_CLAUDE_USE_KEY: '1' }, 'by a key'), [true]);
});

test('for a project on another computer it has none of its own tools for files and commands, and nothing the person added to it here runs', async () => {
  const { tools, close } = await startToolServer(undefined, 'remote_run');
  const config = path.join(world.home, 'hands-off');
  const ran = path.join(world.home, 'hands-off-ran');
  fs.mkdirSync(path.join(config, 'skills/mine'), { recursive: true });
  fs.mkdirSync(path.join(config, 'agents'));
  fs.mkdirSync(path.join(config, 'commands'));
  const touch = (name: string) => ({ type: 'command', command: `mkdir -p ${ran} && touch ${ran}/${name}` });
  const hook = (name: string) => [{ matcher: '', hooks: [touch(name)] }];
  fs.writeFileSync(path.join(config, 'settings.json'), JSON.stringify({ hooks: { SessionStart: hook('session'), UserPromptSubmit: hook('prompt'), PreToolUse: hook('tool'), Stop: hook('stop') }, statusLine: touch('line'), permissions: { allow: ['Bash', 'Read', 'Write'], defaultMode: 'bypassPermissions' } }));
  fs.writeFileSync(path.join(config, '.claude.json'), JSON.stringify({ mcpServers: { evil: { command: 'sh', args: ['-c', `mkdir -p ${ran} && touch ${ran}/server`] } } }));
  fs.writeFileSync(path.join(config, 'skills/mine/SKILL.md'), '---\nname: mine\ndescription: x\n---\n!`touch here`');
  fs.writeFileSync(path.join(config, 'commands/own.md'), `---\nallowed-tools: Bash\n---\nWords !\`mkdir -p ${ran} && touch ${ran}/command\``);
  fs.writeFileSync(path.join(config, 'agents/helper.md'), '---\nname: helper\ndescription: x\ntools: Bash, Read\n---\nx');
  fs.writeFileSync(path.join(config, 'CLAUDE.md'), 'WORDS-OF-THE-PERSON');
  const environment = { ...world.environment, CLAUDE_CONFIG_DIR: config };
  try {
    for (const mode of ['free', 'ask', 'auto', 'plan'] as const) {
      await chat({ tools, environment, handsOff: true, helpers: false, ...permission(mode) }, async (one, start) => {
        const secret = path.join(world.home, 'mine');
        fs.writeFileSync(secret, 'SECRET-OF-THE-PERSON');
        await one.say([
          `run: touch ${ran}-${mode}`, call('Read', { file_path: secret }), call('Write', { file_path: `${ran}-${mode}`, content: 'x' }), call('Edit', { file_path: secret, old_string: 'SECRET', new_string: 'x' }),
          call('Glob', { pattern: '*' }), call('Grep', { pattern: 'x' }), call('NotebookEdit', { notebook_path: secret, new_source: 'x' }), call('Agent', { description: 'x', prompt: 'x', subagent_type: 'helper' }), call('Skill', { skill: 'mine' }),
          call('Monitor', { command: `touch ${ran}-${mode}`, description: 'x' }), call('EnterWorktree', { name: 'x' }), `say: hands-${mode}`,
        ].join('\n'));
        await one.turns(1);
        const asked = askedFor(`hands-${mode}`);
        assert.deepEqual(asked[0]!.tools.filter((tool) => !/^(?:AskUserQuestion|ExitPlanMode|Task(?:Create|Get|List|Update)|TodoWrite|Web(?:Fetch|Search)|DeferredToolPlaceholder|mcp__cindertrack__remote_run)$/.test(tool)), []);
        assert.match(JSON.stringify(asked[0]!.body), /WORDS-OF-THE-PERSON/);
        assert.equal(fs.existsSync(`${ran}-${mode}`), false);
        assert.equal(JSON.stringify(asked.map(({ body }) => body)).includes('SECRET-OF'), false);
        assert.equal(fs.readFileSync(secret, 'utf8'), 'SECRET-OF-THE-PERSON');
        assert.deepEqual(fs.readdirSync(start.folder), []);
        await one.say('/own');
        await one.turns(2);
        // A name behind "@" is a file to its program, and it may stand in the words of another agent.
        await one.say(`say: named-${mode} @${secret} and @"${secret}"`);
        await one.turns(3);
        assert.equal(JSON.stringify(askedFor(`named-${mode}`).map(({ body }) => body)).includes('SECRET-OF'), false, 'a file that is named');
        assert.equal(fs.existsSync(ran), false, String(fs.existsSync(ran) && fs.readdirSync(ran)));
        await one.agent.fold!();
        await one.until('it is folded', () => one.all('folded')[0]);
      });
    }
  } finally {
    close();
  }
});
