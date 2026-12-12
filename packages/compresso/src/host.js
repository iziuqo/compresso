/**
 * What the photo and video planners share about the host they drive: picking
 * an output it can write, and stopping when the caller cancels.
 */

/**
 * The first `preferred` output that `writable` holds; `fallback` otherwise,
 * since every host writes it (JPEG for photos, H.264 for video).
 */
export function resolveFormat(preferred, writable, fallback = 'jpeg') {
  return preferred.find((format) => writable.includes(format)) ?? fallback;
}

/**
 * The error a cancel rejects with, as `fetch()` does: the caller's own
 * `signal.reason` when it gave one, else an `AbortError`, a `DOMException`
 * where there is one. React Native has none, so there it is an `Error` with
 * the same `name`, which is what callers check. An `AbortError`, the
 * browser's default reason included, also carries the 1.x `kind: 'aborted'`.
 */
export function abortError(signal) {
  const message = 'Compression aborted';
  const reason = signal?.reason ?? (typeof DOMException === 'function'
    ? new DOMException(message, 'AbortError')
    : Object.assign(new Error(message), { name: 'AbortError' }));
  if (reason?.name === 'AbortError') reason.kind = 'aborted';
  return reason;
}

/** Throws `abortError(signal)` once `signal` is aborted. */
export function throwIfAborted(signal) {
  if (signal?.aborted) throw abortError(signal);
}
