import { findProgram, usable, type Program } from '../pi/find.ts';
import { about } from './about.ts';
import { models } from './models.ts';

/** Older ones do not say which call a question is about, or were never tried. */
const itself: Program = {
  label: about.label, name: 'omp', folder: '.local/bin', oldest: [19, 8, 11],
  install: about.install, update: 'omp update', signIn: about.signIn,
};

export const usableOmp = (environment: NodeJS.ProcessEnv) => usable(itself, environment);
export const find = (environment: NodeJS.ProcessEnv, isBrief = false) => findProgram(itself, environment, isBrief ? undefined : (file) => models(environment, file));
