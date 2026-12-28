import { ChevronDown } from 'lucide-react';
import type { ReactElement } from 'react';
import { Button, type ButtonProps } from './button.tsx';
import { Menu, type MenuItem } from './menu.tsx';
import './split.css';

/** A button and, at its end, the menu of how it does its act: a choice there presses nothing. `choose`: what is chosen there. */
export function Split({ button, choose, items }: { button: ReactElement<ButtonProps>; choose: string; items: MenuItem[] }) {
  const { kind, off } = button.props;
  return (
    <span className="split">
      {button}
      <Menu button={<Button {...(kind && { kind })} icon={ChevronDown} hint={choose} {...(off && { off })} />} items={items} />
    </span>
  );
}
