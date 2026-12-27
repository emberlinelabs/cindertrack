import { z } from 'zod';
import { TroubleSchema } from './agent-files.ts';
import { SideSchema } from './begins-as.ts';

/** Commands an agent runs by itself when something happens. They stand in its own settings; `/api/agent-files/hooks…` */

const nth = z.int().min(0);
const text = z.string().max(20_000);
export const HookSpotSchema = z.object({
  agent: z.string().max(100),
  side: SideSchema,
  /** Which of its files, from 0. */
  place: nth,
  event: z.string().min(1).max(100),
  /** Of an agent that gives its hooks names: under which one it stands. */
  set: z.string().max(500).optional(),
  /** Which group of the event, and which hook in it. */
  group: nth,
  index: nth,
});
export type HookSpot = z.infer<typeof HookSpotSchema>;

export const HookLineSchema = z.object({
  /** Fields we do not know. They stay as they are. */
  more: z.array(z.string()),
  agent: z.string(),
  side: SideSchema,
  /** Of one that is switched off. */
  id: z.string().nullable(),
  file: z.string(),
  event: z.string(),
  /** Which tools, or what else the event tells of; empty: all. */
  matcher: z.string(),
  /** `command`, or what else the agent knows, such as `prompt`. */
  kind: z.string(),
  /** Without its secrets. Of another kind: what it does, as it stands there. */
  line: z.string(),
  /** Seconds; null: what the agent takes by itself. */
  timeout: z.number().nullable(),
  version: z.string(),
  /** Null: it is switched off, and stands with us until it is switched on. */
  spot: HookSpotSchema.nullable(),
});
export type HookLine = z.infer<typeof HookLineSchema>;

/** `GET hooks`. */
export const HooksSchema = z.object({
  hooks: z.array(HookLineSchema),
  troubles: z.array(TroubleSchema),
  agents: z.array(z.object({
    agent: z.string(),
    side: SideSchema,
    /** Where a new one goes. */
    file: z.string(),
    events: z.array(z.object({ name: z.string(), matches: z.boolean() })),
    /** This file says that none of them runs. */
    allOff: z.string().nullable(),
    /** The agent runs a new or changed one only once the person agreed to it with this command in its own terminal. */
    asksWith: z.string().nullable(),
  })),
});
export type Hooks = z.infer<typeof HooksSchema>;

const project = z.string().nullable();
const HookSchema = z.object({ event: z.string().min(1).max(100).regex(/^[A-Za-z]+$/), matcher: text, command: text.refine((line) => line.trim() !== '', 'nothing to run'), timeout: z.number().positive().max(86_400).nullable() });
/** `POST hooks`: a new one (`spot` null), a changed one, or none any more (`hook` null). */
export const HookWishSchema = z.object({ project, agent: z.string().max(100), side: SideSchema, spot: HookSpotSchema.nullable(), version: z.string().nullable(), hook: HookSchema.nullable() });
export type HookWish = z.infer<typeof HookWishSchema>;
/** `POST hooks/turn`. Off, it leaves the agent's file and waits with us; `id` names it then. */
export const HookTurnWishSchema = z.object({ project, spot: HookSpotSchema.nullable(), id: z.string().nullable(), version: z.string(), on: z.boolean() });
/** `POST hooks/drop`: one that is switched off goes for good. */
export const HookDropWishSchema = z.object({ project, id: z.string() });
/** `POST hooks/try`: runs it once with a made-up event. The version makes sure that what is started is what the person was shown. */
export const HookTryWishSchema = z.object({ project, spot: HookSpotSchema.nullable(), id: z.string().nullable(), version: z.string(), input: z.string().max(200_000) });
export const HookTriedSchema = z.object({
  /** What the agent would make of it. `late`: it did not end in time. */
  verdict: z.enum(['passes', 'allows', 'asks', 'blocks', 'fails', 'late']),
  code: z.number().nullable(),
  out: z.string(),
  said: z.string(),
  took: z.number(),
});
export type HookTried = z.infer<typeof HookTriedSchema>;

const first = (matcher: string, instead: string) => (/^[\w-]+/.exec(matcher.replace(/^\^/, ''))?.[0] ?? instead);

/** What an agent would tell a hook of such an event, made up. The folder is filled in where it is run. */
export function sampleOf(event: string, matcher: string): string {
  const tool = first(matcher, 'Bash');
  const file = 'example.txt';
  const inputs: Record<string, object> = {
    Bash: { command: 'echo hello', description: 'Says hello' },
    Write: { file_path: file, content: 'hello\n' },
    Edit: { file_path: file, old_string: 'hello', new_string: 'goodbye' },
    Read: { file_path: file },
    apply_patch: { command: '*** Begin Patch\n*** Add File: example.txt\n+hello\n*** End Patch' },
  };
  const ofTool = { tool_name: tool, tool_input: inputs[tool] ?? {}, tool_use_id: 'trial' };
  const more: Record<string, object> = {
    PreToolUse: ofTool, PermissionRequest: ofTool, PostToolUse: { ...ofTool, tool_response: { stdout: 'hello\n', stderr: '' } },
    UserPromptSubmit: { prompt: 'Hello' }, SessionStart: { source: first(matcher, 'startup') }, SessionEnd: { reason: first(matcher, 'other') },
    Stop: { stop_hook_active: false, last_assistant_message: 'Done.' }, SubagentStart: { agent_id: 'trial', agent_type: first(matcher, 'general-purpose') },
    SubagentStop: { stop_hook_active: false, agent_id: 'trial', agent_type: first(matcher, 'general-purpose'), last_assistant_message: 'Done.' },
    PreCompact: { trigger: first(matcher, 'manual'), custom_instructions: '' }, PostCompact: { trigger: first(matcher, 'manual') }, Notification: { message: 'Permission needed', notification_type: first(matcher, 'permission_prompt') },
  };
  return JSON.stringify({ session_id: 'trial', transcript_path: '/dev/null', permission_mode: 'default', hook_event_name: event, ...more[event] }, null, 2);
}
