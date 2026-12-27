import type { z } from 'zod';

type Issue = z.core.$ZodIssue;

/** What a person calls the fields they fill in. Any other is said by its own name, which is the person's for a variable, and an agent's for a card. */
const fields: Record<string, string> = {
  name: 'The name', command: 'The command', shortcut: 'The key of the keyboard', address: 'The address', url: 'The address', folder: 'The folder', path: 'The path', title: 'The title', text: 'The text',
};

function fieldOf(path: PropertyKey[]): string {
  if (path.length === 0) return 'What was sent';
  if (path[0] === 'set' && path.length > 1) return path.slice(1).join('.');
  return (!path.some((step) => typeof step === 'number') && fields[String(path.at(-1))]) || path.join('.');
}

/** One thing that is wrong, in English, as all of the core speaks. The sentences stand in `words/en.json` under `fault`, and `said.ts` finds them there. */
export function faultOf(issue: Issue): string {
  // One a schema of ours wrote itself.
  if (!/^(?:Invalid|Too (?:big|small)|Unrecognized)\b/.test(issue.message)) return issue.message;
  const field = fieldOf(issue.path);
  if (issue.code === 'too_big') return issue.origin === 'string' ? `${field}: too long, at most ${issue.maximum} characters fit.` : `${field}: at most ${issue.maximum} is possible.`;
  if (issue.code === 'too_small') {
    if (issue.origin !== 'string') return `${field}: at least ${issue.minimum} is needed.`;
    return Number(issue.minimum) === 1 ? `${field}: nothing is written here yet.` : `${field}: too short, at least ${issue.minimum} characters are wanted.`;
  }
  if (issue.code === 'unrecognized_keys') return `${fieldOf([...issue.path, issue.keys[0]!])}: CinderTrack does not know this here.`;
  if (issue.code === 'invalid_value') return `${field}: it has to be one of these: ${issue.values.map(String).join(', ')}.`;
  if (issue.code === 'invalid_format') return issue.format === 'url' ? `${field}: a whole address is wanted, such as https://example.com.` : `${field}: it is not written the way it has to be.`;
  if (issue.code === 'invalid_type') {
    if (/received undefined$/.test(issue.message)) return `${field}: this is missing.`;
    if (issue.expected === 'int') return `${field}: a whole number is wanted.`;
    if (issue.expected === 'number') return `${field}: a number is wanted.`;
    if (issue.expected === 'string') return `${field}: text is wanted.`;
  }
  return `${field}: this cannot be used here.`;
}

/** Everything that is wrong with what does not fit a schema, a sentence for each: no person reads the words of the schema itself. */
export const faultsIn = (error: z.ZodError): string[] => error.issues.map(faultOf);
