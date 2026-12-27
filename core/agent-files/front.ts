import { frontOf } from '../skills/choose.ts';

/** The few lines of YAML at the top of a skill or a helper. */

/** Plain where YAML takes it for the same text, else in quotes. What JSON writes is YAML too. */
const scalar = (value: string) => (/^[A-Za-z][\w ./()+-]*(?<! )$/.test(value) && !/^(?:true|false|yes|no|on|off|null|y|n)$/i.test(value) ? value : JSON.stringify(value));

export function writeFront(fields: Record<string, string>, words: string): string {
  const lines = Object.entries(fields).map(([name, value]) => `${name}: ${scalar(value)}`);
  return `---\n${lines.join('\n')}\n---\n\n${words.trim()}\n`;
}

/** Changes one field and leaves every other line as it is. Null takes it away. */
export function putFront(text: string, name: string, value: string | null): string {
  const written = value === null ? '' : `${name}: ${value}\n`;
  const [head] = /^---\n(?:[^]*?\n)?---(?=\n|$)/.exec(text) ?? [];
  if (!head) return value === null ? text : `---\n${written}---\n${text}`;
  // The lines below that stand further in belong to it.
  const field = new RegExp(`^${name}:.*\\n(?:[ \\t]+.*\\n)*`, 'm');
  const next = field.test(head) ? head.replace(field, () => written) : `${head.slice(0, -3)}${written}---`;
  return next + text.slice(head.length);
}

export { frontOf };
