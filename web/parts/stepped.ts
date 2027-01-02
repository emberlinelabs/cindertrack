/** A number as people write it: with a comma for the point, or, where only whole ones count, with signs between the thousands. Null: it is none. */
function numberIn(text: string, isWhole: boolean): number | null {
  const plain = text.trim();
  const value = isWhole && /^[1-9]\d{0,2}(?:[\s.,_'’]\d{3})+$/.test(plain) ? Number(plain.replaceAll(/\D/g, '')) : Number(plain.replace(',', '.'));
  return plain !== '' && Number.isFinite(value) ? value : null;
}

/** The number in a field, one step further and within its limits. From an empty field it goes to the least there may be; what is no number stays as it is. */
export function stepped(text: string, by: number, least = -Infinity, most = Infinity): string {
  const now = numberIn(text, [by, least, most].every((one) => !Number.isFinite(one) || Number.isInteger(one)));
  if (now === null) return text.trim() === '' ? String(Math.max(least, Math.min(most, Number.isFinite(least) ? least : Math.max(0, by)))) : text;
  // 0.1 + 0.2 leaves a tail nobody means.
  const next = Math.min(most, Math.max(least, Number((now + by).toPrecision(12))));
  return next === now ? text : String(next);
}
