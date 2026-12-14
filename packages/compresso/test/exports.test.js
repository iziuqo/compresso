import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import * as main from '../src/index.js';
import * as pool from '../src/pool.js';
import * as plan from '../src/plan.js';
import { tracked } from './support/known-failures.js';

const itTracked = tracked(it, 'node');

/**
 * Name → typeof, so an added, removed or retyped export shows in review.
 * Internal hooks (the `__` capability setters) live in src/platform.js and
 * are exported by no entry, so every name here is public.
 */
const surface = (entry) => Object.fromEntries(
  Object.keys(entry).sort().map((name) => [name, typeof entry[name]])
);

/**
 * The public API, entry by entry. A 1.x release may only add to this list
 * (semver: nothing a 1.x user imports may break): a removal or rename fails here
 * and needs a 2.0. Update it in the same pull request that adds an export.
 */
describe('public API snapshot', () => {
  it("'compresso.js'", () => {
    expect(surface(main)).toEqual({
      CompressoError: 'function',
      compress: 'function',
      compressFile: 'function',
      compressMany: 'function',
      compressMultiple: 'function',
      createCompressor: 'function',
      decodeHeic: 'function',
      detectFormat: 'function',
      formatBytes: 'function',
      getBestFormat: 'function',
      isFormatSupported: 'function',
      isHeicSource: 'function',
    });
  });

  it("'compresso.js/pool'", () => {
    expect(surface(pool)).toEqual({ CompressoError: 'function', createPool: 'function', defaultPoolSize: 'function', isPoolSupported: 'function' });
  });

  it("'compresso.js/plan'", () => {
    expect(surface(plan)).toEqual({
      allocateBudget: 'function',
      findQuality: 'function',
      fitVideo: 'function',
      planPhoto: 'function',
      planVideo: 'function',
      resolveFormat: 'function',
    });
  });
});

describe('formatBytes()', () => {
  it('formats bytes in base-1024 units with one decimal', () => {
    expect(main.formatBytes(0)).toBe('0 B');
    expect(main.formatBytes(512)).toBe('512 B');
    expect(main.formatBytes(1536)).toBe('1.5 KB');
    expect(main.formatBytes(5 * 1024 * 1024)).toBe('5.0 MB');
  });

  itTracked('COR-15/formatBytes', 'rounds up across a unit, and handles TB, negatives and fractions', () => {
    expect(main.formatBytes(1048575), 'COR-15 rounds into the next unit').toBe('1.0 MB');
    expect(main.formatBytes(1024 ** 4), 'COR-15 terabytes').toBe('1.0 TB');
    for (const value of [-1, 0.5]) expect(main.formatBytes(value), `COR-15 ${value}`).not.toMatch(/NaN|undefined/);
  });

  it('keeps a sign, rounds whole bytes, and reads anything not finite as 0 B', () => {
    expect(main.formatBytes(-1536)).toBe('-1.5 KB');
    expect(main.formatBytes(-1)).toBe('-1 B');
    expect(main.formatBytes(-0.2)).toBe('0 B');
    expect(main.formatBytes(0.5)).toBe('1 B');
    expect(main.formatBytes(0.4)).toBe('0 B');
    for (const value of [NaN, Infinity, -Infinity, undefined]) expect(main.formatBytes(value), String(value)).toBe('0 B');
  });

  it('moves up a unit instead of showing 1024 of one, and stops at TB', () => {
    expect(main.formatBytes(1023)).toBe('1023 B');
    expect(main.formatBytes(1023.6)).toBe('1.0 KB');
    expect(main.formatBytes(1023.95 * 1024)).toBe('1.0 MB');
    expect(main.formatBytes(1023.9 * 1024)).toBe('1023.9 KB');
    expect(main.formatBytes(3 * 1024 ** 3)).toBe('3.0 GB');
    expect(main.formatBytes(2048 * 1024 ** 4)).toBe('2048.0 TB');
  });
});

describe('isHeicSource() and detectFormat()', () => {
  it('recognise HEIC by type or by name, and not an untyped, unnamed Blob', () => {
    expect(main.isHeicSource(new Blob([], { type: 'image/heic' }))).toBe(true);
    expect(main.isHeicSource(new File([], 'IMG_0001.HEIC'))).toBe(true);
    expect(main.isHeicSource(new Blob([]))).toBe(false);
    expect(main.isHeicSource(new File([], 'a.jpg', { type: 'image/jpeg' }))).toBe(false);
  });

  it('detect a source format from a URL, a type or a name', () => {
    expect(main.detectFormat('https://example.com/a.webp')).toBe('webp');
    expect(main.detectFormat(new Blob([], { type: 'image/png' }))).toBe('png');
    expect(main.detectFormat(new File([], 'a.avif'))).toBe('avif');
  });

  it('read a URL by its path, not its query string or hash', () => {
    for (const url of ['https://cdn.example/photo.jpg?w=200#x', 'photo.jpg#x', '/photo.jpg?name=a.png']) {
      expect(main.detectFormat(url), url).toBe('jpeg');
    }
    expect(main.isHeicSource('https://cdn.example/IMG_1.HEIC?w=200#x')).toBe(true);
    expect(main.isHeicSource('https://cdn.example/a.jpg?file=b.heic')).toBe(false);
    expect(main.isHeicSource('https://cdn.example/a.jpg#b.heic')).toBe(false);
  });

  it('keep a file name whole, a # or ? in it included', () => {
    expect(main.detectFormat(new File([], 'photo #1?.png'))).toBe('png');
  });
});

/**
 * The exports map (PKG-07, PKG-10). The built files are checked by
 * test/bundlers, with publint and attw; these need no build.
 */
describe('package.json exports', () => {
  const require = createRequire(import.meta.url);
  const pkg = require('../package.json');

  it("lets require('compresso.js/package.json') read the manifest", () => {
    expect(require('compresso.js/package.json')).toEqual(pkg);
  });

  it('lists types first and a default last in every condition, as resolvers read them in order', () => {
    const conditions = (target) => (typeof target === 'string' ? [] : [Object.keys(target), ...Object.values(target).flatMap(conditions)]);
    for (const [entry, target] of Object.entries(pkg.exports)) {
      for (const keys of conditions(target)) {
        if (keys.includes('types')) expect(keys[0], `${entry}: types first`).toBe('types');
        expect(keys.at(-1), `${entry}: default last`).toBe('default');
      }
    }
  });
});
