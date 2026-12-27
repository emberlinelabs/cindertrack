/** The oldest first, and right behind each those that share a file with it: what clashes is found early, and the rest is not held up by it. */
export function orderOf(goals: { id: string; readyAt: number; files: string[] }[]): string[] {
  const left = goals.toSorted((a, b) => a.readyAt - b.readyAt);
  const order: string[] = [];
  while (left.length > 0) {
    const files = new Set<string>();
    for (let at = 0; at !== -1; at = left.findIndex((one) => one.files.some((file) => files.has(file)))) {
      const [one] = left.splice(at, 1);
      order.push(one!.id);
      for (const file of one!.files) files.add(file);
    }
  }
  return order;
}
