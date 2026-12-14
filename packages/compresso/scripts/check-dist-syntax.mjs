/**
 * Parses every built file in dist/ as ES2020, the newest syntax the
 * documented floor parses (Chrome 81, Firefox 74, Safari 13.1: see "Browser
 * Support" in the project README). A newer construct such as `??=` or a
 * class static block fails here, in CI, instead of as a SyntaxError that
 * stops the whole page in an old browser. This checks syntax only; a missing
 * API such as `Array.prototype.at` needs the floor job in old browsers.
 *
 * acorn comes with terser, which the build already uses, so it adds no
 * dependency.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'acorn';

const ECMA_VERSION = 2020;
const DIST = join(dirname(fileURLToPath(import.meta.url)), '../dist');

// .mjs files and the module worker are ES modules; .cjs and UMD are scripts.
const sourceType = (name) => (name.endsWith('.mjs') || name === 'worker.js' ? 'module' : 'script');

const files = readdirSync(DIST).filter((name) => /\.(mjs|cjs|js)$/.test(name));
if (!files.length) throw new Error('dist/ has no built files: run `npm run build:lib` first');

let failed = 0;
for (const name of files) {
  try {
    parse(readFileSync(join(DIST, name), 'utf8'), { ecmaVersion: ECMA_VERSION, sourceType: sourceType(name) });
    console.log(`ok    ${name}`);
  } catch (error) {
    failed++;
    console.error(`FAIL  ${name}: ${error.message} (not ES${ECMA_VERSION})`);
  }
}
if (failed) process.exit(1);
