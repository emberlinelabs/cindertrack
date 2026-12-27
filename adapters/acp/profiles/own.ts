import { trouble, type Profile } from '../profile.ts';
import { unknownYet } from './base.ts';

/** An agent the person names by its command line alone, as it stands in the settings. */
export interface OwnAgent {
  /** Short, for its id: `acp:<name>`. */
  name: string;
  label?: string;
  /** Such as `my-agent --acp "a word"`. No shell reads it. */
  command: string;
}

export function ownProfile({ name, label, command }: OwnAgent): Profile {
  if (!/^[a-z0-9][a-z0-9-]{0,31}$/.test(name)) throw trouble('bad-agent', `"${name}" is no short name: small letters, digits and "-" only.`);
  const [program, ...words] = (command.match(/(?:[^\s"']|"[^"]*"|'[^']*')+/g) ?? []).map((word) => word.replace(/"([^"]*)"|'([^']*)'/g, '$1$2'));
  if (!program) throw trouble('bad-agent', `The agent "${name}" has no command.`);
  return {
    ...unknownYet,
    id: `acp:${name}`,
    label: label || name,
    commands: [[program, ...words]],
    home: '',
    hands: true,
    outside: true,
    background(call) {
      const [terminal] = call.terminals;
      return terminal && (call.input.run_in_background === true || call.input.background === true) ? { id: terminal, kind: 'command' } : null;
    },
  };
}
