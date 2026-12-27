import assert from 'node:assert/strict';
import path from 'node:path';
import { after } from 'node:test';

import type { StartInput } from '../../../protocol/commands.ts';
import { adapterSuite } from '../../testkit/suite.ts';
import { codex } from '../index.ts';
import { codexIn } from '../server.ts';
import { command, standIn } from './stand-in.ts';

// The real Codex, with a home of its own and a stand-in for the model.
if (codexIn(process.env)) {
  const says = 'Voilà 🪵, all done: “enough”.';
  const model = await standIn({
    talk: [{ thought: 'Thinking a moment', words: says }],
    act: [{ calls: [command('echo hi')] }, { words: 'done' }],
    hang: [{ calls: [command('sleep 600', { yield_time_ms: 30_000 })] }, { words: 'too late' }],
    ask: [{ calls: [command('echo x > a.txt', { sandbox_permissions: 'require_escalated', justification: 'I must write' })] }, { words: 'done' }],
    tool: [{ calls: [{ name: 'measure', namespace: 'mcp__tools', input: {} }] }, { words: 'done' }],
  });
  after(async () => {
    await model.close();
    assert.deepEqual(model.elsewhere, [], 'Codex asked somebody else');
  });

  const mcp = `[mcp_servers.tools]\ncommand = ${JSON.stringify(process.execPath)}\nargs = [${JSON.stringify(path.join(import.meta.dirname, 'mcp-server.ts'))}]\ndefault_tools_approval_mode = "approve"\n`;
  adapterSuite('codex', () => codex, {
    start: (): StartInput => {
      const { folder, environment } = model.home(mcp);
      return { chatId: 'c', adapter: 'codex', folder, options: { model: null, effort: null, permission: 'ask', fast: false }, resume: null, skills: [], helpers: false, tools: null, preface: null, moreFolders: [], environment };
    },
    talk: { text: 'talk', says },
    act: 'act',
    hang: 'hang',
    ask: { text: 'ask', answer: { kind: 'choice', choiceId: 'accept' } },
    unknownTool: { text: 'tool', name: 'tools.measure' },
    limitMs: 30_000,
  });
}
