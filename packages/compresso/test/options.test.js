// normalizeOptions(), the one place compress() and the pool read options
// (RFC 0002): what `undefined` and `null` mean, what throws, what keeps working.
import { describe, expect, it } from 'vitest';
import { normalizeOptions } from '../src/options.js';

const DEFAULTS = { quality: 0.8, format: 'auto', maxSizeMB: Infinity, maxInputPixels: 100_000_000, backgroundColor: '#ffffff' };
/** Every option compress() reads, with a valid value that isn't its default. */
const SET = { quality: 0.5, format: 'webp', maxWidth: 800, maxHeight: 600, maxSizeMB: 1, maxInputPixels: 50_000_000, backgroundColor: '#000000' };

describe('normalizeOptions() — undefined and null mean "use the default"', () => {
  it('fills the defaults for no options, an empty object and null', () => {
    for (const options of [undefined, null, {}]) expect(normalizeOptions(options)).toEqual(DEFAULTS);
  });

  for (const key of Object.keys(SET)) {
    for (const empty of [undefined, null]) {
      it(`reads { ${key}: ${empty} } as if ${key} were left out`, () => {
        expect(normalizeOptions({ [key]: empty })).toEqual(normalizeOptions({}));
      });
    }
  }

  it('keeps maxWidth and maxHeight unset, so compress() can tell unset from Infinity', () => {
    const opts = normalizeOptions({ maxWidth: undefined, maxHeight: null });
    expect(opts.maxWidth).toBeUndefined();
    expect(opts.maxHeight).toBeUndefined();
    expect(normalizeOptions({ maxWidth: Infinity }).maxWidth).toBe(Infinity);
  });

  it('never lets { maxInputPixels: undefined } turn the pixel guard off', () => {
    expect(normalizeOptions({ maxInputPixels: undefined }).maxInputPixels).toBe(100_000_000);
    expect(normalizeOptions({ maxInputPixels: Infinity }).maxInputPixels).toBe(Infinity);
  });

  it('keeps every value the caller set', () => {
    expect(normalizeOptions(SET)).toEqual(SET);
  });

  it('lays a call over presets, where an undefined or null call value keeps the preset', () => {
    const presets = { quality: 0.5, maxWidth: 1000 };
    expect(normalizeOptions({ quality: undefined, maxWidth: null }, presets)).toMatchObject(presets);
    expect(normalizeOptions({ quality: 0.3 }, presets)).toMatchObject({ quality: 0.3, maxWidth: 1000 });
  });

  it('returns a copy with only the options it reads, signal and onProgress included', () => {
    const signal = new AbortController().signal;
    const onProgress = () => {};
    const options = { quality: 0.5, signal, onProgress, preserveAspectRatio: true, extraneous: () => {} };
    const opts = normalizeOptions(options);
    expect(opts).toEqual({ ...DEFAULTS, quality: 0.5, signal, onProgress });
    expect(opts).not.toBe(options);
  });
});

describe('normalizeOptions() — a value that would break the output throws', () => {
  const broken = [
    ['quality', NaN, 'from 0 to 1'],
    ['quality', 'high', 'from 0 to 1'],
    ['format', 42, "'auto' or a format name"],
    ['format', {}, "'auto' or a format name"],
    ['maxWidth', 0, 'above 0'],
    ['maxWidth', -100, 'above 0'],
    ['maxWidth', NaN, 'above 0'],
    ['maxHeight', 0, 'above 0'],
    ['maxHeight', 'tall', 'above 0'],
    ['maxInputPixels', 0, 'above 0'],
    ['maxInputPixels', -1, 'above 0'],
    ['maxInputPixels', NaN, 'above 0'],
  ];
  for (const [key, value, range] of broken) {
    it(`throws a TypeError naming ${key}, ${String(value)} and its range`, () => {
      expect(() => normalizeOptions({ [key]: value })).toThrow(TypeError);
      expect(() => normalizeOptions({ [key]: value })).toThrow(`${key} must be ${range}, got ${value}`);
    });
  }

  it('checks presets too', () => {
    expect(() => normalizeOptions({}, { maxWidth: 0 })).toThrow('maxWidth must be above 0, got 0');
  });
});

describe('normalizeOptions() — values merely ignored or clamped today keep working in 1.x', () => {
  // RFC 0002's 2.0 list: each of these may throw in 2.0.
  it.each([
    ['quality', 80],
    ['quality', -1],
    ['quality', 0],
    ['quality', '0.5'],
    ['format', 'gif'],
    ['maxWidth', '800'],
    ['maxWidth', 0.5],
    ['maxSizeMB', 0],
    ['maxSizeMB', -1],
    ['maxSizeMB', NaN],
    ['backgroundColor', 'not-a-color'],
    ['backgroundColor', 0xff0000],
  ])('passes { %s: %s } through as it is', (key, value) => {
    expect(normalizeOptions({ [key]: value })[key]).toBe(value);
  });
});
