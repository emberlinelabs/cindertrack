import { Button } from '../parts/button.tsx';
import { Menu } from '../parts/menu.tsx';
import { share } from '../words/words.ts';

const steps = [0.005, 0.01, 0.02, 0.03, 0.05, 0.1, 0.2, 0.3, 0.5];

/** The share of the week at which something stops; `none`: what it is called that nothing does. One that was set elsewhere to another share stands among these. */
export function CapMenu({ none, value, onChange }: { none: string; value: number | null; onChange: (value: number | null) => void }) {
  const all = value === null || steps.includes(value) ? steps : [...steps, value].toSorted((a, b) => a - b);
  return (
    <Menu
      button={<Button opens label={value === null ? none : share(value)} />}
      items={[{ label: none, on: value === null, onPress: () => onChange(null) }, 'line', ...all.map((one) => ({ label: share(one), on: one === value, onPress: () => onChange(one) }))]}
    />
  );
}
