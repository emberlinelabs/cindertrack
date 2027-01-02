import { Fragment } from 'react';
import { t } from '../words/words.ts';
import { Button } from './button.tsx';
import { Menu } from './menu.tsx';
import './breadcrumb.css';

/** Without `onPress` it is where one is. */
interface Crumb { label: string; onPress?: (() => void) | undefined }

/** The way from the top to where one is, each step a press. More than `most`, and those in the middle stand behind "…". */
export function Breadcrumb({ steps, most = 4 }: { steps: Crumb[]; most?: number }) {
  const folded = steps.length > most ? steps.slice(1, steps.length - most + 2) : [];
  const shown = folded.length > 0 ? [steps[0]!, null, ...steps.slice(steps.length - most + 2)] : steps;
  return (
    <nav className="breadcrumb" aria-label={t('parts.way')}>
      <ol>
        {shown.map((step, at) => (
          <Fragment key={at}>
            {at > 0 && <li role="presentation">/</li>}
            <li>
              {step === null ? <Menu button={<Button kind="bare" label="…" name={t('parts.wayMore')} />} items={folded.map(({ label, onPress }) => ({ label, onPress }))} />
                : step.onPress ? <button type="button" title={step.label} onClick={step.onPress}><bdi>{step.label}</bdi></button>
                : <b aria-current="location" title={step.label}><bdi>{step.label}</bdi></b>}
            </li>
          </Fragment>
        ))}
      </ol>
    </nav>
  );
}

/** The steps of a path; `home` is said as "~". `go` gets the path up to that step. */
export function crumbsOf(path: string, go: (path: string) => void, home?: string): Crumb[] {
  const isHome = home !== undefined && (path === home || path.startsWith(`${home}/`));
  const rest = isHome ? path.slice(home.length) : path;
  const sign = rest.includes('\\') ? '\\' : '/';
  const names = rest.split(sign).filter(Boolean);
  // A path of the whole computer begins with its sign, one in a project or on a drive does not.
  const root = isHome ? home : path.startsWith(sign) ? '' : null;
  // "C:" alone is not the top of that drive but the folder one was last in there.
  const wayTo = (count: number) => [...(root === null ? [] : [root]), ...names.slice(0, count), ...(count === 1 && names[0]!.endsWith(':') ? [''] : [])].join(sign);
  return [
    ...(root === null ? [] : [{ label: isHome ? '~' : sign, onPress: () => go(isHome ? home : sign) }]),
    ...names.map((label, at) => ({ label, onPress: () => go(wayTo(at + 1)) })),
  ];
}
