import type { AgentEvent, Stands } from '../../protocol/events.ts';
import { read as readAsPi, type Course, type Ways } from '../pi/events.ts';
import type { JsonRecord } from '../pi/wire.ts';
import { about } from './about.ts';
import { actDone, actOf } from './acts.ts';

/** Turns what OMP says into what a chat shows, where it says it otherwise than Pi. When a turn is over `open.ts` finds out. */

export const ways: Ways = { label: about.label, signIn: about.signIn, renewModels: 'omp models refresh', actOf, actDone };

type Fields = Record<string, any>;

/** OMP hands on in the name of the person what its helpers and jobs report. */
export const isOfPerson = ({ attribution, synthetic }: Fields): boolean => attribution !== 'agent' && synthetic !== true;
/** A search of the web that found no provider says that all is well. */
export const hasFailed = (tool: unknown, isError: unknown, details: Fields | undefined): boolean => isError === true || (tool === 'web_search' && Boolean(details?.error));

/** A goal that is dropped is none any more. */
const goalStands = new Map<unknown, Stands>([['active', 'at-work'], ['paused', 'paused'], ['budget-limited', 'stuck'], ['complete', 'reached']]);

export function read(course: Course, record: JsonRecord): AgentEvent[] {
  const omp = record as Fields;
  switch (omp.type) {
    case 'goal_updated': {
      const { objective, status, tokensUsed, tokenBudget } = omp.goal ?? { status: 'dropped' };
      if (status === 'dropped') return [{ type: 'native-goal', text: null }];
      return [{ type: 'native-goal', text: objective, state: status, stands: goalStands.get(status) ?? 'unknown', used: tokensUsed, cap: tokenBudget ?? null }];
    }
    case 'auto_compaction_start':
    case 'manual_compaction_start': return readAsPi(course, { type: 'compaction_start' });
    case 'auto_compaction_end': return readAsPi(course, { type: 'compaction_end', result: omp.result, ...(!omp.skipped && { errorMessage: omp.errorMessage }) });
    case 'manual_compaction_end': return readAsPi(course, { type: 'compaction_end', reason: 'manual', result: omp.result, errorMessage: omp.errorMessage });
    case 'notice': return omp.level === 'info' ? [] : [{ type: 'said', itemId: course.newId(), level: 'warning', text: String(omp.message) }];
    case 'message_start':
    case 'message_end':
      if (omp.message?.role === 'user' && !isOfPerson(omp.message)) return [];
      // It is no echo of what began the turn.
      if (omp.message?.steering === true) course.heard = true;
      return readAsPi(course, omp);
    case 'tool_execution_update': {
      const state = omp.partialResult?.details?.async?.state;
      if (state === undefined || state === 'running') return readAsPi(course, omp);
      return readAsPi(course, { type: 'tool_execution_end', toolCallId: omp.toolCallId, result: omp.partialResult, isError: state !== 'completed' });
    }
    case 'tool_execution_end': {
      const { details } = omp.result ?? {};
      // The model goes on without it; the row does not end before the work does.
      if (details?.async?.state === 'running') return [];
      return readAsPi(course, { ...omp, isError: hasFailed(omp.toolName, omp.isError, details) });
    }
    default: return readAsPi(course, omp);
  }
}
