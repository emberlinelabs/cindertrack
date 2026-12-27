// Prints what the programs with a card print, by their public documents: `node stand-in.ts <kind> <its own words>`.
import { spawn } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { setImmediate as turn } from 'node:timers/promises';

const [kind = '', ...words] = process.argv.slice(2);
const home = process.env.STAND_IN_HOME!;
if (words.includes('--version') || words[0] === 'version') {
  console.log(`${kind} 1.2.3 (build 7)`);
  process.exit(0);
}
if (words.includes('--signed-in')) process.exit(existsSync(path.join(home, 'signed-out')) ? 1 : 0);
if (words.includes('--models')) {
  console.log('Models:\nhouse/small\nhouse/big\n');
  process.exit(0);
}

const after = (...names: string[]) => {
  const at = words.findIndex((word) => names.includes(word));
  return at < 0 ? undefined : words[at + 1];
};
// `process.stdin` is not touched: that would make the pipe one that is read only when something is there.
const input = after('--message-file') || words.includes('--') ? '' : readFileSync(0, 'utf8');
const whole = after('--message-file') ? readFileSync(after('--message-file')!, 'utf8') : words.includes('--') ? words[words.indexOf('--') + 1]! : input;
appendFileSync(path.join(home, 'noted.jsonl'), `${JSON.stringify({ words, whole, environment: process.env, folder: process.cwd() })}\n`);
const message = whole.split('\n\n').at(-1)!;

const sessions = path.join(home, 'sessions');
mkdirSync(sessions, { recursive: true });
const wanted = after('--resume', '--session', '--session-id', 'continue');
const isKnown = wanted !== undefined && existsSync(path.join(sessions, wanted));
if (wanted !== undefined && !isKnown && kind !== 'kimi') {
  console.error(`Error: no conversation found with session ID: ${wanted}`);
  process.exit(1);
}
const forked = after('--fork');
const session = wanted ?? `s-${crypto.randomUUID()}`;
if (forked === undefined || existsSync(path.join(sessions, forked))) writeFileSync(path.join(sessions, session), '');

const print = (value: unknown) => process.stdout.write(`${typeof value === 'string' ? value : JSON.stringify(value)}\n`);
/** In pieces that cut letters in two. */
const inPieces = async (value: unknown) => {
  const bytes = Buffer.from(`${typeof value === 'string' ? value : JSON.stringify(value)}\n`);
  for (let at = 0; at < bytes.length; at += 7) {
    process.stdout.write(bytes.subarray(at, at + 7));
    await turn();
  }
};
const usage = { input_tokens: 10, cache_creation_input_tokens: 5, cache_read_input_tokens: 20, output_tokens: 3 };
const content = (type: 'assistant' | 'user', ...parts: object[]) =>
  ({ type, message: { type: 'message', role: type, content: parts, ...(type === 'assistant' && { usage }) }, parent_tool_use_id: null, session_id: session });

