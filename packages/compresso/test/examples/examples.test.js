/**
 * The framework examples, built and used the way a reader would (E2, TST-06,
 * DOC-14, DOC-21). Each example in examples/ (test/examples/apps.js) is
 * copied into a small Vite app with its framework's plugin, built against
 * this package's dist/, and opened in Chromium; the vanilla page loads the
 * UMD build its script tag names. The Next.js example is built with
 * `next build` and served by `next start`, so its upload route runs too; the
 * Angular one is built with `ng build`. Both get a copy of this package in
 * their node_modules, as npm installs it. Every one must:
 *
 * - pass axe-core's WCAG 2.2 AA rules, before and after a result shows;
 * - compress a picked photo, show its preview and announce "Done." in its
 *   status line;
 * - say why in that status line when the file isn't an image, not throw.
 *
 * Run `npm ci --prefix test/examples` once, then `npm run build` and
 * `npm run test:examples`.
 */
import { spawn, execFile } from 'node:child_process';
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { promisify } from 'node:util';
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

const run = promisify(execFile);
const bin = (name) => join(HERE, 'node_modules/.bin', name);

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

/** Puts this package in `root`/node_modules the way npm installs it: package.json, dist/, types/. */
async function installPackage(root) {
  const target = join(root, 'node_modules/compresso.js');
  for (const entry of ['package.json', 'dist', 'types']) await cp(join(PACKAGE, entry), join(target, entry), { recursive: true });
}

/** The Next.js example as an App Router app: the form on the home page, the route at /api/upload. */
async function buildNext() {
  const root = join(OUT, 'nextjs');
  await mkdir(join(root, 'app/api/upload'), { recursive: true });
  await cp(join(EXAMPLES, 'nextjs/UploadForm.jsx'), join(root, 'app/UploadForm.jsx'));
  await cp(join(EXAMPLES, 'nextjs/route.js'), join(root, 'app/api/upload/route.js'));
  await writeFile(join(root, 'app/page.jsx'), `import UploadForm from './UploadForm.jsx';\nexport default function Page() { return <UploadForm />; }\n`);
  await writeFile(join(root, 'app/layout.jsx'), `export const metadata = { title: 'Compresso Next.js example' };
export default function RootLayout({ children }) { return <html lang="en"><body>{children}</body></html>; }\n`);
  // Turbopack's root is test/examples, where next and react are installed.
  await writeFile(join(root, 'next.config.mjs'), `export default { turbopack: { root: ${JSON.stringify(HERE)} } };\n`);
  await installPackage(root);
  await run(bin('next'), ['build'], { cwd: root, env: { ...process.env, NEXT_TELEMETRY_DISABLED: '1' } });
}

/** Starts the built Next.js app on a free port; resolves to its URL and the process. */
async function startNext() {
  const port = 30_000 + Math.floor(Math.random() * 20_000);
  const child = spawn(bin('next'), ['start', '-p', String(port), '-H', '127.0.0.1'], { cwd: join(OUT, 'nextjs'), env: { ...process.env, NEXT_TELEMETRY_DISABLED: '1' } });
  const url = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 100; i++) {
    if (await fetch(url).then((r) => r.ok, () => false)) return { url, child };
    await new Promise((r) => setTimeout(r, 200));
  }
  child.kill();
  throw new Error('next start never answered');
}

/** The Angular example as a standalone app built with @angular/build's application builder. */
async function buildAngular() {
  const root = join(OUT, 'angular');
  await mkdir(join(root, 'src'), { recursive: true });
  await cp(join(EXAMPLES, 'angular/app.component.ts'), join(root, 'src/app.component.ts'));
  await writeFile(join(root, 'src/main.ts'), `import { provideZonelessChangeDetection } from '@angular/core';
import { bootstrapApplication } from '@angular/platform-browser';
import { AppComponent } from './app.component';
bootstrapApplication(AppComponent, { providers: [provideZonelessChangeDetection()] });\n`);
  await writeFile(join(root, 'src/index.html'), `<!doctype html><html lang="en"><head><meta charset="utf-8">
<title>Compresso Angular example</title><base href="/angular/dist/browser/"></head><body><app-root></app-root></body></html>\n`);
  await writeFile(join(root, 'tsconfig.json'), JSON.stringify({
    compilerOptions: { strict: true, target: 'ES2022', module: 'preserve', moduleResolution: 'bundler', lib: ['ES2022', 'dom'], skipLibCheck: true },
    files: ['src/main.ts'],
  }));
  await writeFile(join(root, 'angular.json'), JSON.stringify({
    version: 1,
    cli: { analytics: false },
    projects: { app: { projectType: 'application', root: '', sourceRoot: 'src', architect: { build: {
      builder: '@angular/build:application',
      options: { browser: 'src/main.ts', index: 'src/index.html', outputPath: 'dist', tsConfig: 'tsconfig.json' },
    } } } },
  }));
  await installPackage(root);
  await run(bin('ng'), ['build'], { cwd: root, env: { ...process.env, NG_CLI_ANALYTICS: 'false' } });
}

let next;

beforeAll(async () => {
  await rm(OUT, { recursive: true, force: true });
  for (const [name, app] of Object.entries(APPS)) await buildApp(name, app);
  await Promise.all([buildNext(), buildAngular()]);
  next = await startNext();
  const vanilla = (await readFile(join(EXAMPLES, 'vanilla/index.html'), 'utf8')).replace(UMD_TAG, '/package/dist/compresso.umd.js');
  expect(vanilla, 'the vanilla example no longer loads the UMD build from unpkg').toContain('/package/dist/compresso.umd.js');
  await mkdir(join(OUT, 'vanilla'), { recursive: true });
  await writeFile(join(OUT, 'vanilla/index.html'), vanilla);
  server = await serveStatic({ '/': OUT, '/package/': PACKAGE });
  base = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch();
}, 600_000);

afterAll(async () => {
  next?.child.kill();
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

/** Each example's page; Next.js is a function, since its server starts in beforeAll. */
const PAGES = {
  ...Object.fromEntries(Object.keys(APPS).map((name) => [name, `/${name}/dist/`])),
  vanilla: '/vanilla/',
  angular: '/angular/dist/browser/',
  nextjs: () => `${next.url}/`,
};

describe.each(Object.entries(PAGES))('examples/%s', (name, path) => {
  /** Opens the example; fails the test on any page error. */
  async function open() {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(typeof path === 'function' ? path() : base + path);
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
    await expect.poll(() => page.getByRole('status').textContent(), { timeout: 30_000 }).toMatch(/^Couldn't compress (or upload )?this image: ./);
    expect(errors).toEqual([]);
    await page.close();
  });
});
