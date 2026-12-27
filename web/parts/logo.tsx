import { AgentsSchema } from '../../protocol/services.ts';
import { useAnswer } from '../live/answers.ts';
import { logos } from './logos/index.ts';
import './logo.css';

/** An agent's own mark, by adapter id: its maker's own, else the one its card brings, else its first letter. */
export function Logo({ of, size }: { of: string; size?: number }) {
  const known = logos[of];
  if (!known) return <OtherLogo of={of} size={size} />;
  const { name, day, night = day, fit, tint } = known;
  const files = { '--day': `url("${day}")`, '--night': `url("${night}")`, '--fit': `${fit}%` };
  return <span className="logo" data-of={of} data-tint={tint} role="img" aria-label={name} style={{ ...sized(size), ...files }} />;
}

const sized = (size: number | undefined) => (size === undefined ? undefined : { width: size, height: size });

/** Only for these is the core asked. Never something that looks like a mark in the place of one that is not there. */
function OtherLogo({ of, size }: { of: string; size?: number }) {
  const { value } = useAnswer(AgentsSchema, '/api/agents');
  const { label = of, mark } = value?.agents.find(({ id }) => id === of) ?? {};
  if (!mark) return <span className="logo" role="img" aria-label={label} style={sized(size)}>{label.charAt(0).toUpperCase()}</span>;
  return (
    <svg className="logo" viewBox={`0 0 ${mark.box} ${mark.box}`} role="img" aria-label={label} style={sized(size)}>
      <path fillRule="evenodd" clipRule="evenodd" d={mark.path} fill={mark.colour} />
    </svg>
  );
}
