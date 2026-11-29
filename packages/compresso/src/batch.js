/**
 * `compressMany()`, shared by both entries: the main thread's (one file at a
 * time) and the pool's (in parallel). Lives here once so the two take the
 * same input and report the same outcome per file.
 */
import { typeError } from './errors.js';

/**
 * `run`, one call at a time, in call order, each starting once the one
 * before settles. On the main thread each job holds a decoded bitmap, and a
 * batch all at once could run the tab out of memory.
 */
export function oneAtATime(run) {
  let previous = Promise.resolve();
  return (file, options) => (previous = previous.catch(() => {}).then(() => run(file, options)));
}

/**
 * Compress every file with `run(file, options)` and settle them all: one
 * `Promise.allSettled`-shaped entry per file, in input order, so one failure
 * never fails the batch. `files` is any iterable or array-like, a `FileList`
 * included; only something else (a string, a number) rejects the call.
 * `onProgress` gets the whole batch's progress, `compressMultiple`-shaped.
 */
export function compressBatch(files, options, onProgress, run) {
  if (files == null || typeof files === 'string' || !(files.length >= 0 || typeof files[Symbol.iterator] === 'function')) {
    return Promise.reject(typeError('invalid-source', 'compressMany() expects an array or other iterable of files'));
  }
  const list = Array.from(files);
  const progressByIndex = list.map(() => 0);
  // A hand-written allSettled: Promise.allSettled needs Safari 13.
  return Promise.all(list.map((file, fileIndex) =>
    run(file, {
      ...options,
      onProgress: ({ progress, stage }) => {
        progressByIndex[fileIndex] = progress;
        const overallProgress = progressByIndex.reduce((sum, p) => sum + p, 0) / list.length;
        onProgress?.({ progress, stage, fileIndex, totalFiles: list.length, overallProgress });
      },
    }).then((value) => ({ status: 'fulfilled', value }), (reason) => ({ status: 'rejected', reason }))
  ));
}
