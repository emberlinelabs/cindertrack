/**
 * An extension for Pi, loaded with `-e` for our processes only. Pi asks nobody before it acts; this asks before every tool, and who is
 * asked (`open.ts`) lets most of them go by the mode of the chat. It runs inside Pi and imports nothing.
 */

/** Also a command of Pi: that Pi lists it proves that the gate is there. What follows it is kept in the chat's file, unseen by the model. */
export const gateName = 'cindertrack-gate';
export const refusal = 'The person refused this. Do not try it another way; ask what they want instead.';

interface Context {
  hasUI: boolean;
  signal: AbortSignal | undefined;
  isProjectTrusted(): boolean;
  ui: { confirm(title: string, message: string, options: { signal?: AbortSignal }): Promise<boolean>; setStatus(key: string, text: string): void };
}
interface Pi {
  registerCommand(name: string, command: { description: string; handler: (words: string) => Promise<void> }): void;
  appendEntry(name: string, data: unknown): void;
  on(event: 'session_start', handler: (event: unknown, context: Context) => void): void;
  on(event: 'tool_call', handler: (event: { toolCallId: string; toolName: string; input: unknown }, context: Context) => Promise<object | undefined>): void;
}

/** What we send is; a person may type the command too. */
function isJson(words: string): boolean {
  try {
    return JSON.parse(words) !== undefined;
  } catch {
    return false;
  }
}

export default function gate(pi: Pi): void {
  pi.registerCommand(gateName, { description: 'CinderTrack asks before a tool runs', handler: async (words) => { if (isJson(words)) pi.appendEntry(gateName, JSON.parse(words)); } });
  pi.on('session_start', (_event, context) => context.ui.setStatus(gateName, context.isProjectTrusted() ? 'trusted' : 'untrusted'));
  pi.on('tool_call', async ({ toolCallId, toolName, input }, context) => {
    // Without the signal of the turn an open question would keep a stop waiting.
    const goes = context.hasUI && (await context.ui.confirm(gateName, JSON.stringify({ toolCallId, toolName, input }), { signal: context.signal }));
    return goes === true ? undefined : { block: true, reason: refusal };
  });
}
