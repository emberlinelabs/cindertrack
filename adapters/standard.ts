import type { ModelChoice } from './contract.ts';

/**
 * The model an agent takes when nobody chooses, with the effort it takes then: the person's own settings may say another than the model's default.
 * shortcut: asked without a folder, so what a project sets for itself is not heard; ask for each project when somebody misses it.
 */
export const asStandard = (model: ModelChoice, effort: string | null | undefined): ModelChoice =>
  ({ ...model, isStandard: true, ...(effort && model.efforts.includes(effort) && { defaultEffort: effort }) });
