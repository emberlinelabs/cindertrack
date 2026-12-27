/** Hands a file to the person. */
export function save(name: string, blob: Blob): void {
  const address = URL.createObjectURL(blob);
  Object.assign(document.createElement('a'), { href: address, download: name }).click();
  // The browser has to have begun with it.
  setTimeout(() => URL.revokeObjectURL(address), 60_000);
}

/** Lets the person choose a file; null when they thought better of it. */
export const chooseFile = (accept: string): Promise<File | null> =>
  new Promise((done) => {
    const field = Object.assign(document.createElement('input'), { type: 'file', accept });
    field.onchange = () => done(field.files?.[0] ?? null);
    field.oncancel = () => done(null);
    field.click();
  });
