import type { Readable, Writable } from 'node:stream';

/** A request of the server to us. Its id is the server's own count and may equal one of ours. */
export interface Request {
  id: string | number;
  method: string;
  params: unknown;
}

export interface Rpc {
  request(method: string, params: unknown, limitMs?: number): Promise<unknown>;
  tell(method: string, params?: unknown): void;
  answer(id: Request['id'], result: unknown): void;
  refuse(id: Request['id'], code: number, message: string): void;
  /** The other side is gone: everything that waits is refused with this. */
  end(why: Error): void;
}

export class RpcError extends Error {
  code: number;
  constructor(code: number, message: string) {
    super(message);
    this.code = code;
  }
}

/** JSON-RPC as `codex app-server` speaks it: one object a line, without the field `jsonrpc`. */
export function openRpc(
  streams: { input: Writable; output: Readable },
  hear: { asked(request: Request): void; news(method: string, params: unknown): void },
): Rpc {
  const waiting = new Map<number, { resolve(result: unknown): void; reject(error: Error): void; timer: NodeJS.Timeout }>();
  let count = 0;
  let over: Error | null = null;

  const write = (message: object) => {
    if (!over) streams.input.write(`${JSON.stringify(message)}\n`);
  };
  const settle = (id: unknown, message: { result?: unknown; error?: { code?: number; message?: string } }) => {
    const waits = waiting.get(id as number);
    if (!waits) return;
    waiting.delete(id as number);
    clearTimeout(waits.timer);
    if (message.error) waits.reject(new RpcError(message.error.code ?? 0, message.error.message ?? 'Codex refused without a reason'));
    else waits.resolve(message.result);
  };
  const read = (line: string) => {
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      return;
    }
    if (!message || typeof message !== 'object') return;
    if (typeof message.method === 'string') {
      if (message.id === undefined) hear.news(message.method, message.params);
      else hear.asked(message);
    } else if (message.id !== undefined) settle(message.id, message);
  };

  // Not `node:readline`: it also ends a line at U+2028, which may stand unescaped inside JSON.
  let pieces: string[] = [];
  streams.output.setEncoding('utf8').on('data', (piece: string) => {
    const lines = piece.split('\n');
    pieces.push(lines[0]!);
    for (const next of lines.slice(1)) {
      read(pieces.join(''));
      pieces = [next];
    }
  });
  // A write into a process that has just died; its end is told by the process itself.
  streams.input.on('error', () => {});

  return {
    request: (method, params, limitMs = 30_000) =>
      new Promise((resolve, reject) => {
        if (over) return reject(over);
        const id = ++count;
        const timer = setTimeout(() => {
          waiting.delete(id);
          reject(new Error(`Codex did not answer ${method} within ${limitMs / 1_000} s`));
        }, limitMs);
        waiting.set(id, { resolve, reject, timer });
        write({ id, method, params });
      }),
    tell: (method, params) => write({ method, params }),
    answer: (id, result) => write({ id, result }),
    refuse: (id, code, message) => write({ id, error: { code, message } }),
    end(why) {
      if (over) return;
      over = why;
      for (const { reject, timer } of waiting.values()) {
        clearTimeout(timer);
        reject(why);
      }
      waiting.clear();
    },
  };
}
