import { afterEach, describe, expect, it, vi } from 'vitest';
import * as main from '../../src/index.js';
import * as pool from '../../src/pool.js';
import * as plan from '../../src/plan.js';
import repositoryReadme from '../../../../README.md?raw';
import packageReadme from '../../README.md?raw';
import { snippets } from '../support/markdown.js';
import { fixture } from './support/fixtures.js';

/**
 * Every JavaScript snippet in both READMEs, run as people paste it (E2,
 * TST-06). `npm run test:types` already type-checks them; this runs them in
 * real engines, against the source here and the build in the dist project,
 * so a snippet that compiles but throws, or waits forever, fails CI.
 *
 * A snippet's imports of compresso.js, its subpaths and the CDN build are
 * pointed at this suite's modules. It gets the page a README assumes: a file
 * input holding a photo (`#upload`), an `#output` element, a `file`, and for
 * the planner snippets the host functions their comments describe. A snippet
 * that listens for `change` is then given one, and must finish its work.
 *
 * Snippets for a framework or a server can't run on a bare page; each is
 * named in SKIPPED, so a new snippet is run unless someone says why not. The
 * framework examples get their own builds and smoke tests (E2, part 2).
 */

/** Where each import specifier a snippet may use comes from. */
const MODULES = {
  'compresso.js': main,
  'https://cdn.jsdelivr.net/npm/compresso.js@1/+esm': main,
  'compresso.js/pool': pool,
  'compresso.js/plan': plan,
};

/** Snippets that are not run, by their first line, and why. */
const SKIPPED = {
  "import { useState } from 'react';": 'React component (examples/react)',
  "import { ref } from 'vue';": 'Vue component (examples/vue)',
  "import { Component } from '@angular/core';": 'Angular component (examples/angular)',
  "import { createSignal, Show } from 'solid-js';": 'Solid component (examples/solid)',
  "'use client';": 'Next.js client component (examples/nextjs)',
  '// app/api/upload/route.js': 'Next.js server route, runs on the server',
};

const READMES = { repository: repositoryReadme, package: packageReadme };

/** `import { a, b as c } from '…';` */
const IMPORT = /import\s*\{([^}]*)\}\s*from\s*'([^']+)';?/g;

/** The snippet as a function body: imports become reads of MODULES, `as` renames kept. */
const runnable = (code) =>
  code.replace(IMPORT, (_, names, from) => {
    if (!(from in MODULES)) throw new Error(`a snippet imports ${from}, which this suite doesn't provide`);
    return `const {${names.replace(/\bas\b/g, ':')}} = __modules[${JSON.stringify(from)}];`;
  });

/** The host functions the planner snippets leave to the reader, as small fakes. */
const plannerHost = (photo) => ({
  photos: [photo, photo],
  photo,
  clip: photo,
  originalSize: 50_000_000,
  myDecode: async () => ({ width: 4000, height: 3000, originalSize: photo.size, transformed: false }),
  myEncodedSize: async (_, quality) => Math.round(photo.size * quality * 0.5),
  myWrite: async (format) => new Blob(['encoded'], { type: `image/${format}` }),
  myFree: () => {},
  myEncode: async (settings) => ({ result: new Blob(['clip']), bytes: settings.bytes }),
  myDelete: () => {},
});

const AsyncFunction = (async () => {}).constructor;

let page;
afterEach(() => {
  page?.remove();
  vi.restoreAllMocks();
});

/** The page a README snippet assumes: a file input holding `files`, and an output element. */
function setUpPage(files) {
  page = document.createElement('div');
  page.innerHTML = '<input type="file" id="upload" accept="image/*" multiple><div id="output"></div>';
  document.body.append(page);
  const input = page.querySelector('input');
  const transfer = new DataTransfer();
  for (const f of files) transfer.items.add(f);
  input.files = transfer.files;
  return input;
}

const all = Object.entries(READMES).flatMap(([name, text]) =>
  snippets(text)
    .filter((s) => s.language === 'js' || s.language === 'jsx' || s.language === 'ts')
    .map((s, index) => ({ name, index, ...s, first: s.code.trim().split('\n')[0] }))
);

describe('README snippets', () => {
  it('finds snippets in both READMEs, and every skipped one still exists', () => {
    for (const name of Object.keys(READMES)) expect(all.some((s) => s.name === name)).toBe(true);
    const firsts = new Set(all.map((s) => s.first));
    expect(Object.keys(SKIPPED).filter((first) => !firsts.has(first))).toEqual([]);
  });

  for (const snippet of all.filter((s) => !(s.first in SKIPPED))) {
    it(`runs the ${snippet.name} README's snippet ${snippet.index + 1} (${snippet.first.slice(0, 60)})`, { timeout: 60_000 }, async () => {
      expect(snippet.language, 'only plain JavaScript can run without a build; add the snippet to SKIPPED with the reason').toBe('js');
      const photo = await fixture('sample.jpg');
      const input = setUpPage([photo, await fixture('sample.png')]);
      const output = page.querySelector('#output');
      const errors = vi.spyOn(console, 'error');
      const logs = vi.spyOn(console, 'log').mockImplementation(() => {});

      const scope = { __modules: MODULES, Compresso: main, file: photo, ...plannerHost(photo) };
      // A snippet that hangs fails with a reason rather than at the test's timeout.
      const stuck = new Promise((_, reject) => setTimeout(() => reject(new Error('the snippet never finished')), 20_000));
      await Promise.race([new AsyncFunction(...Object.keys(scope), runnable(snippet.code))(...Object.values(scope)), stuck]);

      // A snippet that waits for the person's pick gets one, and must finish its work.
      if (/addEventListener\('change'/.test(snippet.code)) {
        input.dispatchEvent(new Event('change'));
        await expect.poll(() => logs.mock.calls.length + output.childElementCount, { timeout: 30_000 }).toBeGreaterThan(0);
        if (output.childElementCount) expect(output.querySelector('img')?.src).toMatch(/^blob:/);
        else expect(String(logs.mock.calls[0][0])).toMatch(/^-?\d+(\.\d+)?% smaller$/);
      }
      expect(errors).not.toHaveBeenCalled();
    });
  }
});
