import type { ComponentProps, ReactElement } from 'react';
import { Button } from './button.tsx';
import { Menu } from './menu.tsx';
import './select.css';

interface Option<T extends string> { value: T; label: string; /** A mark or a logo: it stands before the name in the list, and in the button once it is chosen. */ icon?: ReactElement; about?: string }

/** What is chosen, on a button that opens the others. */
export function PickOne<T extends string>({ name, value, options, none = '', onChange }: { name: string; value: T; options: Option<T>[]; none?: string; onChange: (value: T) => void }) {
  const now = options.find((one) => one.value === value);
  return (
    <Menu
      button={<Button opens icon={now?.icon} label={now?.label ?? none} hint={name} />} find={options.length > 10}
      items={options.map((one) => ({ label: one.label, icon: one.icon, about: one.about, on: one.value === value, onPress: () => onChange(one.value) }))}
    />
  );
}

/** The same in a form that the browser sends and checks: its own list, which looks like a menu where the browser lets it. */
export const FormSelect = (its: ComponentProps<'select'>) => <select {...its} className="form-select" />;
