import { closeSync, existsSync, fstatSync, openSync, readFileSync, readSync, statSync } from 'node:fs';
import path from 'node:path';

import { fieldsOf } from '../profile.ts';

/** A step of a conversation, as Antigravity logs it when the step is over (https://antigravity.google/docs/hooks, `transcriptPath`). */
export interface Line {
  step_index: number;
  type: string;
  source: string;
  status: string;
  content?: string;
  thinking?: string;
  error?: string;
  exit_code?: number;
  input_tokens?: number;
  cache_read_tokens?: number;
  output_tokens?: number;
  truncated_fields?: string[];
}

const parse = (text: string): Line[] => {
  try {
    const line = fieldsOf(JSON.parse(text));
    return typeof line.step_index === 'number' && typeof line.type === 'string' ? [line as unknown as Line] : [];
  } catch {
    return [];
  }
};

/** Reads on from where the log ends now. */
export function transcriptOf(file: string) {
  let at = statSync(file, { throwIfNoEntry: false })?.size ?? 0;
  let rest = Buffer.alloc(0);

  /** Long texts are cut there. The log beside it has them whole (https://antigravity.google/docs/changelog, `transcript_full.jsonl`). */
  function whole(line: Line): Line {
    if (!line.truncated_fields?.length) return line;
    const full = path.join(path.dirname(file), 'transcript_full.jsonl');
    const start = `{"step_index":${line.step_index},`;
    const found = existsSync(full) ? readFileSync(full, 'utf8').split('\n').findLast((text) => text.startsWith(start)) : undefined;
    return (found && parse(found)[0]) || line;
  }

  return {
    /** What has come since. A line that is just being written comes the next time. */
    read(): Line[] {
      if ((statSync(file, { throwIfNoEntry: false })?.size ?? 0) <= at) return [];
      const handle = openSync(file, 'r');
      try {
        const more = Buffer.alloc(fstatSync(handle).size - at);
        at += readSync(handle, more, 0, more.length, at);
        rest = Buffer.concat([rest, more]);
      } finally {
        closeSync(handle);
      }
      const end = rest.lastIndexOf('\n') + 1;
      const lines = rest.subarray(0, end).toString().split('\n');
      rest = rest.subarray(end);
      return lines.flatMap(parse).map(whole);
    },
  };
}
