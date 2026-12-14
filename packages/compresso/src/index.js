/**
 * compresso.js — the main entry: `compress()` and the helpers built on it.
 * Options are read in one place, options.js (RFC 0002).
 */
import { compressBatch, oneAtATime } from './batch.js';
import { compress } from './compress.js';
import { normalizeOptions } from './options.js';

export { compress };
export { isFormatSupported, getBestFormat, detectFormat } from './utils.js';
export { isHeicSource, decodeHeic } from './heic.js';
export { CompressoError } from './errors.js';

/** The same as `compress()`, under its 1.0 name. */
export const compressFile = compress;

/**
 * Compress many files on the main thread, one at a time. Same name, input
 * and per-file outcomes as the pool's `compressMany()`.
 */
export function compressMany(files, options, onProgress) {
  return compressBatch(files, options, onProgress, oneAtATime(compress));
}

/**
 * The older batch: one file at a time, and the first failure rejects the
 * whole batch and stops the files after it.
 *
 * @deprecated Use `compressMany()`: it takes any iterable, a FileList too,
 * and one failed file no longer rejects the whole batch.
 */
export function compressMultiple(files, { onProgress, ...options } = {}) {
  let failure;
  const run = oneAtATime((file, fileOptions) => {
    if (failure) throw failure;
    return compress(file, fileOptions).catch((error) => {
      throw (failure = error);
    });
  });
  return compressBatch(files, options, onProgress, run).then((outcomes) =>
    outcomes.map((outcome) => {
      if (outcome.reason) throw outcome.reason;
      return outcome.value;
    }));
}

/**
 * A compressor with preset options. A call's own options win, except where
 * they are `undefined` or `null`, which keep the preset (RFC 0002). Async, so
 * an option that would break the output rejects rather than throws.
 */
export function createCompressor(presets) {
  return {
    compress: async (source, options) => compress(source, normalizeOptions(options, presets)),
    compressMultiple: async (files, options) => compressMultiple(files, normalizeOptions(options, presets)),
    compressMany: async (files, options, onProgress) => compressMany(files, normalizeOptions(options, presets), onProgress),
  };
}

const BYTE_UNITS = ['B', 'KB', 'MB', 'GB', 'TB'];

/**
 * A byte count for people to read, in base 1024: `KB` is 1,024 bytes (a KiB),
 * `MB` is 1,024 KB, and so on up to `TB`. Whole bytes, one decimal past them;
 * a value that rounds to 1,024 of a unit moves up one (`1.0 MB`, never
 * `1024.0 KB`). A negative count, a size difference say, keeps its sign, and
 * anything that isn't a finite number reads `0 B`, so a missing size never
 * shows `NaN` in a page.
 */
export function formatBytes(bytes) {
  if (!isFinite(bytes)) return '0 B';
  let value = Math.abs(bytes);
  let unit = 0;
  const shown = () => value.toFixed(unit && 1);
  while (unit < BYTE_UNITS.length - 1 && shown() >= 1024) {
    value /= 1024;
    unit++;
  }
  return `${bytes < 0 && shown() > 0 ? '-' : ''}${shown()} ${BYTE_UNITS[unit]}`;
}
