// A resolver looks for a package in every folder above, too: what a build found there would go out with it, and only from that computer.
import fs from 'node:fs';
import path from 'node:path';

const nameOf = (asked) => asked.split('/').slice(0, asked.startsWith('@') ? 2 : 1).join('/');

/** The package.json of the file that asks. */
function packageOf(file) {
  for (let folder = path.dirname(file); folder !== path.dirname(folder); folder = path.dirname(folder)) {
    try {
      const its = JSON.parse(fs.readFileSync(path.join(folder, 'package.json'), 'utf8'));
      // One without a name only says how its files are to be read.
      if (its.name) return its;
    } catch {
      // Further up.
    }
  }
  return {};
}

/**
 * For the plugins of a build and of its workers: nothing from outside `root` and its `node_modules` gets in. What a package only likes to have
 * counts as not there, as on a computer without that folder; everything else ends the build and is named.
 */
export function onlyOurs(root) {
  const allowed = [root, path.join(root, 'node_modules')].filter((folder) => fs.existsSync(folder)).map((folder) => fs.realpathSync(folder) + path.sep);
  return {
    name: 'only-ours',
    enforce: 'pre',
    apply: 'build',
    async resolveId(asked, importer, options) {
      if (!importer || asked.startsWith('\0')) return null;
      const found = await this.resolve(asked, importer, { ...options, skipSelf: true });
      const file = found?.id.split('?')[0].replace(/^\0/, '');
      if (!file || found.external || !path.isAbsolute(file) || !fs.existsSync(file) || allowed.some((folder) => fs.realpathSync(file).startsWith(folder))) return found;
      const { peerDependenciesMeta, optionalDependencies } = packageOf(importer.replace(/^\0/, '').split('?')[0]);
      const name = nameOf(asked);
      if (peerDependenciesMeta?.[name]?.optional || optionalDependencies?.[name]) return `\0not-here:${asked}`;
      return this.error(`"${asked}", which ${importer} wants, was found only outside of this folder: ${file}`);
    },
    load(id) {
      if (id.startsWith('\0not-here:')) return `throw Object.assign(new Error(${JSON.stringify(`Cannot find module '${id.slice(10)}'`)}), { code: 'MODULE_NOT_FOUND' });`;
    },
  };
}
