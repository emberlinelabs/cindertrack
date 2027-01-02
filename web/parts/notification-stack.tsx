import { X } from 'lucide-react';
import type { ReactNode } from 'react';
import { t } from '../words/words.ts';
import { Badge } from './badge.tsx';
import { Behind } from './behind.tsx';
import { Button } from './button.tsx';
import { Card } from './card.tsx';
import './notification-stack.css';

export interface Notification { id: string; badge?: string; name: string; text?: ReactNode; act?: ReactNode }

/** Several that came one after the other: the first is read, and the next comes up once it is put away. */
export function NotificationStack({ notices, onClose }: { notices: Notification[]; onClose: (id: string) => void }) {
  const [front] = notices;
  if (!front) return null;
  return (
    <div className="notification-stack" role="status">
      <Behind count={notices.length - 1} />
      <Card key={front.id} name={<>{front.badge && <><Badge>{front.badge}</Badge> </>}{front.name}</>} note={front.text} aside={<Button icon={X} hint={t('frame.close')} onPress={() => onClose(front.id)} />} foot={front.act} />
    </div>
  );
}
