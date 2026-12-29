import type { ReactNode } from 'react';

import type { Named } from '../../protocol/preset-names.ts';
import { commandIn, mentionsIn } from './signs.ts';
import './command-tag.css';

/** Words of a person, and what they name behind "@" as things. `presets`: those that count. */
export const WithMentions = ({ text, presets = [] }: { text: string; presets?: readonly Named[] | undefined }): ReactNode =>
  mentionsIn(text, presets).map((one, at) => (one.isMention ? <span key={at} className="command-tag" translate="no">{one.text}</span> : one.text));

/** The same, and the command they may begin with. */
export function WithCommand({ text, presets }: { text: string; presets?: readonly Named[] | undefined }): ReactNode {
  const command = commandIn(text);
  return <>{command && <span className="command-tag" translate="no">{command}</span>}<WithMentions text={text.slice(command?.length ?? 0)} presets={presets} /></>;
}
