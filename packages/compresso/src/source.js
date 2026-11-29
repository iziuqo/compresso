/**
 * What every module that reads a source shares: whether it runs in a Web
 * Worker, its bytes when it is a URL, and a URL's path without its query or
 * hash. One home for each, so the main thread, the worker and the HEIC codec
 * can never disagree about them.
 */

/** True inside a Web Worker (no DOM), false on the main thread. */
export const isWorker = typeof document === 'undefined';

/** A source's bytes: a Blob or File as it is, a URL fetched. */
export const blobOf = async (source) => (source instanceof Blob ? source : (await fetch(source)).blob());

/** A URL without its query string or hash, so `photo.jpg?w=200#x` ends in `.jpg`. */
export const urlPath = (url) => url.split(/[?#]/)[0];
