import { piecesOf } from './code-pieces.ts';

self.onmessage = async ({ data: { id, text, language } }: MessageEvent<{ id: number; text: string; language: string }>) => {
  self.postMessage({ id, pieces: await piecesOf(text, language).catch(() => null) });
};
