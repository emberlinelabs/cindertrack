// Examples of everything the core says, made from the shapes of the protocol: each choice of each union, each word of each list, with all that may be left out
// and without it. `ct` reads every one (`src/shapes.rs`, tests), so what is another in the protocol cannot go by unseen.
// `node tui/tests/examples.ts --write` writes them down anew; then see what of the new ones `ct` should show.
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { z } from 'zod';
import { CreditsSchema } from '../../protocol/credits.ts';
import { MachinesSchema } from '../../protocol/machines.ts';
import { AgentVersionsSchema, NewerAgentsSchema, ProgramsSchema, RestartSchema } from '../../protocol/more-settings.ts';
import { OutsideSchema } from '../../protocol/outside.ts';
import { RoundRunsSchema, SchedulesSchema } from '../../protocol/rounds.ts';
import { AgentCommandsSchema, AgentsSchema, AsidesSchema, FoundSchema, HouseSchema, KnocksSchema, PlanSchema, ProjectsSchema, ProjectStateSchema, RulesSchema, SettingsChangedSchema } from '../../protocol/services.ts';
import { GoalSchema } from '../../protocol/goals.ts';
import { PlanHistorySchema } from '../../protocol/plan-history.ts';
import { ActivitySchema, StatsSchema } from '../../protocol/stats.ts';
import { BindingSchema } from '../../protocol/surfaces.ts';
import { TrustSchema } from '../../protocol/trust.ts';
import { visible } from '../../protocol/visible.ts';
import { PageSchema, ServerFrameSchema } from '../../protocol/wire.ts';
import { WorkflowSchema, type Step } from '../../protocol/workflows.ts';

const all: Record<string, z.ZodType> = {
  frame: ServerFrameSchema, page: PageSchema, goal: GoalSchema, house: HouseSchema, plan: PlanSchema, settings: SettingsChangedSchema, projects: ProjectsSchema, agents: AgentsSchema, agentCommands: AgentCommandsSchema,
  found: FoundSchema, schedules: SchedulesSchema, runs: RoundRunsSchema, stats: StatsSchema, machines: MachinesSchema, versions: AgentVersionsSchema, newerAgents: NewerAgentsSchema, programs: ProgramsSchema, outside: OutsideSchema, trust: TrustSchema, binding: BindingSchema, restart: RestartSchema, projectState: ProjectStateSchema, rules: RulesSchema, asides: AsidesSchema, credits: CreditsSchema,
  planHistory: PlanHistorySchema, activity: ActivitySchema, knocks: KnocksSchema,
};

/** What `visible` makes of them, `ct` has to make too. */
const signs = [
  'rm x #\rls\r\nnext\r', '\x1b[2J a\x7f\u009b\b', 'a\u202etxt.sh\u202c \u2066b\u2069 \u061c\u200e\u200f', 'a\u200bb\u2060c\ufeffd\u00ade\u2028f\u2029g', 'a\u3164b\u2800c\u115fd\uffa0', 'a\u{e0041}b\ufff9', 'rm\u200d -rf\u200c x\ufe0f', '\u200dls',
  'Tiếng Việt', '日本語', 'שלום', '\u0645\u06cc\u200c\u062e\u0648\u0627\u0647\u0645', '👩\u200d👩\u200d👧 ❤\ufe0f 1\ufe0f\u20e3', 'git push\norigin main',
];

const texts = ['text', 'abcdefghijkl', '2026-12-25', 'vi', 'a-b', 'https://a.example', 'https://a.example/b/c/issues/1', 'git', '1', 'a', 'goal/{name}'];
const numbers = [1, 0.5, 15, 100, 0, 20_000];
const nothing = Symbol('left out');
type Example = unknown;
const once = (some: Example[]): Example[] => [...new Map(some.map((one) => [one === nothing ? nothing : JSON.stringify(one), one])).values()];
const fitting = (schema: z.ZodType, some: unknown[]) => some.find((one) => schema.safeParse(one).success) ?? some[0];

