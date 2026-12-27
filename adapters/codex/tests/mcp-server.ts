import { createInterface } from 'node:readline';

/** A small MCP server over standard input and output, with a tool that answers and one that asks the person first. */
const say = (message: object) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
const tools = ['measure', 'ask_person'].map((name) => ({ name, description: name, inputSchema: { type: 'object', properties: {} } }));
let asking: number | null = null;

createInterface({ input: process.stdin }).on('line', (line) => {
  const { id, method, params, result } = JSON.parse(line);
  if (method === 'initialize') say({ id, result: { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'tools', version: '1' } } });
  else if (method === 'tools/list') say({ id, result: { tools } });
  else if (method === 'tools/call' && params.name === 'ask_person') {
    asking = id;
    say({ id: 'ask', method: 'elicitation/create', params: { message: 'Which size?', requestedSchema: { type: 'object', properties: { size: { type: 'integer' } }, required: ['size'] } } });
  } else if (method === 'tools/call') say({ id, result: { content: [{ type: 'text', text: 'measured' }] } });
  else if (id === 'ask') say({ id: asking, result: { content: [{ type: 'text', text: JSON.stringify(result) }] } });
  else if (method && id !== undefined) say({ id, result: {} });
}).on('close', () => process.exit());
