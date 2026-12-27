import { Button } from '../parts/button.tsx';
import { Menu } from '../parts/menu.tsx';

/** What is chosen, on a button that opens the others. */
export function PickOne<T extends string>({ name, value, options, none = '', onChange }: { name: string; value: T; options: { value: T; label: string }[]; none?: string; onChange: (value: T) => void }) {
  return (
    <Menu
      button={<Button opens label={options.find((one) => one.value === value)?.label ?? none} hint={name} />} find={options.length > 10}
      items={options.map((one) => ({ label: one.label, on: one.value === value, onPress: () => onChange(one.value) }))}
    />
  );
}
