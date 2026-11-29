import { compressBatch, oneAtATime } from './batch.js';
import { compress } from './compress.js';

export { compress };
export { isFormatSupported, getBestFormat, detectFormat } from './utils.js';
export { isHeicSource, decodeHeic } from './heic.js';
// Capability injection — lets a worker reuse the main thread's format detection.
export { __setCapabilities, __resetCapabilities } from './platform.js';

export function compressFile(file, options = {}) {
  return compress(file, options);
}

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

export function createCompressor(defaults = {}) {
  return {
    compress: (source, options = {}) =>
      compress(source, { ...defaults, ...options }),
    compressMultiple: (files, options = {}) =>
      compressMultiple(files, { ...defaults, ...options }),
    compressMany: (files, options = {}, onProgress) =>
      compressMany(files, { ...defaults, ...options }, onProgress),
  };
}

export function formatBytes(bytes) {
  if (bytes === 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(1024));
  return `${(bytes / Math.pow(1024, i)).toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}