interface Voice {
  begin(): void;
  say(text: string): Promise<void>;
  call(id: string, name: string, input: object): void;
  result(id: string, text: string, failed?: boolean): void;
  end(): void;
  fail(text: string): void;
  shell: string;
}
const likeClaude = (first: string, shell: string): Voice => ({
  shell,
  begin: () => print({ type: 'system', subtype: first, session_id: session, model: 'house/small', tools: [] }),
  say: (text) => inPieces(content('assistant', { type: 'text', text })),
  call: (id, name, given) => print(content('assistant', { type: 'tool_use', id, name, input: given })),
  result: (id, text, failed = false) => print(content('user', { type: 'tool_result', tool_use_id: id, content: text, is_error: failed })),
  end: () => print({ type: 'result', subtype: 'success', is_error: false, session_id: session, result: 'done', usage }),
  fail: (text) => print({ type: 'result', subtype: 'error_during_execution', is_error: true, session_id: session, error: text, result: text }),
});
const plain = (before: string[], behind: string[]): Voice => ({
  shell: 'shell', begin: () => before.forEach(print), say: inPieces, call() {}, result() {}, end: () => behind.forEach(print), fail: (text) => void console.error(text),
});
const voices: Record<string, () => Voice> = {
  amp: () => likeClaude('init', 'Bash'),
  qwen: () => likeClaude('session_start', 'run_shell_command'),
  gemini: () => ({
    shell: 'run_shell_command',
    begin() {
      print({ type: 'init', timestamp: 'now', session_id: session, model: 'house/small' });
      print({ type: 'message', role: 'user', content: message });
    },
    async say(text) {
      for (const letter of [...text]) await inPieces({ type: 'message', role: 'assistant', content: letter, delta: true });
    },
    call: (id, name, parameters) => print({ type: 'tool_use', tool_name: name, tool_id: id, parameters }),
    result: (id, output, failed) => print({ type: 'tool_result', tool_id: id, status: failed ? 'error' : 'success', output }),
    end: () => print({ type: 'result', status: 'success', stats: { total_tokens: 13, input_tokens: 10, output_tokens: 3 } }),
    fail: (text) => print({ type: 'result', status: 'error', error: { type: 'ApiError', message: text } }),
  }),
  kimi: () => ({
    shell: 'Shell',
    begin() {},
    say: (text) => inPieces({ role: 'assistant', content: text }),
    call: (id, name, given) => print({ role: 'assistant', content: '', tool_calls: [{ type: 'function', id, function: { name, arguments: JSON.stringify(given) } }] }),
    result: (id, text) => print({ role: 'tool', tool_call_id: id, content: text }),
    end() {},
    fail: (text) => void console.error(text),
  }),
  droid: () => ({
    shell: 'Execute',
    begin: () => print({ type: 'system', subtype: 'init', cwd: process.cwd(), session_id: session, model: 'house/small' }),
    say: (text) => inPieces({ type: 'message', role: 'assistant', id: 'm', text }),
    call: (id, toolName, parameters) => print({ type: 'tool_call', id, toolName, parameters }),
    result: (id, value, isError = false) => print({ type: 'tool_result', id, value, isError }),
    end: () => print({ type: 'completion', finalText: 'done', session_id: session, usage }),
    fail: (text) => print({ type: 'error', message: text }),
  }),
  aider: () => plain(['Aider v0.86.1', 'Main model: house/small with diff edit format', 'Git repo: none', 'Repo-map: disabled', ''], ['', 'Tokens: 2.3k sent, 11 received.']),
  continue: () => plain([], []),
};

const voice = voices[kind]!();
const says = 'Crêpes, 🌧️ then crème';
const never = () => new Promise<never>(() => setInterval(() => {}, 1_000));
voice.begin();
switch (message) {
  case 'act':
    voice.call('call-1', voice.shell, { command: 'ls' });
    voice.result('call-1', 'a.txt');
    await voice.say('Two files.');
    break;
  case 'hang':
    if (kind === 'aider' || kind === 'continue') print('Working on it');
    voice.call('call-1', voice.shell, { command: 'sleep 1000' });
    spawn('sleep', ['1000'], { stdio: 'ignore' });
    await never();
    break;
  case 'unknown':
    voice.call('call-1', 'teleport', { to: 'Zürich' });
    voice.result('call-1', 'there');
    break;
  case 'fails':
    voice.fail('The model is not there');
    process.exit(1);
  case 'signed-out':
    console.error('You are not logged in.');
    process.exit(1);
  case 'says-nothing':
    process.exit(0);
  case 'odd':
    // Two events in one line, colours, words between the lines, a line nobody knows, and one without its end.
    print(`\u001B[32m${JSON.stringify(content('assistant', { type: 'text', text: 'One' }))}\u001B[0m${JSON.stringify(content('assistant', { type: 'text', text: 'Two' }))}`);
    print('warning: something about {braces}');
    print('and more');
    print({ type: 'weather', sky: 'grey' });
    print(content('assistant', { type: 'hologram', of: 'a cat' }));
    print({ type: 'plan', entries: 'not a list' });
    process.stdout.write('{"type":"assistant","message":');
    break;
  case 'huge':
    voice.call('call-1', voice.shell, { command: 'cat big' });
    voice.result('call-1', 'x'.repeat(10 * 1024 * 1024));
    print({ type: 'strange', data: 'y'.repeat(10 * 1024 * 1024) });
    await voice.say('Read.');
    break;
  case 'asks':
    process.stdout.write('Add .aider* to .gitignore (recommended)? (Y)es/(N)o [Yes]: ');
    await never();
    break;
  case 'stays':
    await voice.say(says);
    voice.end();
    await never();
    break;
  case 'bar':
    process.stdout.write('10%\r50%\r\u001B[1m100%\u001B[0m\nReady\n\n\nBye\n\n');
    break;
  default:
    await voice.say(says);
}
voice.end();
