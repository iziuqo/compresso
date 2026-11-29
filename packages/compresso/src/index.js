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
// Capability injection — lets a worker reuse the main thread's format detection.
export { __setCapabilities, __resetCapabilities } from './platform.js';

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

/** `bytes` for people: `1536` → `'1.5 KB'`. */
export function formatBytes(bytes) {
  // `bytes &&`: log(0) is -Infinity.
  const unit = bytes && Math.floor(Math.log(bytes) / Math.log(1024));
  return `${(bytes / 1024 ** unit).toFixed(unit && 1)} ${['B', 'KB', 'MB', 'GB'][unit]}`;
}
