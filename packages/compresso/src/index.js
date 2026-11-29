import { compress } from './compress.js';

export { compress };
export { isFormatSupported, getBestFormat, detectFormat } from './utils.js';
export { isHeicSource, decodeHeic } from './heic.js';

export function compressFile(file, options = {}) {
  return compress(file, options);
}

export async function compressMultiple(files, options = {}) {
  const results = [];
  const total = files.length;

  for (let i = 0; i < total; i++) {
    const fileOpts = {
      ...options,
      onProgress: options.onProgress
        ? ({ progress, stage }) => {
            options.onProgress({
              progress,
              stage,
              fileIndex: i,
              totalFiles: total,
              overallProgress: (i + progress) / total,
            });
          }
        : null,
    };

    results.push(await compress(files[i], fileOpts));
  }

  return results;
}

export function createCompressor(defaults = {}) {
  return {
    compress: (source, options = {}) =>
      compress(source, { ...defaults, ...options }),
    compressMultiple: (files, options = {}) =>
      compressMultiple(files, { ...defaults, ...options }),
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
