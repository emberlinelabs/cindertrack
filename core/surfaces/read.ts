import { Refused } from '../goals/states.ts';
import { deepest, isPlain, livePages, missing, mostComponents, ourCatalog, readPlain, sentence, type Component, type Drawing } from './catalog.ts';
import { isFields, pointerOf, put } from './pointers.ts';

/**
 * The short form an agent writes a drawing in, and what it stands for in A2UI. A text is a text, a list is a column, and any other part is an
 * object whose first word is its name: {"slider": "Rows", "at": "/rows", "to": 500}. "{/rows}" in a text is that place in the data, "{./name}"
 * a place in the entry a repeated part stands for. A piece that is wrong is left out and named by its place in what was written, such as
 * "/1/card/0": there the agent can put another one without sending the rest again.
 */

/** What a property holds. `words` and `list` may be bound to the data, `literal` too, but only as a whole: code is full of braces. */
type Kind = 'words' | 'literal' | 'number' | 'yes' | 'pointer' | 'pointers' | 'list' | 'names' | 'columns' | 'options' | 'pictures' | 'steps' | 'tabs' | 'parts' | 'id' | readonly string[];

const kinds: Record<Exclude<Kind, readonly string[]>, string> = {
  words: 'a text',
  literal: 'a text',
  number: 'a number, or a place in the data such as "{/share}"',
  yes: 'true or false',
  pointer: 'a place in the data such as "/name"',
  pointers: 'a list of places in the data such as ["/name"]',
  list: 'a list, or a place in the data such as "{/rows}"',
  names: 'a name or a list of names',
  columns: 'a list of names, or an object with a heading for each name',
  options: 'a list of texts, or of {"label", "value"}',
  pictures: 'a list of picture files, or of {"picture", "label"}',
  steps: 'a list of texts, or of {"label", "state"}, or a place in the data such as "{/steps}"',
  tabs: 'an object with a part for each title',
  parts: 'a part or a list of parts',
  id: 'the id of an action, or the path of a source',
};

const marks = ['queued', 'working', 'ready', 'done', 'failed', 'unchecked'] as const;
const spread = { each: 'pointer' } as const;
const input = { at: 'pointer', label: 'words', tell: 'words' } as const;

/** Each part: what its own word holds, what else it takes, and which of these it cannot do without. */
export const parts: Record<string, { is: Kind; takes: Record<string, Kind>; needs?: string }> = {
  text: { is: 'words', takes: { small: 'yes', tone: ['quiet', 'good', 'warn', 'bad'] } },
  picture: { is: 'words', takes: { caption: 'words' } },
  compare: { is: 'pictures', takes: {} },
  row: { is: 'parts', takes: spread },
  column: { is: 'parts', takes: spread },
  grid: { is: 'parts', takes: { ...spread, columns: 'number' } },
  card: { is: 'parts', takes: { title: 'words' } },
  tabs: { is: 'tabs', takes: {} },
  table: { is: 'list', takes: { columns: 'columns', filter: 'yes', label: 'words' } },
  chart: { is: 'list', takes: { as: ['line', 'bar', 'area', 'points'], x: 'names', y: 'names', label: 'words' } },
  code: { is: 'literal', takes: { language: 'words' } },
  difference: { is: 'literal', takes: {} },
  log: { is: 'literal', takes: { label: 'words' } },
  panel: { is: livePages, takes: { path: 'words' } },
  progress: { is: 'number', takes: { of: 'number', label: 'words' } },
  state: { is: marks, takes: { label: 'words' } },
  choice: { is: 'options', takes: { ...input, many: 'yes' }, needs: 'at' },
  field: { is: 'words', takes: { at: 'pointer', tell: 'words', hint: 'words', kind: ['line', 'long', 'number'] }, needs: 'at' },
  slider: { is: 'words', takes: { at: 'pointer', tell: 'words', from: 'number', to: 'number', step: 'number' }, needs: 'at' },
  date: { is: 'words', takes: { at: 'pointer', tell: 'words', time: 'yes' }, needs: 'at' },
  button: { is: 'words', takes: { tell: 'words', with: 'pointers', run: 'id', main: 'yes' } },
  steps: { is: 'steps', takes: {} },
};

const no = (text: string) => new Refused('surface-drawing', text);
const short = (value: unknown) => (JSON.stringify(value) ?? 'nothing').slice(0, 80);

