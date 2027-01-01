import { z } from 'zod';

import type { AgentCommand } from '../../protocol/services.ts';
import type { ModelChoice } from '../contract.ts';
import { asStandard } from '../standard.ts';
import type { Defaults } from './options.ts';
import type { Rpc } from './rpc.ts';

const ListSchema = z.object({
  data: z.array(z.object({
    model: z.string(), displayName: z.string(), description: z.string().nullish(), hidden: z.boolean().default(false), isDefault: z.boolean().default(false),
    supportedReasoningEfforts: z.array(z.object({ reasoningEffort: z.string() })).default([]), defaultReasoningEffort: z.string().nullish(),
    serviceTiers: z.array(z.object({ id: z.string() })).default([]),
  })),
  nextCursor: z.string().nullish(),
});
const OwnSchema = z.object({ model: z.string().nullish(), model_reasoning_effort: z.string().nullish() });
const ConfigSchema = z.object({ config: OwnSchema });

/**
 * Codex names no prices. The families of its models do have an order (`luna` for easy work, `terra` between, `sol` for every day), and what is
 * none of them counts as the dearest, so that "no dearer than" never lets a stranger in.
 */
const families = ['luna', 'terra', 'sol'];
const rankOf = (model: string) => (families.findIndex((family) => model.endsWith(`-${family}`)) + 1) || families.length + 1;

export async function modelsOf(rpc: Rpc): Promise<ModelChoice[]> {
  const models: ModelChoice[] = [];
  let first: string | null = null;
  let cursor: string | null | undefined;
  do {
    const page = ListSchema.parse(await rpc.request('model/list', { ...(cursor && { cursor }) }));
    for (const one of page.data) {
      if (one.isDefault) first = one.model;
      if (one.hidden) continue;
      models.push({
        id: one.model, label: one.displayName, ...(one.description && { note: one.description }), efforts: one.supportedReasoningEfforts.map(({ reasoningEffort }) => reasoningEffort),
        defaultEffort: one.defaultReasoningEffort ?? null, fast: one.serviceTiers.some(({ id }) => id === 'priority'), context: null, rank: rankOf(one.model),
      });
    }
    cursor = page.nextCursor;
  } while (cursor);
  // Without a choice Codex takes the one of the person's own file, and only then the first of the account.
  const config = await rpc.request('config/read', {}).then((said) => ConfigSchema.parse(said).config).catch(() => null);
  return models.map((one) => (one.id === (config?.model ?? first) ? asStandard(one, config?.model_reasoning_effort) : one));
}

/** What Codex takes in this folder without a choice: what the profile says, then the person's own file, then the first of the account. Null: it does not say. */
export async function ownDefaults(rpc: Rpc, folder: string, profile: object = {}): Promise<Defaults | null> {
  try {
    const { config } = ConfigSchema.parse(await rpc.request('config/read', { cwd: folder }));
    const { model, model_reasoning_effort: effort } = OwnSchema.parse({ ...config, ...profile });
    const its = model ?? (await modelsOf(rpc)).find(({ isStandard }) => isStandard)?.id;
    return its ? { model: its, effort: effort ?? null } : null;
  } catch {
    return null;
  }
}

const SkillsSchema = z.object({
  data: z.array(z.object({
    skills: z.array(z.object({ name: z.string(), description: z.string(), shortDescription: z.string().nullish(), interface: z.object({ shortDescription: z.string().nullish() }).nullish(), enabled: z.boolean() })),
  })),
});
/** Codex has commands in its own terminal only. Its skills it takes from a message, by "$" and their name. */
export async function commandsOf(rpc: Rpc, folder: string): Promise<AgentCommand[]> {
  const { data } = SkillsSchema.parse(await rpc.request('skills/list', { cwds: [folder] }));
  return data.flatMap(({ skills }) => skills).filter(({ enabled }) => enabled)
    .map(({ name, description, shortDescription, interface: shown }) => ({ name, note: shown?.shortDescription || shortDescription || description || null, hint: null, sent: `$${name}` }));
}
