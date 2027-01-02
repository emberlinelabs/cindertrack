import type { Query } from '@anthropic-ai/claude-agent-sdk';
import type { Context, ContextPart } from '../../protocol/events.ts';

type Said = Awaited<ReturnType<Query['getContextUsage']>>;

const kinds: Record<string, ContextPart['kind']> = {
  system_prompt: 'system', system_tools: 'tools', mcp_tools: 'mcp', mcp_instructions: 'mcp', custom_agents: 'agents', memory_files: 'memory', skills: 'skills', messages: 'messages',
};
/** So many of a part are named: more would stand in the file of every chat and be read by nobody. */
const named = 3;

const largest = (all: Map<string, number>) => [...all].map(([name, tokens]) => ({ name, tokens })).filter(({ tokens }) => tokens > 0).sort((a, b) => b.tokens - a.tokens).slice(0, named);
function sumOf<T extends { tokens: number }>(all: readonly T[] | undefined, nameOf: (one: T) => string): Map<string, number> {
  const sums = new Map<string, number>();
  for (const one of all ?? []) sums.set(nameOf(one), (sums.get(nameOf(one)) ?? 0) + one.tokens);
  return sums;
}

/** What fills the context, as Claude reckons it by itself: no request goes out for that. Its free room and what it only would load is no part. */
export function partsIn({ categories, memoryFiles, mcpTools, autoCompactThreshold, isAutoCompactEnabled }: Said): Pick<Context, 'parts' | 'foldsAt'> {
  const sums = new Map<ContextPart['kind'], number>();
  for (const { id, kind, tokens } of categories ?? []) {
    if (kind !== 'used' || !(tokens > 0)) continue;
    const its = kinds[id ?? ''] ?? 'other';
    sums.set(its, (sums.get(its) ?? 0) + tokens);
  }
  const names: Partial<Record<ContextPart['kind'], Map<string, number>>> = {
    memory: sumOf(memoryFiles, ({ path }) => path),
    mcp: sumOf(mcpTools?.filter(({ isLoaded }) => isLoaded !== false), ({ serverName }) => serverName),
  };
  const parts = [...sums].map(([kind, tokens]): ContextPart => {
    const of = largest(names[kind] ?? new Map());
    return { kind, tokens, ...(of.length > 0 && { of }) };
  });
  return parts.length === 0 ? {} : { parts, ...(isAutoCompactEnabled && autoCompactThreshold && { foldsAt: autoCompactThreshold }) };
}
