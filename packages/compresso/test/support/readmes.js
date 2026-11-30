/**
 * The two READMEs from disk, for the Node side: test/readmes.test.js
 * (anchors) and scripts/extract-readme-snippets.mjs (snippets, type-checked
 * by `npm run test:types`). The reading itself is in ./markdown.js, which the
 * browser suite shares.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export { anchors, ownAnchorLinks, snippets } from './markdown.js';

const PACKAGE = join(dirname(fileURLToPath(import.meta.url)), '../..');

/** The READMEs by name: the repository's (GitHub) and the package's (npm). */
export const READMES = {
  repository: join(PACKAGE, '../../README.md'),
  package: join(PACKAGE, 'README.md'),
};

/** A README's text. */
export const readme = (name) => readFileSync(READMES[name], 'utf8').replace(/\r\n/g, '\n');
