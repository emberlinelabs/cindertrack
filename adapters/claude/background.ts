import type {
  SDKBackgroundTasksChangedMessage, SDKTaskNotificationMessage, SDKTaskStartedMessage, SDKTaskUpdatedMessage, SessionCronSummary,
} from '@anthropic-ai/claude-agent-sdk';

import type { BackgroundItem } from '../../protocol/events.ts';

type TaskMessage = SDKBackgroundTasksChangedMessage | SDKTaskStartedMessage | SDKTaskUpdatedMessage | SDKTaskNotificationMessage;
type Listed = SDKBackgroundTasksChangedMessage['tasks'][number];

interface Task {
  /** Of one task they sort in the order the runs began. */
  run: string;
  ended: boolean;
  title: string;
  since: number;
  /** The tool call it came from. */
  toolId?: string;
  parent?: string;
}

/** What goes on beside the turns, put together from a list and from single news that come in any order, and of which one may be missing. */
export interface Background {
  tasks: Map<string, Task>;
  list: Listed[];
  /** What will wake Claude at a time of its own. No task tells of it. */
  crons: Array<{ id: string; title: string; since: number }>;
  /** The files Claude gathers in what its commands print, by task. */
  prints: Map<string, string>;
}

export const newBackground = (): Background => ({ tasks: new Map(), list: [], crons: [], prints: new Map() });

const over = new Set(['completed', 'failed', 'stopped', 'killed']);

/** Null: the news is of an earlier run, and late. */
function taskOf(background: Background, id: string, run: string | undefined, now: number): Task | null {
  const known = background.tasks.get(id);
  if (known && run && known.run > run) return null;
  if (known && (!run || known.run === run)) return known;
  const task: Task = { run: run ?? '', ended: false, title: known?.title ?? '', since: now, toolId: known?.toolId, parent: known?.parent };
  background.tasks.set(id, task);
  return task;
}

/** Takes in one piece of news. False: it is late and changed nothing. */
export function takeTask(background: Background, message: TaskMessage, now: number): boolean {
  if (message.subtype === 'background_tasks_changed') {
    background.list = message.tasks.filter((entry) => !entry.ambient);
    for (const entry of background.list) {
      const task = taskOf(background, entry.task_id, entry.run_id, now);
      if (!task) continue;
      task.title = entry.description;
      task.parent ??= entry.parent_task_id;
    }
    return true;
  }
  const task = taskOf(background, message.task_id, message.run_id, now);
  if (!task) return false;
  if (message.subtype === 'task_started') {
    task.title = message.description;
    task.toolId ??= message.tool_use_id;
    task.parent ??= message.parent_task_id;
  } else if (message.subtype === 'task_updated') {
    if (message.patch.status && over.has(message.patch.status)) task.ended = true;
  } else {
    task.ended = true;
    task.toolId ??= message.tool_use_id;
  }
  return true;
}

export function takeCrons(background: Background, crons: readonly SessionCronSummary[], now: number): void {
  const since = new Map(background.crons.map((cron) => [cron.id, cron.since]));
  background.crons = crons.map((cron) => ({ id: `cron-${cron.id}`, title: cron.prompt, since: since.get(`cron-${cron.id}`) ?? now }));
}

const kinds: Record<string, BackgroundItem['kind']> = { local_bash: 'command', local_agent: 'helper' };

/** What a person is shown: work that has not ended. A helper of a helper stands within that one; what else a helper began is shown once that helper is done. */
export function itemsOf(background: Background): BackgroundItem[] {
  const isLiving = (id: string | undefined) => id !== undefined && background.tasks.get(id)?.ended === false;
  const isListed = (id: string) => background.list.some((entry) => entry.task_id === id);
  /** Only below one that is listed itself: what works under a helper the turn waits for is part of that turn. */
  const isBelowListed = (id: string | undefined, seen = new Set<string>()): boolean =>
    id !== undefined && !seen.has(id) && isLiving(id) && (isListed(id) || isBelowListed(background.tasks.get(id)!.parent, seen.add(id)));
  const work = background.list.flatMap((entry): BackgroundItem[] => {
    const task = background.tasks.get(entry.task_id)!;
    const { ended, title, since, toolId, parent } = task;
    const kind = kinds[entry.task_type] ?? 'other';
    const within = isLiving(parent) ? background.tasks.get(parent!)!.toolId : undefined;
    if (ended || (isLiving(parent) && !(kind === 'helper' && within && isBelowListed(parent)))) return [];
    return [{ id: entry.task_id, kind, title, since, canStop: true, ...(toolId && { itemId: toolId }), ...(within && { within }) }];
  });
  return [...work, ...background.crons.map((cron) => ({ ...cron, kind: 'other' as const, canStop: false }))];
}

/** The task that came from this tool call and still runs behind the turn. */
export const livesBehind = (background: Background, toolId: string): boolean =>
  background.list.some(({ task_id }) => {
    const task = background.tasks.get(task_id)!;
    return task.toolId === toolId && !task.ended;
  });

/** A task by its own id, or by the tool call it came from: a helper the turn waits for has no place in the list. */
export function findTask(background: Background, id: string): string | undefined {
  if (background.tasks.get(id)?.ended === false) return id;
  return [...background.tasks].find(([, task]) => task.toolId === id && !task.ended)?.[0];
}
