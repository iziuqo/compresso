/**
 * The one place that reads `compress()` options (RFC 0002), shared by
 * `compress()` and the pool so both read them the same way: `undefined` and
 * `null` mean "use the default", and a value that would break the output
 * throws a `TypeError` naming the option, the value and what it accepts,
 * with `code: 'invalid-option'` (errors.js).
 * Values that are merely ignored or clamped today keep working in 1.x.
 */

import { typeError } from './errors.js';

/** Rejects 0, below 0, NaN and non-numbers; `Infinity` and numeric strings pass. */
const ABOVE_ZERO = [(value) => !(value > 0), 'above 0'];

/**
 * Every option read, as [default, check, accepted range]; other keys (the
 * no-op `preserveAspectRatio`) are left out, so the pool can post the rest.
 * A check returns true for a value it rejects.
 *
 * `maxWidth` and `maxHeight` have no default: unset differs from `Infinity`
 * (see compress.js's JPEG fallback cap).
 *
 * `maxInputPixels` caps decodable input resolution (width × height). A crafted
 * file can declare pixel dimensions that make the browser attempt an enormous
 * allocation from a tiny number of bytes — a "pixel flood," the image analogue
 * of a decompression bomb. 100 MP is about twice a 45 MP full-frame camera
 * photo, but not above every real photo: a 108 or 200 MP phone shot, or a
 * 102 MP medium-format one, is refused with `kind: 'too-large'`. Nor does it
 * bound memory on every device: 100 MP decodes to 400 MB of RGBA, more than
 * many phones give one page, so those decode smaller (see compress.js) or the
 * canvas steps down. Raise it to accept larger photos; only an explicit
 * `Infinity` disables it.
 *
 * Each check stops a value that broke the
 * output: a non-string format threw an unhelpful error, a quality that isn't
 * a number made the size search never fit, and a size of 0, below 0 or not a
 * number gave a 1 × 1 image, refused every file as too large, or turned the
 * pixel guard off. `> 0` is true for `Infinity` and for a numeric string,
 * which works today. Values merely ignored or clamped today (a quality
 * outside 0 to 1, a `maxSizeMB` of 0) keep working: RFC 0002's 2.0 list.
 */
const OPTIONS = {
  quality: [0.8, isNaN, 'from 0 to 1'],
  format: ['auto', (value) => typeof value != 'string', "'auto' or a format name"],
  maxWidth: [, ...ABOVE_ZERO],
  maxHeight: [, ...ABOVE_ZERO],
  maxSizeMB: [Infinity],
  maxInputPixels: [100_000_000, ...ABOVE_ZERO],
  backgroundColor: ['#ffffff'],
  signal: [],
  onProgress: [],
};

/**
 * A new options object: the caller's values, checked, over `presets` (a
 * `createCompressor()`'s), over the defaults. A copy, so a caller that
 * reuses its object can't change a job in flight.
 */
export function normalizeOptions(options, presets) {
  const opts = {};
  for (const key in OPTIONS) {
    const [fallback, rejects, range] = OPTIONS[key];
    const value = (opts[key] = options?.[key] ?? presets?.[key] ?? fallback);
    if (value != null && rejects?.(value)) {
      throw typeError('invalid-option', `${key} must be ${range}, got ${value}`);
    }
  }
  return opts;
}
