import path from 'node:path';

import type { Act, FileChange, Output } from '../../protocol/events.ts';
import { withWhole } from '../whole.ts';

export const limit = 64 * 1024;

export type Fields = Record<string, unknown>;

export const isFields = (value: unknown): value is Fields => typeof value === 'object' && value !== null && !Array.isArray(value);
const string = (value: unknown) => (typeof value === 'string' ? value : undefined);
const number = (value: unknown) => (typeof value === 'number' ? value : undefined);
/** Leaves out what is not there: the protocol knows no `undefined`. */
const given = <T extends object>(fields: T): T => Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined)) as T;

const linesOf = (text: string) => (text ? text.replace(/\n$/, '').split('\n') : []);

type Patch = Array<{ oldStart: number; oldLines: number; newStart: number; newLines: number; lines: string[] }>;

function asDiff(patch: Patch): Pick<FileChange, 'diff' | 'added' | 'removed'> {
  const diff = patch.map((hunk) => [`@@ -${hunk.oldStart},${hunk.oldLines} +${hunk.newStart},${hunk.newLines} @@`, ...hunk.lines].join('\n')).join('\n');
  const lines = patch.flatMap((hunk) => hunk.lines);
  const count = (sign: string) => lines.filter((line) => line.startsWith(sign)).length;
  return { diff: cutEnd(diff, limit), added: count('+'), removed: count('-') };
}

/** Before a change is made nobody knows its place in the file: its lines count from 1 until the result tells. */
function planned(before: string, after: string): Pick<FileChange, 'diff' | 'added' | 'removed'> {
  const [old, now] = [linesOf(before), linesOf(after)];
  const lines = [...old.map((line) => `-${line}`), ...now.map((line) => `+${line}`)];
  return asDiff([{ oldStart: old.length ? 1 : 0, oldLines: old.length, newStart: now.length ? 1 : 0, newLines: now.length, lines }]);
}

/** What a tool call means to a person. */
export function actOf(name: string, input: unknown): Act {
  const fields = isFields(input) ? input : {};
  const file = string(fields.file_path) ?? string(fields.notebook_path);
  const command = string(fields.command);
  switch (name) {
    case 'Bash':
    case 'PowerShell':
      if (command !== undefined) return given({ kind: 'run', command, note: string(fields.description) });
      break;
    case 'Read': {
      const from = number(fields.offset);
      const lines = number(fields.limit);
      if (file) return given({ kind: 'read', path: file, from, to: lines === undefined ? undefined : (from ?? 1) + lines - 1 });
      break;
    }
    case 'Edit':
      if (file) return { kind: 'change', files: [{ path: file, how: 'edit', ...planned(string(fields.old_string) ?? '', string(fields.new_string) ?? '') }] };
      break;
    case 'Write':
      if (file) return { kind: 'change', files: [{ path: file, how: 'new', ...planned('', string(fields.content) ?? '') }] };
      break;
    case 'NotebookEdit':
      if (file) return { kind: 'change', files: [{ path: file, how: 'edit', ...planned('', string(fields.new_source) ?? '') }] };
      break;
    case 'Grep':
    case 'Glob':
    case 'WebSearch': {
      const query = string(fields.pattern) ?? string(fields.query);
      if (query !== undefined) return given({ kind: 'search', query, where: string(fields.path) });
      break;
    }
    case 'WebFetch':
      if (string(fields.url)) return { kind: 'fetch', address: string(fields.url)! };
      break;
    case 'Agent':
    case 'Task':
      if (string(fields.description)) {
        const { description, prompt, subagent_type, model, effort } = fields;
        return given({ kind: 'helper', title: string(description)!, wish: string(prompt), agent: string(subagent_type), model: string(model), effort: string(effort) });
      }
  }
  return { kind: 'other', name, input: input ?? {} };
}

/** The act as its result tells it: where a change really went, and whether the file was new. */
export function changedAct(act: Act, result: unknown): Act {
  const file = act.kind === 'change' && act.files[0];
  if (!file || !isFields(result)) return act;
  const patch = Array.isArray(result.structuredPatch) ? (result.structuredPatch as Patch) : [];
  const how = result.type === 'update' ? 'edit' : file.how;
  return { kind: 'change', files: [{ ...file, how, ...(patch.length > 0 && asDiff(patch)) }] };
}

function cutEnd(text: string, most: number): string {
  if (text.length <= most) return text;
  // Half of a letter that takes two places would become a wrong sign.
  return text.slice(0, text.slice(0, most).isWellFormed() ? most : most - 1);
}

function cutMiddle(text: string): Pick<Output, 'text' | 'cut'> {
  if (text.length <= limit) return { text };
  const head = cutEnd(text, limit / 2);
  const tail = text.slice(-limit / 2);
  const whole = tail.isWellFormed() ? tail : tail.slice(1);
  return { text: `${head}\n…\n${whole}`, cut: text.length - head.length - whole.length };
}

type Result = { content?: unknown; is_error?: boolean };
const isBlock = (value: unknown): value is Fields & { type: string } => isFields(value) && typeof value.type === 'string';

/** Texts that only say "done" to Claude, about a change a person sees anyway. */
const silent = new Set(['Edit', 'Write', 'NotebookEdit']);

/** `result` is the tool's own output object, `block` what Claude was given of it. */
export function outputOf(name: string, block: Result, result: unknown, input: Fields = {}): Output | undefined {
  if (silent.has(name) && !block.is_error) return undefined;
  const report = isFields(result) && result.status === 'completed' && Array.isArray(result.content) ? result.content : undefined;
  const content = report ?? block.content;
  const blocks = Array.isArray(content) ? content.filter(isBlock) : [{ type: 'text', text: content }];
  const picture = name === 'Read' && isFields(result) && result.type === 'image' && isFields(result.file) ? result.file : undefined;

  const text = blocks
    .map((one) => {
      if (one.type === 'text') return string(one.text) ?? '';
      const source = isFields(one.source) ? one.source : {};
      return picture ? '' : `[${string(source.media_type) ?? one.type}]`;
    })
    .filter(Boolean)
    .join('\n')
    .replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '')
    .replace(/^<tool_use_error>([\s\S]*)<\/tool_use_error>$/, '$1');

  const output: Output = {};
  if (name === 'Bash' || name === 'PowerShell') {
    const code = /^Exit code (\d+)\n?/.exec(text);
    const isBegun = isFields(result) && Boolean(result.backgroundTaskId);
    // Claude gets a note in place of a long output, or of none; a person gets the output itself.
    const own = isFields(result) && !isBegun ? [result.stdout, result.stderr].map(string).filter(Boolean).join('\n') : undefined;
    const printed = own ?? (text === '(Bash completed with no output)' ? '' : text.slice(code?.[0].length ?? 0));
    if (printed) Object.assign(output, withWhole(printed, cutMiddle(printed)));
    if (code) output.exitCode = Number(code[1]);
    else if (!block.is_error && !isBegun) output.exitCode = 0;
  } else if (text) Object.assign(output, withWhole(text, cutMiddle(text)));
  const file = string(input.file_path);
  if (picture && file) {
    output.pictures = [{ name: path.basename(file), mime: string(picture.type) ?? 'image/png', path: file, bytes: number(picture.originalSize) ?? 0 }];
  }
  return Object.keys(output).length > 0 ? output : undefined;
}
