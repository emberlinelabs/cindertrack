import { Refused } from '../goals/states.ts';
import { isFields, pointerOf } from './pointers.ts';

/**
 * The parts a drawing is made of, in the form of A2UI 1.0: those of its basic catalogue and eleven of ours. Written from the public
 * specification. The screen draws exactly these.
 */

export const basicCatalog = 'https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json';
/** The basic one and ours together. */
export const ourCatalog = 'cindertrack:parts/1';

export interface Component {
  id: string;
  component: string;
  [property: string]: unknown;
}

/** The pages of the panel that can stand within a drawing, live. */
export const livePages = ['terminal', 'browser', 'changes', 'files'] as const;

/** `value` may be written out or be bound to the data. */
type Takes = 'value' | 'plain' | 'child' | 'children' | 'tabs' | readonly string[];

const justify = ['start', 'center', 'end', 'spaceBetween', 'spaceAround', 'spaceEvenly', 'stretch'] as const;
const align = ['start', 'center', 'end', 'stretch'] as const;
const line = { children: 'children', justify, align } as const;

/** What each takes; a name with "!" cannot be left out. */
const catalog: Record<string, Record<string, Takes>> = {
  Text: { 'text!': 'value', variant: ['caption', 'body'], tone: ['quiet', 'good', 'warn', 'bad'] },
  Image: { 'url!': 'value', description: 'value', fit: ['contain', 'cover', 'fill', 'none', 'scaleDown'], variant: ['icon', 'avatar', 'smallFeature', 'mediumFeature', 'largeFeature', 'header'] },
  Icon: { 'name!': 'value' },
  Video: { 'url!': 'value', posterUrl: 'value' },
  AudioPlayer: { 'url!': 'value', description: 'value' },
  Row: { 'children!': 'children', justify, align },
  Column: { 'children!': 'children', justify, align },
  List: { 'children!': 'children', direction: ['vertical', 'horizontal'], align },
  Card: { 'child!': 'child' },
  Tabs: { 'tabs!': 'tabs' },
  Modal: { 'trigger!': 'child', 'content!': 'child' },
  Divider: { axis: ['horizontal', 'vertical'] },
  Button: { 'child!': 'child', 'action!': 'plain', variant: ['default', 'primary', 'borderless'] },
  TextField: { 'label!': 'value', 'value!': 'value', placeholder: 'value', variant: ['shortText', 'longText', 'number', 'obscured'], action: 'plain' },
  CheckBox: { 'label!': 'value', 'value!': 'value', action: 'plain' },
  ChoicePicker: { 'options!': 'value', 'value!': 'value', label: 'value', variant: ['multipleSelection', 'mutuallyExclusive'], displayStyle: ['checkbox', 'chips'], filterable: 'plain', action: 'plain' },
  Slider: { 'value!': 'value', 'max!': 'plain', min: 'plain', steps: 'plain', label: 'value', action: 'plain' },
  DateTimeInput: { 'value!': 'value', enableDate: 'plain', enableTime: 'plain', min: 'value', max: 'value', label: 'value', action: 'plain' },
  // Ours.
  Grid: { ...line, 'children!': 'children', columns: 'plain' },
  Compare: { 'items!': 'plain' },
  Table: { 'rows!': 'value', columns: 'plain', filter: 'plain', label: 'value' },
  Chart: { 'points!': 'value', as: ['line', 'bar', 'area', 'points'], x: 'plain', y: 'plain', label: 'value' },
  Code: { 'text!': 'value', language: 'plain' },
  Difference: { 'text!': 'value' },
  Log: { 'text!': 'value', label: 'value' },
  Panel: { 'page!': livePages, path: 'value' },
  Progress: { 'value!': 'value', of: 'value', label: 'value' },
  State: { 'state!': 'value', label: 'value' },
  Steps: { 'steps!': 'value' },
};
const common = ['id', 'component', 'weight', '@accessibility', '@checks', '@metadata', '@catalogId'];
const catalogs = [basicCatalog, ourCatalog];
const functions = [
  '@index', 'required', 'regex', 'length', 'numeric', 'email', 'formatString', 'formatNumber', 'formatCurrency', 'formatDate', 'pluralize', 'openUrl', 'and', 'or', 'not',
  // Ours: presses one of the surface's own actions, by its id.
  'run',
];

export const mostComponents = 5000;
export const deepest = 40;

