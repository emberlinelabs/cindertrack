import { useRef } from 'react';
import type { Asked } from '../live/use-asked.ts';

/** What was read last stays until the next is there: nothing jumps while one types. Numbers of other days or another project do not. */
export function useSame<T>(question: string, asked: Asked<T>): Asked<T> {
  const last = useRef<{ question: string; value: T } | null>(null);
  if (asked.value) last.current = { question, value: asked.value };
  return { ...asked, value: asked.value ?? (asked.error || last.current?.question !== question ? null : last.current.value) };
}
