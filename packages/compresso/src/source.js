/**
 * What every module that reads a source shares: whether it runs in a Web
 * Worker, its bytes when it is a URL, and a URL's path without its query or
 * hash. One home for each, so the main thread, the worker and the HEIC codec
 * can never disagree about them.
 */

import { fail } from './errors.js';

/** True inside a Web Worker (no DOM), false on the main thread. */
export const isWorker = typeof document === 'undefined';

/**
 * A source's bytes: a File or Blob as it is, a URL fetched. A URL that fails
 * to load (a 404, a network or CORS error) is a fetch failure, not a decode
 * one, on both paths.
 */
export async function blobOf(source) {
  if (source instanceof Blob) return source;
  if (typeof source !== 'string') throw fail('invalid-source', 'Invalid source: expected a File, Blob or URL');
  // A network or CORS error, or a response that isn't ok, as a 404.
  const response = await fetch(source).catch((err) => err);
  if (!response.ok) throw fail('fetch-failed', `Failed to load ${source}: ${response.status || response}`, response);
  return response.blob();
}

/** A URL without its query string or hash, so `photo.jpg?w=200#x` ends in `.jpg`. */
export const urlPath = (url) => url.split(/[?#]/)[0];