const no = (text: string) => new Refused('surface-drawing', text);
/** What stands where a part could not be drawn, so that a person sees it too. */
export const missing = (id: string, text: string): Component => ({ id, component: 'Missing', text });

export interface Drawing {
  components: Component[];
  /** Only of plain A2UI, which may bring its data along. */
  data: [string, unknown][];
  /** What was left out, a sentence for each. */
  faults: string[];
}

const marks = ['component', 'components', 'version', 'createSurface', 'updateComponents', 'updateDataModel'];
export const isPlain = (given: unknown): boolean => {
  const first = Array.isArray(given) ? given[0] : given;
  return isFields(first) && marks.some((mark) => mark in first);
};

/** Messages of A2UI 1.0, one or a list, or only the components. What is wrong is left out and named. */
export function readPlain(given: unknown): Drawing {
  const components = new Map<string, Component>();
  const data: Drawing['data'] = [];
  const faults: string[] = [];
  const top = (fields: Record<string, unknown>) => data.push(...Object.entries(fields).map(([name, value]): [string, unknown] => [pointerOf([name]), value]));
  const take = (some: unknown, catalogId: unknown) => {
    if (catalogId !== undefined && !catalogs.includes(catalogId as string)) throw no(`The catalogue ${JSON.stringify(catalogId)} is not known here: there is ${catalogs.join(' and ')}.`);
    if (!Array.isArray(some)) throw no('"components" has to be a list of components, each with "id" and "component".');
    for (const one of some) {
      const its = check(one, faults);
      if (its) components.set(its.id, its);
    }
  };
  const read = (one: unknown) => {
    if (!isFields(one)) throw no('Every message has to be an object with createSurface, updateComponents or updateDataModel.');
    const { version, createSurface, updateComponents, updateDataModel } = one;
    if (version !== undefined && version !== '1.0') throw no(`"version" has to be "1.0", not ${JSON.stringify(version)}: older forms bind and name things in another way.`);
    // `sendDataModel` is not heard: with a press goes what the button names, never all data.
    if (isFields(createSurface)) {
      if (isFields(createSurface.dataModel)) top(createSurface.dataModel);
      if (createSurface.components !== undefined) take(createSurface.components, createSurface.catalogId);
    } else if (isFields(updateComponents)) take(updateComponents.components, undefined);
    else if (isFields(updateDataModel)) {
      const { path = '/', value = null } = updateDataModel;
      if (path !== '/' && path !== '') data.push([String(path), value]);
      else if (isFields(value)) top(value);
      else throw no('The data of a surface is an object: name its fields in "value", or one of them in "path".');
    } else if ('component' in one) take([one], undefined);
    else if ('components' in one) take(one.components, one.catalogId);
    else throw no(`Only createSurface, updateComponents and updateDataModel are taken here, not ${Object.keys(one).filter((name) => name !== 'version').join(', ')}.`);
  };
  for (const one of Array.isArray(given) ? given : [given]) {
    try {
      read(one);
    } catch (error) {
      faults.push(sentence(error));
    }
  }
  if (components.size > mostComponents) throw no(`This drawing has ${components.size} parts, and ${mostComponents} is the most. Put what repeats into the data.`);
  const root = components.get('root');
  if (!root || root.component === 'Missing') throw no(faults[0] ?? 'One component has to have the id "root": it holds the others.');
  checkTree(components, faults);
  return { components: [...components.values()], data, faults };
}

/** What a refusal says; anything else is a fault of ours. */
export function sentence(error: unknown): string {
  if (error instanceof Refused) return error.message;
  throw error;
}

/** The component without what is wrong in it, or a mark in its place. Null: it has no id to stand by. */
function check(one: unknown, faults: string[]): Component | null {
  if (!isFields(one) || typeof one.id !== 'string' || !/^[\p{XID_Start}_]\p{XID_Continue}*$/u.test(one.id)) {
    faults.push(`Every component needs an "id" of letters, digits and "_", not ${(JSON.stringify(isFields(one) ? one.id : one) ?? 'nothing').slice(0, 80)}.`);
    return null;
  }
  const { id, component } = one;
  const without = (text: string) => {
    faults.push(text);
    return missing(id, text);
  };
  if (component === 'Missing') return one as Component;
  const takes = typeof component === 'string' && Object.hasOwn(catalog, component) ? catalog[component]! : null;
  if (!takes) return without(`"${id}": there is no component ${JSON.stringify(component)}; there are ${Object.keys(catalog).join(', ')}.`);
  if (one['@catalogId'] !== undefined && !catalogs.includes(one['@catalogId'] as string)) return without(`"${id}": only the components of ${catalogs.join(' and ')} are drawn here.`);
  const kinds = new Map(Object.entries(takes).map(([name, kind]) => [name.replace('!', ''), kind]));
  const its: Component = { id, component: component as string };
  for (const [name, value] of Object.entries(one)) {
    try {
      if (!common.includes(name)) checkProperty(id, component as string, kinds, name, value);
      its[name] = value;
    } catch (error) {
      faults.push(sentence(error));
    }
  }
  const lost = Object.keys(takes).find((name) => name.endsWith('!') && its[name.slice(0, -1)] === undefined)?.slice(0, -1);
  if (lost === undefined) return its;
  const text = `"${id}": ${component} needs "${lost}".`;
  return lost in one ? missing(id, text) : without(text);
}

