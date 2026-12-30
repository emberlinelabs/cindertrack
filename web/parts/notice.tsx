import { CircleAlert, Info, X, type LucideIcon } from 'lucide-react';
import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { t } from '../words/words.ts';
import { Button } from './button.tsx';
import './notice.css';

interface NoticeProps {
  level: 'info' | 'trouble';
  onClose?: () => void;
  /** What it is about, in a line of its own; then what is under it is the smaller second line. */
  name?: string;
  /** What one can do about it. */
  answers?: ReactNode;
  icon?: LucideIcon | ReactElement;
  children?: ReactNode;
}

/** What the app itself has to say, where it matters: what failed, what was kept, the way on. */
export function Notice({ level, onClose, name, answers, icon, children }: NoticeProps) {
  const Icon = icon ?? (level === 'trouble' ? CircleAlert : Info);
  return (
    <div className="notice" data-level={level} data-named={name ? '' : undefined} data-closes={onClose ? '' : undefined} role={level === 'trouble' ? 'alert' : 'status'}>
      {isValidElement(Icon) ? Icon : <Icon />}
      <div>{name && <b>{name}</b>}{children}</div>
      {answers && <span className="answers">{answers}</span>}
      {onClose && <Button icon={X} hint={t('frame.close')} onPress={onClose} />}
    </div>
  );
}
