/** One commit in the graph. Columns count from 0. */
export interface GraphRow {
  /** The column the commit stands in. */
  at: number;
  isMerge: boolean;
  /** Lines that go by without touching it. */
  by: number[];
  /** Columns whose line comes from above and ends here. */
  up: number[];
  /** Columns in which the lines to its parents go on. */
  down: number[];
}

/**
 * Lays commits out in columns, the newest first and each before its parents: a column holds the line to the next commit it leads to, and is free again
 * where that line ends. Null: there is only one line, which needs no picture.
 */
export function graphOf(commits: readonly { id: string; parents: readonly string[] }[]): { rows: GraphRow[]; columns: number } | null {
  /** The commit the line in each column leads to. */
  const lines: (string | null)[] = [];
  const free = () => {
    const found = lines.indexOf(null);
    return found < 0 ? lines.length : found;
  };
  let columns = 0;
  const rows = commits.map(({ id, parents }): GraphRow => {
    const up = lines.flatMap((to, column) => (to === id ? [column] : []));
    const at = up[0] ?? free();
    for (const column of up) lines[column] = null;
    const by = lines.flatMap((to, column) => (to === null ? [] : [column]));
    const down = parents.map((parent, index) => {
      const known = lines.indexOf(parent);
      if (known >= 0) return known;
      const column = index === 0 || lines[at] == null ? at : free();
      lines[column] = parent;
      return column;
    });
    columns = Math.max(columns, at + 1, lines.length);
    return { at, isMerge: parents.length > 1, by, up, down };
  });
  return columns > 1 ? { rows, columns } : null;
}
