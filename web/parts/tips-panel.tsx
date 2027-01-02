import { Check } from 'lucide-react';
import { Button } from './button.tsx';
import { Card } from './card.tsx';
import './tips-panel.css';

export interface Hint { id: string; name: string; text: string; act: string; isDone?: boolean }

/** A few things worth knowing, each with one act that shows it. `count`: how many were tried, in words. */
export function TipsPanel({ name, count, tips, onAct }: { name: string; count: string; tips: Hint[]; onAct: (id: string) => void | Promise<void> }) {
  return (
    <Card name={name} aside={<span>{count}</span>}>
      <ul className="tips-panel">
        {tips.map(({ id, name: its, text, act, isDone }) => (
          <li key={id} data-done={isDone || undefined}><b>{isDone && <Check className="small" aria-hidden="true" />}{its}</b><p>{text}</p><Button label={act} name={`${act}: ${its}`} onPress={() => onAct(id)} /></li>
        ))}
      </ul>
    </Card>
  );
}
