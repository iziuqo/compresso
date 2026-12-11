/**
 * compresso.js — the main entry: `compress()` and the helpers built on it.
 * Options are read in one place, options.js (RFC 0002).
 */
import { compress } from './compress.js';
import { normalizeOptions } from './options.js';

export { compress };
export { isFormatSupported, getBestFormat, detectFormat } from './utils.js';
export { isHeicSource, decodeHeic } from './heic.js';
// Capability injection — lets a worker reuse the main thread's format detection.
export { __setCapabilities, __resetCapabilities } from './platform.js';

/** The same as `compress()`, under its 1.0 name. */
export const compressFile = compress;

/** Compress files one after another, with progress across the batch. */
export async function compressMultiple(files, options) {
  const results = [];
  const total = files.length;
  const onProgress = options?.onProgress;
  for (let i = 0; i < total; i++) {
    results.push(await compress(files[i], {
      ...options,
      onProgress: onProgress && ((event) => onProgress({ ...event, fileIndex: i, totalFiles: total, overallProgress: (i + event.progress) / total })),
    }));
  }
  return results;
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
  };
}

/** `bytes` for people: `1536` → `'1.5 KB'`. */
export function formatBytes(bytes) {
  // `bytes &&`: log(0) is -Infinity.
  const unit = bytes && Math.floor(Math.log(bytes) / Math.log(1024));
  return `${(bytes / 1024 ** unit).toFixed(unit && 1)} ${['B', 'KB', 'MB', 'GB'][unit]}`;
}
