/** One thing to fill in, out of the JSON Schema a tool server sent. */
export interface Entry {
  name: string;
  label: string;
  note?: string;
  kind: 'text' | 'number' | 'yes-no' | 'one' | 'some' | 'raw';
  /** The type a browser checks and gives a keyboard for. */
  input: 'text' | 'email' | 'url' | 'date' | 'datetime-local';
  required: boolean;
  options: { value: string; label: string }[];
  first: unknown;
  whole: boolean;
  min?: number;
  max?: number;
  shortest?: number;
  longest?: number;
  pattern?: string;
}

type Fields = Record<string, unknown>;
const isFields = (value: unknown): value is Fields => typeof value === 'object' && value !== null && !Array.isArray(value);
const text = (value: unknown) => (typeof value === 'string' && value ? value : undefined);
const count = (value: unknown) => (typeof value === 'number' ? value : undefined);
const inputs: Record<string, Entry['input']> = { email: 'email', uri: 'url', date: 'date', 'date-time': 'datetime-local' };

function optionsOf(schema: Fields): Entry['options'] {
  const titled = [schema.oneOf, schema.anyOf].find(Array.isArray)?.filter(isFields).filter((one: Fields) => typeof one.const === 'string');
  if (titled?.length) return titled.map((one: Fields) => ({ value: one.const as string, label: text(one.title) ?? (one.const as string) }));
  const names = Array.isArray(schema.enumNames) ? schema.enumNames : [];
  const values = Array.isArray(schema.enum) ? schema.enum : [];
  return values.filter((value) => typeof value === 'string').map((value, at) => ({ value, label: text(names[at]) ?? value }));
}

/** What cannot be drawn is asked for as JSON: nothing the server wants is left out. */
export function entriesOf(schema: unknown): Entry[] {
  if (!isFields(schema) || !isFields(schema.properties)) return [];
  const required = Array.isArray(schema.required) ? schema.required : [];
  return Object.entries(schema.properties).map(([name, value]): Entry => {
    const one = isFields(value) ? value : {};
    const options = optionsOf(one);
    const several = one.type === 'array' && isFields(one.items) ? optionsOf(one.items) : [];
    const isNumber = one.type === 'number' || one.type === 'integer';
    const kind = options.length ? 'one' : several.length ? 'some' : one.type === 'boolean' ? 'yes-no' : isNumber ? 'number' : one.type === 'string' ? 'text' : 'raw';
    const range = kind === 'some' ? [count(one.minItems), count(one.maxItems)] : [count(one.minimum), count(one.maximum)];
    return {
      name, kind, label: text(one.title) ?? name, input: inputs[String(one.format)] ?? 'text', required: required.includes(name), options: options.length ? options : several,
      first: one.default, whole: one.type === 'integer',
      ...(text(one.description) && { note: text(one.description) }),
      ...(range[0] !== undefined && { min: range[0] }), ...(range[1] !== undefined && { max: range[1] }),
      ...(count(one.minLength) !== undefined && { shortest: count(one.minLength) }), ...(count(one.maxLength) !== undefined && { longest: count(one.maxLength) }),
      ...(text(one.pattern) && { pattern: text(one.pattern) }),
    };
  });
}

/** The answer for a filled form. What is empty and not asked for is left out. */
export function valuesOf(entries: Entry[], form: FormData): Fields {
  const values: Fields = {};
  for (const { name, kind, input } of entries) {
    const written = String(form.get(name) ?? '');
    if (kind === 'yes-no') values[name] = form.has(name);
    else if (kind === 'some') values[name] = form.getAll(name).map(String);
    else if (written === '') continue;
    else if (kind === 'number') values[name] = Number(written);
    else if (kind === 'raw') values[name] = JSON.parse(written);
    else values[name] = input === 'datetime-local' ? new Date(written).toISOString() : written;
  }
  return values;
}

/** Only pages of the web: any other address could start a program. */
export function webAddress(address: string): URL | null {
  const url = URL.parse(address);
  return url && (url.protocol === 'https:' || url.protocol === 'http:') ? url : null;
}
