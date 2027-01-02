import { ChevronDown } from 'lucide-react';
import { lazy, Suspense, type ReactNode } from 'react';

import type { AgentOptions } from '../../protocol/commands.ts';
import type { Agent, Preset } from '../../protocol/services.ts';
import { late } from '../frame/late.ts';
import { isUnderThumb } from '../frame/width.ts';
import { Logo } from '../parts/logo.tsx';
import { Over } from '../parts/over.tsx';
import { facts, t } from '../words/words.ts';
import { accountOf, accountWord, effortsOf, effortWord, modelOf, nameOf, partsOf, runsOf, type Chosen } from './models.ts';
import './model-menu.css';

const fetchSheet = () => late(() => import('./model-sheet.tsx'));
const ModelSheet = lazy(async () => ({ default: (await fetchSheet()).ModelSheet }));

/** The same words for several models at once. `cannot`: why not here. */
export interface Several { marked: Chosen[] | null; cannot: string | null; onMark(marked: Chosen[] | null): void }
export interface ModelChoice {
  /** All that are shown here. */
  agents: Agent[];
  presets?: Preset[] | undefined;
  agent: Agent | undefined;
  options: AgentOptions;
  /** Here one has to be chosen by its name, so "Default" is not offered. What the button says until then. */
  unchosen?: string | undefined;
  /** What it is chosen for, where several stand on one page: said before it to whoever cannot see the line. */
  of?: string | undefined;
  /** As wide as what it stands in, with a chevron at its end. */
  opens?: boolean | undefined;
  /** The others could go on here, once the turn is over. */
  isKept?: boolean;
  beside: string;
  hasGoal?: boolean;
  /** It has not begun. */
  isNew?: boolean;
  /** Of a message box: what is chosen can be kept as a preset and for new chats, and the agent told how to speak. */
  inBox?: boolean;
  /** Only of a new chat. `marked` null: one model gets the words, as ever. */
  several?: Several | undefined;
  /** What else is to be said of the agent and its model, under the effort. */
  foot?: ReactNode;
  /** True: something is asked elsewhere now, and this gives way. */
  onPick(choice: Chosen): boolean | void;
  onChange(part: Partial<AgentOptions>): unknown;
}

/** Agent, model and effort: one button, one sheet. */
export function ModelMenu(choice: ModelChoice): ReactNode {
  const { agent, options, several } = choice;
  const unchosen = options.model === null ? choice.unchosen : undefined;
  const model = modelOf(agent, options.model);
  const count = several?.marked && several.marked.length !== 1 ? t('compare.models', { count: several.marked.length }) : null;
  const effort = options.effort ?? runsOf(agent, options.model)?.defaultEffort ?? null;
  const isAt = effortsOf(agent, options.model).length > 0 && effort !== null && (options.climbs ? facts(t('box.asNeeded'), effortWord(effort)) : effortWord(effort));
  const whole = (model && nameOf(model)) ?? options.model ?? agent?.label ?? t('box.ownModel');
  const account = accountOf(agent, options);
  const its = unchosen ?? (count ? t('box.modelNow', { model: count }) : facts(t('box.modelNow', { model: whole }), isAt && t('box.effortNow', { effort: isAt }), account && `${t('settings.agent.account')}: ${accountWord(account)}`));
  const name = choice.of ? t('state.with', { what: choice.of, more: its }) : its;
  // On its way before the press is over.
  const ahead = () => void fetchSheet().catch(() => {});
  return (
    <Over
      kind="dialog" name={name} focus={isUnderThumb() ? 'by-key' : 'always'} fills
      button={(
        <button type="button" className="button pick model-pick" data-kind="bare" aria-label={name} data-what={isAt && !count ? 'model effort' : 'model'} data-unchosen={unchosen !== undefined || undefined} onPointerEnter={ahead} onFocus={ahead}>
          {agent && !(several?.marked && several.marked.length > 1) && <Logo key={agent.id} of={agent.id} />}
          <span dir="auto">{count ?? unchosen ?? (agent && model ? partsOf(agent, model)[0] : whole)}</span>
          {isAt && !count && <small>{isAt}</small>}
          {account && !count && <small className="of-account"><bdi>{accountWord(account)}</bdi></small>}
          {choice.opens && <ChevronDown className="small" />}
        </button>
      )}
    >
      {(close) => <Suspense fallback={<div className="model-sheet" aria-busy="true"><p className="two on-its-way" role="status">{t('goal.loading')}</p></div>}><ModelSheet {...choice} onClose={close} /></Suspense>}
    </Over>
  );
}
