/**
 * An extension for Pi and OMP, loaded with `-e` where the project lies on another computer. There the agent has no shell in which to call our tools as a command, so the model is given
 * them as tools of its own. It runs inside the agent and imports nothing.
 */

interface Said { content: { type: string; text?: string }[]; isError?: boolean }
interface Offered { name: string; description?: string; inputSchema: object }
interface Pi {
  registerTool(tool: { name: string; label: string; description: string; parameters: object; execute(id: string, input: unknown, signal?: AbortSignal): Promise<{ content: Said['content']; details: object }> }): void;
}

export default async function hands(pi: Pi): Promise<void> {
  const { CINDERTRACK_TOOLS: address, CINDERTRACK_TOKEN: token } = process.env;
  let count = 0;
  async function ask<T>(method: string, params: object, signal?: AbortSignal): Promise<T> {
    const answer = await fetch(address!, {
      method: 'POST', signal: signal ?? null, body: JSON.stringify({ jsonrpc: '2.0', id: ++count, method, params }),
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    });
    // A call that takes long comes as events, of which the last one is the answer.
    const lines = (await answer.text()).split('\n').map((line) => line.replace(/^data: ?/, '')).filter((line) => line.startsWith('{'));
    const { result, error } = JSON.parse(lines.at(-1) ?? '{"error":{"message":"CinderTrack did not answer."}}');
    if (error) throw new Error(error.message);
    return result;
  }
  const { tools } = await ask<{ tools: Offered[] }>('tools/list', {});
  for (const { name, description = name, inputSchema } of tools) {
    pi.registerTool({
      name, label: name, description, parameters: inputSchema,
      async execute(_id, input, signal) {
        const { content, isError } = await ask<Said>('tools/call', { name, arguments: input }, signal);
        if (isError) throw new Error(content.map(({ text }) => text ?? '').join('\n'));
        return { content, details: {} };
      },
    });
  }
}
