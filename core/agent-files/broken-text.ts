/** The file says something that its format does not know. Its words are left out: they may be a secret. */
export class BrokenText extends Error {
  line: number;
  constructor(text: string, at: number) {
    const line = text.slice(0, at).split('\n').length;
    super(`Line ${line} cannot be read.`);
    this.line = line;
  }
}
