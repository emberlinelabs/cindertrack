import assert from 'node:assert/strict';
import { test } from 'node:test';
import { partsIn } from '../filled.ts';

type Said = Parameters<typeof partsIn>[0];
const row = (id: string | undefined, tokens: number, kind = 'used') => ({ id, name: 'Any', tokens, color: '', kind });
const said = (more: object) => ({ categories: [], memoryFiles: [], mcpTools: [], isAutoCompactEnabled: true, autoCompactThreshold: 900, ...more }) as unknown as Said;

test('what fills the context of Claude: its rows by what they are, the largest files and servers by name, and neither free room nor what is not loaded', () => {
  const files = ['/w/CLAUDE.md', '/h/CLAUDE.md', '/w/a.md', '/w/b.md'].map((path, n) => ({ path, type: 'Project', tokens: 10 * (n + 1) }));
  const tool = (serverName: string, tokens: number, isLoaded?: boolean) => ({ name: 't', serverName, tokens, isLoaded });
  const filled = partsIn(said({
    categories: [row('system_prompt', 30), row('mcp_tools', 50), row('mcp_instructions', 5), row('memory_files', 100), row('messages', 400), row('a_newer_one', 7), row(undefined, 3), row('free_space', 9000, 'free'), row('mcp_tools_deferred', 70, 'deferred'), row('skills', 0)],
    memoryFiles: files, mcpTools: [tool('figma', 20), tool('figma', 20, true), tool('github', 10), tool('later', 90, false)],
  }));
  assert.deepEqual(filled, {
    parts: [
      { kind: 'system', tokens: 30 }, { kind: 'mcp', tokens: 55, of: [{ name: 'figma', tokens: 40 }, { name: 'github', tokens: 10 }] },
      { kind: 'memory', tokens: 100, of: [{ name: '/w/b.md', tokens: 40 }, { name: '/w/a.md', tokens: 30 }, { name: '/h/CLAUDE.md', tokens: 20 }] },
      { kind: 'messages', tokens: 400 }, { kind: 'other', tokens: 10 },
    ],
    foldsAt: 900,
  });
});

test('a Claude that says nothing of it, or does not compact by itself, has nothing made up for it', () => {
  assert.deepEqual(partsIn(said({})), {});
  assert.deepEqual(partsIn(said({ categories: undefined, mcpTools: undefined, memoryFiles: undefined })), {});
  assert.deepEqual(partsIn(said({ categories: [row('messages', 4)], isAutoCompactEnabled: false })), { parts: [{ kind: 'messages', tokens: 4 }] });
});