function checkProperty(id: string, component: string, kinds: Map<string, Takes>, name: string, value: unknown): void {
  const kind = kinds.get(name);
  if (!kind) throw no(`"${id}": ${component} takes ${[...kinds.keys()].join(', ')}, not "${name}".`);
  if (Array.isArray(kind) && !kind.includes(value)) throw no(`"${id}": "${name}" of ${component} is one of ${kind.join(', ')}, not ${JSON.stringify(value)}.`);
  if (kind === 'value' && isFields(value) && Object.keys(value).join() === 'path') throw no(`"${id}": "${name}" is bound to the data with {"@path": ${JSON.stringify(value.path)}}.`);
  if (kind === 'tabs' && !(Array.isArray(value) && value.every((tab) => isFields(tab) && typeof tab.child === 'string'))) throw no(`"${id}": "tabs" is a list of {"title", "child"}, and "child" the id of a component.`);
  if (kind === 'child' && typeof value !== 'string') throw no(`"${id}": "${name}" is the id of one component.`);
  if (kind === 'children' && !(Array.isArray(value) ? value.every((child) => typeof child === 'string') : isFields(value) && typeof value.componentId === 'string' && typeof value.path === 'string'))
    throw no(`"${id}": "${name}" is a list of ids, or {"path", "componentId"} for one component repeated over a list.`);
  checkBound(id, value, 0);
}

/** What begins with "@" is a word of the format. */
function checkBound(id: string, value: unknown, depth: number): void {
  if (depth > deepest) throw no(`"${id}" is nested too deeply.`);
  if (Array.isArray(value)) return value.forEach((one) => checkBound(id, one, depth + 1));
  if (!isFields(value)) return;
  for (const name of Object.keys(value)) if (/^@(?!@)/.test(name) && name !== '@path' && name !== '@call') throw no(`"${id}": "${name}" is no word of A2UI 1.0; a value is bound with {"@path": "/name"}.`);
  if ('@path' in value && typeof value['@path'] !== 'string') throw no(`"${id}": "@path" is a text such as "/name".`);
  if ('@call' in value && !functions.includes(value['@call'] as string)) throw no(`"${id}": there is no function ${JSON.stringify(value['@call'])}; there are ${functions.join(', ')}.`);
  for (const one of Object.values(value)) checkBound(id, one, depth + 1);
}

function childrenOf({ child, children, tabs, trigger, content }: Component): string[] {
  const listed = Array.isArray(children) ? children : isFields(children) ? [children.componentId] : [];
  return [child, trigger, content, ...listed, ...(Array.isArray(tabs) ? tabs.map((tab) => tab.child) : [])].filter((id): id is string => typeof id === 'string');
}

/** A name nothing stands behind is left to the screen, which leaves it out: the component may come later. What holds itself is cut. */
function checkTree(components: Map<string, Component>, faults: string[]): void {
  const above = new Set<string>();
  const done = new Set<string>();
  const go = (id: string): void => {
    above.add(id);
    for (const child of childrenOf(components.get(id)!)) {
      if (done.has(child)) continue;
      let text;
      if (!components.has(child)) faults.push(`"${id}" names "${child}", but there is no component with that id.`);
      else if (above.has(child)) text = `"${id}" holds "${child}", which holds it.`;
      else if (above.size > deepest) text = `"${id}" is nested too deeply.`;
      else go(child);
      if (!text) continue;
      faults.push(text);
      components.set(id, missing(id, text));
      break;
    }
    above.delete(id);
    done.add(id);
  };
  go('root');
}