const place = String.raw`\.?(?:/[\p{L}\p{N}_~.@-]+)+`;
export const wholePlace = new RegExp(`^\\$?\\{(${place})\\}$`, 'u');
const somePlace = new RegExp(`\\$?\\{(${place})\\}`, 'gu');
const pointer = new RegExp(`^${place}$`, 'u');
/** A2UI writes a place in the entry of a list without anything before it. */
const theirs = (path: string) => path.replace(/^\.\//, '');
/** The name a value goes to the agent by: its place, without the first stroke. */
const nameOf = (path: string) => path.replace(/^\.?\//, '');

function bound(text: string): unknown {
  const [, whole] = text.match(wholePlace) ?? [];
  if (whole) return { '@path': theirs(whole) };
  const pieces = text.split(somePlace);
  if (pieces.length === 1) return text;
  const value = pieces.map((piece, index) => (index % 2 === 0 ? piece.replaceAll('${', '\\${') : `\${${theirs(piece)}}`)).join('');
  return { '@call': 'formatString', args: { value } };
}

export function readDrawing(given: unknown): Drawing {
  if (isPlain(given)) return readPlain(given);

  const faults: string[] = [];
  const components: Component[] = [];
  const inputs: string[] = [];
  const buttons: { component: Component; isRepeated: boolean }[] = [];
  const add = (id: string, component: string, its: Record<string, unknown>): Component => {
    if (components.length >= mostComponents) throw new TooMany('surface-drawing', `This drawing has more than ${mostComponents} parts. Put what repeats into the data and name it with "each".`);
    // Undefined would be gone on the way to the screen, and a check would not see the same.
    const one = { id, component, ...Object.fromEntries(Object.entries(its).filter(([, value]) => value !== undefined)) };
    components.push(one);
    return one;
  };

  /** `where` is told to the agent, `id` stays the same for the same place, so that the screen keeps what is in it. */
  function convert(kind: Kind, value: unknown, where: string): unknown {
    const wrong = () => no(`${at(where)} has to be ${Array.isArray(kind) ? `one of ${kind.join(', ')}` : kinds[kind as keyof typeof kinds]}, not ${short(value)}.`);
    const asPlace = typeof value === 'string' ? value.match(wholePlace)?.[1] : undefined;
    const fromData = asPlace && { '@path': theirs(asPlace) };
    if (Array.isArray(kind)) {
      if (kind.includes(value)) return value;
      if ((kind as Kind) === marks && fromData) return fromData;
      throw wrong();
    }
    switch (kind) {
      case 'words':
        if (typeof value === 'number') return String(value);
        if (typeof value === 'string') return bound(value);
        break;
      case 'literal':
        if (typeof value === 'string') return fromData || value;
        break;
      case 'number':
        if (typeof value === 'number' || fromData) return fromData || value;
        break;
      case 'yes':
        if (typeof value === 'boolean') return value;
        break;
      case 'id':
        if (typeof value === 'string') return value;
        break;
      case 'pointer':
        if (typeof value === 'string' && pointer.test(value)) return value;
        break;
      case 'pointers':
        if (Array.isArray(value) && value.every((one) => typeof one === 'string' && pointer.test(one))) return value;
        break;
      case 'list':
        if (Array.isArray(value) || fromData) return fromData || value;
        break;
      case 'names':
        if (typeof value === 'string') return [value];
        if (Array.isArray(value) && value.every((one) => typeof one === 'string')) return value;
        break;
      case 'columns':
        if (Array.isArray(value) && value.every((one) => typeof one === 'string')) return value.map((name) => ({ key: name, label: name }));
        if (isFields(value)) return Object.entries(value).map(([key, label]) => ({ key, label: String(label) }));
        break;
      case 'options':
        if (Array.isArray(value) && value.length > 0 && value.every((one) => typeof one === 'string' || (isFields(one) && typeof one.label === 'string')))
          return value.map((one) => (typeof one === 'string' ? { label: one, value: one } : { label: one.label, value: String(one.value ?? one.label) }));
        break;
      case 'pictures':
        if (Array.isArray(value) && value.length > 0 && value.every((one) => typeof one === 'string' || (isFields(one) && typeof one.picture === 'string')))
          return value.map((one) => (typeof one === 'string' ? { url: one } : { url: one.picture, ...(one.label !== undefined && { label: String(one.label) }) }));
        break;
      case 'steps':
        if (fromData) return fromData;
        if (!Array.isArray(value)) break;
        return value.map((one, index) => {
          if (typeof one === 'string') return { label: one, state: 'queued' };
          if (!isFields(one) || typeof one.label !== 'string') throw no(`${where}/${index} has to be a text, or {"label", "state"}, not ${short(one)}.`);
          return { label: bound(one.label), state: convert(marks, one.state ?? 'queued', `${where}/${index}/state`) };
        });
    }
    throw wrong();
  }

  function children(value: unknown, id: string, where: string, isRepeated: boolean, depth: number): string[] {
    const all = Array.isArray(value) ? value : [value];
    return all.map((one, index) => write(one, `${id}_${index + 1}`, Array.isArray(value) ? `${where}/${index}` : where, isRepeated, depth + 1));
  }

  function write(given: unknown, id: string, where: string, isRepeated: boolean, depth: number): string {
    const before = components.length;
    try {
      return writeWhole(given, id, where, isRepeated, depth);
    } catch (error) {
      if (error instanceof TooMany) throw error;
      const text = sentence(error);
      components.length = before;
      faults.push(text);
      components.push(missing(id, text));
      return id;
    }
  }

  function writeWhole(given: unknown, id: string, where: string, isRepeated: boolean, depth: number): string {
    if (depth > deepest) throw no(`${at(where)} is nested too deeply.`);
    if (typeof given === 'string' || typeof given === 'number') {
      add(id, 'Text', { text: bound(String(given)) });
      return id;
    }
    if (Array.isArray(given)) {
      add(id, 'Column', { children: children(given, id, where, isRepeated, depth) });
      return id;
    }
    if (!isFields(given)) throw no(`${at(where)} has to be a part: a text, a list of parts, or an object such as {"button": "Go on"}, not ${short(given)}.`);
    const names = Object.keys(given).filter((name) => Object.hasOwn(parts, name));
    if (names.length === 0) throw no(`${at(where)}: there is no part "${Object.keys(given)[0] ?? ''}"; there are ${Object.keys(parts).join(', ')}.`);
    if (names.length > 1) throw no(`${at(where)} is ${names.join(' and ')} at once: one object is one part, so make a list of them.`);
    const name = names[0]!;
    const { is, takes, needs } = parts[name]!;
    const its: Record<string, any> = {};
    for (const [word, value] of Object.entries(given)) {
      if (word === name) continue;
      const kind = Object.hasOwn(takes, word) ? takes[word] : undefined;
      try {
        if (!kind) throw no(`${at(where)}: "${name}" does not take "${word}"; ${Object.keys(takes).length > 0 ? `it takes ${Object.keys(takes).join(', ')}` : 'it takes nothing else'}.`);
        its[word] = convert(kind, value, `${where}/${word}`);
      } catch (error) {
        // Without a word it can do without, the part is still worth showing.
        if (word === needs) throw error;
        faults.push(sentence(error));
      }
    }
    if (needs && its[needs] === undefined) throw no(`${at(where)}: "${name}" needs "${needs}", ${kinds[takes[needs] as keyof typeof kinds]}.`);
    make(name, given[name], its, is, { id, where: `${where}/${name}`, isRepeated, depth });
    return id;
  }

  function make(name: string, raw: unknown, its: Record<string, any>, is: Kind, spot: { id: string; where: string; isRepeated: boolean; depth: number }): void {
    const { id, where, isRepeated, depth } = spot;
    const own = is === 'parts' || is === 'tabs' ? undefined : (convert(is, raw, where) as any);
    const value = its.at && { '@path': theirs(its.at) };
    if (value && !its.at.startsWith('.')) inputs.push(its.at);
    const onChange = value && its.tell !== undefined ? { event: { name: wordsOf(its.tell, where), context: { [nameOf(its.at)]: value } } } : undefined;

    switch (name) {
      case 'text':
        return void add(id, 'Text', { text: own, variant: its.small ? 'caption' : undefined, tone: its.tone });
      case 'picture':
        return void add(id, 'Image', { url: own, description: its.caption, fit: 'contain' });
      case 'compare':
        return void add(id, 'Compare', { items: own });
      case 'row':
      case 'column':
      case 'grid': {
        const component = { row: 'Row', column: 'Column', grid: 'Grid' }[name];
        const inside = its.each ? { path: theirs(its.each), componentId: writeWhole(raw, `${id}_each`, where, true, depth + 1) } : children(raw, id, where, isRepeated, depth);
        return void add(id, component, { children: inside, columns: its.columns });
      }
      case 'card': {
        const title = its.title === undefined ? [] : [add(`${id}_title`, 'Text', { text: heading(its.title) }).id];
        add(`${id}_in`, 'Column', { children: [...title, ...children(raw, id, where, isRepeated, depth)] });
        return void add(id, 'Card', { child: `${id}_in` });
      }
      case 'tabs': {
        if (!isFields(raw) || Object.keys(raw).length === 0) throw no(`${where} has to be ${kinds.tabs}, not ${short(raw)}.`);
        const tabs = Object.entries(raw).map(([title, part], index) => ({ title, child: write(part, `${id}_${index + 1}`, where + pointerOf([title]), isRepeated, depth + 1) }));
        return void add(id, 'Tabs', { tabs });
      }
      case 'table':
        return void add(id, 'Table', { rows: own, ...its });
      case 'chart':
        return void add(id, 'Chart', { points: own, as: 'line', ...its, x: its.x?.[0] });
      case 'code':
        return void add(id, 'Code', { text: own, language: its.language });
      case 'difference':
        return void add(id, 'Difference', { text: own });
      case 'log':
        return void add(id, 'Log', { text: own, label: its.label });
      case 'panel':
        // Another chat of the project may have one too, and the last one opened is not always the one that is meant.
        if (own === 'terminal' && its.path === undefined) throw no(`${where}: a terminal needs "path", its id or its name.`);
        return void add(id, 'Panel', { page: own, path: its.path });
      case 'progress':
        return void add(id, 'Progress', { value: own, of: its.of ?? 1, label: its.label });
      case 'state':
        return void add(id, 'State', { state: own, label: its.label });
      case 'steps':
        return void add(id, 'Steps', { steps: own });
      case 'choice':
        return void add(id, 'ChoicePicker', { options: own, value, label: its.label, variant: its.many ? 'multipleSelection' : 'mutuallyExclusive', action: onChange });
      case 'field':
        return void add(id, 'TextField', { label: own, value, placeholder: its.hint, variant: { line: 'shortText', long: 'longText', number: 'number' }[(its.kind ?? 'line') as 'line'], action: onChange });
      case 'slider': {
        const { from = 0, to = 100, step } = its;
        if (typeof from !== 'number' || typeof to !== 'number' || !(to > from)) throw no(`${where}: "to" has to be a number above "from".`);
        return void add(id, 'Slider', { label: own, value, min: from, max: to, steps: typeof step === 'number' && step > 0 ? Math.max(1, Math.round((to - from) / step)) : undefined, action: onChange });
      }
      case 'date':
        return void add(id, 'DateTimeInput', { label: own, value, enableDate: true, enableTime: its.time ?? false, action: onChange });
      case 'button': {
        add(`${id}_label`, 'Text', { text: own });
        const component = add(id, 'Button', { child: `${id}_label`, variant: its.main ? 'primary' : 'default' });
        if (its.run !== undefined) component.action = { functionCall: { '@call': 'run', args: { id: its.run } } };
        else {
          const context = its.with && Object.fromEntries((its.with as string[]).map((path) => [nameOf(path), { '@path': theirs(path) }]));
          component.action = { event: { name: wordsOf(its.tell ?? own, where), context } };
          buttons.push({ component, isRepeated });
        }
      }
    }
  }

  function wordsOf(value: unknown, where: string): string {
    if (typeof value === 'string') return value;
    throw no(`${where}: what is told goes by a fixed name; give one with "tell".`);
  }

  write(given, 'root', '', false, 0);
  const root = components.find(({ id }) => id === 'root');
  if (!root || root.component === 'Missing') throw no(faults[0] ?? 'There is nothing to show yet.');
  // A button that names nothing brings all that was typed and chosen, and in a list the entry it stands in.
  for (const { component, isRepeated } of buttons) {
    const { event } = component.action as { event: { context?: Record<string, unknown> } };
    event.context ??= { ...(isRepeated && { item: { '@path': '.' } }), ...Object.fromEntries(inputs.map((path) => [nameOf(path), { '@path': path }])) };
  }
  return { components, data: [], faults };
}

class TooMany extends Refused {}

const at = (where: string) => (where === '' ? 'The drawing' : where);

/** The drawing with only some pieces of it sent again: by their places, or, in plain A2UI, components by their ids. */
export function mend(written: unknown, given: unknown): unknown {
  if (isFields(given) && Object.keys(given).length > 0 && Object.keys(given).every((name) => name.startsWith('/')))
    return Object.entries(given).reduce((whole, [place, piece]) => put(whole, `/drawing${place}`, piece).data, { drawing: written } as Record<string, unknown>).drawing;
  if (!isPlain(written) || !isPlain(given)) return given;
  const messages = [given].flat() as any[];
  const isPart = !JSON.stringify(messages).includes('"createSurface"') && !messages.some((one) => [one, one?.components, one?.updateComponents?.components].flat().some((its) => its?.id === 'root'));
  return isPart ? [written, given].flat() : given;
}

function heading(title: unknown): unknown {
  if (typeof title === 'string') return `### ${title}`;
  const { args, '@path': path } = title as { args?: { value: string }; '@path'?: string };
  return { '@call': 'formatString', args: { value: `### ${args ? args.value : `\${${path}}`}` } };
}

/** What the core has to know of a drawing. */
export function lookInto({ components }: Pick<Drawing, 'components'>) {
  const pathOf = (value: unknown) => (isFields(value) && typeof value['@path'] === 'string' ? value['@path'] : undefined);
  const eventOf = ({ action }: Component) => (isFields(action) && isFields(action.event) ? String(action.event.name) : undefined);
  const runOf = ({ action }: Component) => (isFields(action) && isFields(action.functionCall) && action.functionCall['@call'] === 'run' ? action.functionCall : undefined);
  const wordsAt = (value: unknown) => (typeof value === 'string' ? value : undefined);
  const textIn = (id: unknown) => wordsAt(components.find((one) => one.id === id)?.text);
  const others = JSON.stringify(components.filter(({ component }) => component !== 'Chart'));
  return {
    /** Places in the data that only charts draw from. What a table shows too must not lose a row. */
    charts: components
      .filter(({ component }) => component === 'Chart')
      .map(({ points, x }) => ({ path: pathOf(points), x: typeof x === 'string' ? x : undefined }))
      .filter((one): one is { path: string; x: string | undefined } => one.path !== undefined && one.path.startsWith('/') && !others.includes(JSON.stringify({ '@path': one.path }))),
    /** What is told by moving or typing: only the last of many counts. */
    moves: components.filter(({ component }) => component !== 'Button').map(eventOf).filter((name) => name !== undefined),
    /** What a person reads beside what is told: the words on a button by the name it tells, the label of a field by its place. */
    labels: new Map<string, string>(
      components.flatMap((one): [string, string][] => {
        const [event, path] = [eventOf(one), pathOf(one.value)];
        const label = one.component === 'Button' ? textIn(one.child) : wordsAt(one.label);
        return label === undefined ? [] : [...(one.component === 'Button' && event !== undefined ? [[event, label] as [string, string]] : []), ...(path !== undefined ? [[nameOf(path), label] as [string, string]] : [])];
      }),
    ),
    /** Ids of what its buttons press. */
    runs: components.map(runOf).filter((call) => call !== undefined).map((call) => (isFields(call.args) ? String(call.args.id) : '')),
    /** Pictures by the names the agent wrote. */
    pictures: [
      ...new Set(
        components
          .flatMap(({ component, url, posterUrl, items }) => (component === 'Compare' && Array.isArray(items) ? items.map((item) => (isFields(item) ? item.url : undefined)) : [url, posterUrl]))
          .filter((url): url is string => typeof url === 'string' && !url.startsWith('data:')),
      ),
    ],
  };
}

/** What the screen gets: pictures stand at the address of the copy that was kept, and one without a copy says that it is missing. */
export function toScreen({ components }: Pick<Drawing, 'components'>, addressOf: (picture: string) => string | undefined): { catalogId: string; components: Component[] } {
  const moved = (url: unknown) => (typeof url === 'string' && !url.startsWith('data:') ? addressOf(url) : url);
  return {
    catalogId: ourCatalog,
    components: components.map((one) => {
      if (one.component === 'Compare' && Array.isArray(one.items)) return { ...one, items: one.items.filter(isFields).map(({ url, ...item }) => ({ ...item, url: moved(url), ...(moved(url) === undefined && { missing: url }) })) };
      if (one.url === undefined) return one;
      const { posterUrl, ...its } = one;
      const url = moved(one.url);
      return url === undefined ? missing(one.id, String(one.url)) : { ...its, url, ...(moved(posterUrl) !== undefined && { posterUrl: moved(posterUrl) }) };
    }),
  };
}
