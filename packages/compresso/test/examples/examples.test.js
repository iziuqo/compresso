/**
 * The framework examples, built and used the way a reader would (E2, TST-06,
 * DOC-14, DOC-21). Each example in examples/ (test/examples/apps.js) is
 * copied into a small Vite app with its framework's plugin, built against
 * this package's dist/, and opened in Chromium; the vanilla page loads the
 * UMD build its script tag names. Every one must:
 *
 * - pass axe-core's WCAG 2.2 AA rules, before and after a result shows;
 * - compress a picked photo, show its preview and announce "Done." in its
 *   status line;
 * - say why in that status line when the file isn't an image, not throw.
 *
 * Run `npm ci --prefix test/examples` once, then `npm run build` and
 * `npm run test:examples`.
 */
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { chromium } from 'playwright';
import { serveStatic } from '../support/static-server.js';
import { APPS } from './apps.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const PACKAGE = join(HERE, '../..');
const EXAMPLES = join(PACKAGE, '../../examples');
const OUT = join(HERE, '.out');
const PHOTO = join(PACKAGE, 'test/fixtures/sample.jpg');
/** The test's own tools, from test/examples/node_modules. */
const tools = createRequire(join(HERE, 'package.json'));
const importTool = (name) => import(pathToFileURL(tools.resolve(name)).href);

/** The vanilla page's script tag, pointed at the build here. */
const UMD_TAG = /https:\/\/unpkg\.com\/compresso\.js@1\/dist\/compresso\.umd\.js/;

let browser;
let server;
let base;

/** Builds one framework example into OUT/<name>/dist with Vite and the example's plugin. */
async function buildApp(name, { example, plugin: [pluginPackage, pluginExport], main }) {
  const root = join(OUT, name);
  await mkdir(root, { recursive: true });
  const file = example.split('/')[1];
  await cp(join(EXAMPLES, example), join(root, file));
  await writeFile(join(root, 'main.js'), main);
  await writeFile(join(root, 'index.html'), `<!doctype html><html lang="en"><head><meta charset="utf-8">
<title>Compresso ${name} example</title></head><body><div id="app"></div><script type="module" src="./main.js"></script></body></html>`);
  const { build } = await importTool('vite');
  const plugin = (await importTool(pluginPackage))[pluginExport];
  await build({
    root,
    base: './',
    logLevel: 'error',
    plugins: [plugin()],
    // `compresso.js` is this package's build, as npm would install it; the
    // frameworks come from test/examples/node_modules.
    resolve: { alias: [{ find: /^compresso\.js$/, replacement: join(PACKAGE, 'dist/compresso.mjs') }] },
    cacheDir: join(root, '.vite'),
    build: { outDir: join(root, 'dist'), emptyOutDir: true },
  });
}

beforeAll(async () => {
  await rm(OUT, { recursive: true, force: true });
  for (const [name, app] of Object.entries(APPS)) await buildApp(name, app);
  const vanilla = (await readFile(join(EXAMPLES, 'vanilla/index.html'), 'utf8')).replace(UMD_TAG, '/package/dist/compresso.umd.js');
  expect(vanilla, 'the vanilla example no longer loads the UMD build from unpkg').toContain('/package/dist/compresso.umd.js');
  await mkdir(join(OUT, 'vanilla'), { recursive: true });
  await writeFile(join(OUT, 'vanilla/index.html'), vanilla);
  server = await serveStatic({ '/': OUT, '/package/': PACKAGE });
  base = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch();
}, 300_000);

afterAll(async () => {
  await browser?.close();
  server?.close();
});

/** axe-core's WCAG 2.2 A and AA violations on the page, as "rule: first target" lines. */
async function violations(page) {
  const source = await readFile(tools.resolve('axe-core/axe.min.js'), 'utf8');
  await page.addScriptTag({ content: source });
  const found = await page.evaluate(async () => (await window.axe.run(document, {
    runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] },
  })).violations.map((v) => `${v.id}: ${v.nodes[0]?.target.join(' ')}`));
  return found;
}

const PAGES = { ...Object.fromEntries(Object.keys(APPS).map((name) => [name, `/${name}/dist/`])), vanilla: '/vanilla/' };

describe.each(Object.entries(PAGES))('examples/%s', (name, path) => {
  /** Opens the example; fails the test on any page error. */
  async function open() {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(base + path);
    await page.getByLabel('Choose an image').waitFor();
    return { page, errors };
  }

  it('compresses a picked photo, shows it, announces it, and passes axe', { timeout: 60_000 }, async () => {
    const { page, errors } = await open();
    expect(await violations(page)).toEqual([]);
    await page.getByLabel('Choose an image').setInputFiles(PHOTO);
    await expect.poll(() => page.getByRole('status').textContent(), { timeout: 30_000 }).toBe('Done.');
    expect(await page.getByAltText('The optimized image').getAttribute('src')).toMatch(/^blob:/);
    expect(await violations(page)).toEqual([]);
    expect(errors).toEqual([]);
    await page.close();
  });

  it('says why when the file is not an image', { timeout: 60_000 }, async () => {
    const { page, errors } = await open();
    await page.getByLabel('Choose an image').setInputFiles({ name: 'notes.png', mimeType: 'image/png', buffer: Buffer.from('not an image') });
    await expect.poll(() => page.getByRole('status').textContent(), { timeout: 30_000 }).toMatch(/^Couldn't compress this image: ./);
    expect(errors).toEqual([]);
    await page.close();
  });
});
