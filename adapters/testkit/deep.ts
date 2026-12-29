/** `npm run test:deep` kills at every step. Every other run takes a few from the first to the last of them. */
export const isDeep = process.env.CINDERTRACK_DEEP_TESTS === '1';

export const someOf = <T>(all: T[], most = 5): T[] =>
  isDeep || all.length <= most ? all : Array.from({ length: most }, (_, at) => all[Math.round((at * (all.length - 1)) / (most - 1))]!);
