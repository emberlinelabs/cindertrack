import type { LucideIcon } from 'lucide-react';
import { number } from '../words/words.ts';
import { Button } from './button.tsx';
import './reaction-bar.css';

export interface Reaction { id: string; name: string; icon: LucideIcon; count: number; isMine?: boolean }

/** What people did with something, each with how many; a press adds one's own or takes it back. */
export const ReactionBar = ({ name, reactions, onPress }: { name: string; reactions: Reaction[]; onPress: (id: string) => void }) => (
  <div className="reaction-bar" role="group" aria-label={name}>
    {reactions.map(({ id, name: its, icon, count, isMine = false }) => <Button key={id} icon={icon} on={isMine} {...(count > 0 ? { label: number(count), name: `${its}, ${number(count)}` } : { hint: its })} onPress={() => onPress(id)} />)}
  </div>
);
