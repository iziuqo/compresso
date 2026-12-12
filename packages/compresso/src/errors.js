/**
 * The one error factory. Every failure the library reports is a
 * `CompressoError` with a stable `code` (the table in README.md's "Errors"),
 * a short message naming the cause, then the code's docs page with the fix,
 * and the original error as `cause`. Cancels are not: they are the
 * platform's `AbortError` (see host.js's `abortError`).
 */

/** Codes that are their own 1.x `kind`, and the codes whose kind is `'decode'`; any other is `'generic'`. */
const OWN_KIND = /^(too-large|queue-full|timeout|destroyed)$/;
const DECODE_KIND = /^(fetch|decode|heic)/;

export class CompressoError extends Error {
  /** `message` as it is, so the pool can rebuild a worker's error unchanged. */
  constructor(code, message, cause) {
    super(message);
    this.name = 'CompressoError';
    this.code = code;
    this.kind = OWN_KIND.test(code) ? code : DECODE_KIND.test(code) ? 'decode' : 'generic';
    // Set here, not through `super`'s options, which older engines drop.
    this.cause = cause;
  }
}

/**
 * `message`, the cause in a few words, and the code's docs page, which
 * gives the fix: built here once, so no message carries its own link.
 */
const withDocs = (code, message) => `${message} (https://compresso.izaias.xyz/docs/errors#${code})`;

/** A new `CompressoError`: `message` names the cause in a few words. */
export const fail = (code, message, cause) => new CompressoError(code, withDocs(code, message), cause);

/**
 * A caller's mistake in an argument: a `TypeError`, as in 1.1, with a code
 * like every other failure.
 */
export const typeError = (code, message) => Object.assign(TypeError(withDocs(code, message)), { code });

/**
 * What a worker posts for an error, and the pool rebuilds: structured, so
 * the pool never guesses from message text. The code and message are the
 * whole error (its kind and name follow from the code); `cause` stays
 * behind, as it may not survive `postMessage`.
 */
export const errorData = ({ code, message }) => ({ code, message });
export const fromData = ({ code, message }) => new CompressoError(code, message);