const failing = { fails: 'back', times: 3 } as const;
/** Its steps hold steps, and not every order of them makes one: so this is written by hand, with a step of each kind. */
const steps: Step[] = [
  { kind: 'run', id: 'a', command: null, ...failing }, { kind: 'measure', id: 'b', command: 'text', target: '< 1', ...failing }, { kind: 'check', id: 'c', does: 'read', who: null, agents: [{ adapter: 'text', model: 'text', effort: 'text' }], uses: ['text'], ...failing }, { kind: 'ask', id: 'd', question: 'text' },
  { kind: 'branch', id: 'e', cases: [{ id: 'f', when: { kind: 'risky' }, steps: [{ kind: 'land', id: 'g', how: 'alone' }] }, { id: 'h', when: null, steps: [] }] }, { kind: 'land', id: 'i', how: null },
];

/** Few of them, and each part of the shape in one at least. */
function examplesOf(schema: z.ZodType): Example[] {
  if (schema === WorkflowSchema) return [{ id: 'a', name: 'text', uses: ['text'], steps }];
  const def = (schema as unknown as { _zod: { def: any } })._zod.def;
  switch (def.type) {
    case 'string': return [fitting(schema, texts)];
    case 'number': return [fitting(schema, numbers)];
    case 'boolean': return [true];
    case 'null': return [null];
    case 'unknown': case 'any': return [{ any: ['thing', 1, null] }];
    case 'literal': return [...def.values];
    case 'enum': return Object.values(def.entries);
    case 'union': return once(def.options.flatMap(examplesOf));
    case 'optional': return once([...examplesOf(def.innerType), nothing]);
    case 'nullable': return once([...examplesOf(def.innerType), null]);
    case 'default': case 'prefault': case 'catch': case 'readonly': case 'nonoptional': return examplesOf(def.innerType);
    case 'pipe': return examplesOf(def.out._zod.def.type === 'transform' ? def.in : def.out);
    case 'lazy': return examplesOf(def.getter());
    case 'array': {
      const some = examplesOf(def.element).filter((one) => one !== nothing);
      // As many in one as may stand there, and the others in the next.
      const most = def.checks?.map((one: any) => one._zod.def).find(({ check }: any) => check === 'max_length')?.maximum ?? (some.length || 1);
      return [...Array.from({ length: Math.ceil(some.length / most) }, (_, at) => some.slice(at * most, (at + 1) * most)), []];
    }
    case 'tuple': return [def.items.map((one: z.ZodType) => examplesOf(one)[0])];
    case 'record': {
      const values = examplesOf(def.valueType);
      const whole = Object.fromEntries(examplesOf(def.keyType).map((key, at) => [key, values[at % values.length]]).filter(([, value]) => value !== nothing));
      // One with fixed names may not be without them.
      return [whole, {}].filter((one) => schema.safeParse(one).success);
    }
    case 'object': {
      const fields = Object.entries(def.shape as Record<string, z.ZodType>).map(([name, one]) => [name, examplesOf(one)] as const);
      return Array.from({ length: Math.max(1, ...fields.map(([, some]) => some.length)) }, (_, at) => Object.fromEntries(fields.map(([name, some]) => [name, some[Math.min(at, some.length - 1)]]).filter(([, value]) => value !== nothing)));
    }
    default: throw new Error(`No example is known for "${def.type}"`);
  }
}

export const file = path.join(import.meta.dirname, 'examples.json');
/** One example a line, so that a change of the protocol is a change of a few lines. */
export function written(): string {
  const lines = Object.entries(all).flatMap(([name, schema]) => examplesOf(schema).map((one) => {
    const read = schema.safeParse(one);
    if (!read.success) throw new Error(`${name}: this example is none: ${JSON.stringify(one).slice(0, 400)}\n${read.error.message.slice(0, 600)}`);
    return JSON.stringify([name, one]);
  }));
  for (const sign of signs) lines.push(JSON.stringify(['visible', [sign, visible(sign)]]).replace(/[^ -~]/g, (one) => `\\u${one.charCodeAt(0).toString(16).padStart(4, '0')}`));
  return `[\n${lines.join(',\n')}\n]\n`;
}
export const kept = (): string => readFileSync(file, 'utf8');

if (import.meta.main) {
  if (process.argv.includes('--write')) writeFileSync(file, written());
  console.log(written() === kept() ? 'The examples are those of the protocol.' : 'The protocol says something else than the examples: --write, then see what ct should show.');
}
