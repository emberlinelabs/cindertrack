import type { ReactNode } from 'react';

import { commandIn } from './signs.ts';
import './command-tag.css';

/** Words of a person, and the command they may begin with as a thing. */
export function WithCommand({ text }: { text: string }): ReactNode {
  const command = commandIn(text);
  return command ? <><span className="command-tag" translate="no">{command}</span>{text.slice(command.length)}</> : text;
}
