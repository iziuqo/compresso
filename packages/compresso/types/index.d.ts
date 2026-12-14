/**
 * Options for `compress()` and the pool, read the same way on both (RFC 0002).
 * `undefined` and `null` mean "use the default", for every option. A value
 * that would break the output (a size of 0 or below, `NaN`, a quality or
 * format of the wrong type) rejects with a `TypeError` naming the option, the
 * value and what it accepts.
 */
export interface CompressOptions {
  /**
   * Output quality, from 0 (smallest) to 1 (best), for JPEG, WebP and AVIF;
   * PNG ignores it. Values outside 0 to 1 are clamped to 0.01 to 1. Not a
   * number: `TypeError`. Default: 0.8.
   */
  quality?: number;
  /**
   * Maximum output width, in pixels, above 0; `Infinity` for no limit.
   * Output keeps its aspect ratio and is never upscaled. 0, below 0 or not a
   * number: `TypeError`. Default: unbounded, except when neither
   * `maxWidth` nor `maxHeight` is set AND the browser can't encode WebP/AVIF (so
   * auto-format falls back to JPEG, e.g. Safari) — then output is capped to a
   * 2048px long edge to avoid a bloated re-encode, though never below a 720px
   * short edge for shapes up to 32:1, so a long screenshot stays readable. Pass
   * `Infinity` to never cap.
   */
  maxWidth?: number;
  /**
   * Maximum output height, in pixels, above 0; `Infinity` for no limit.
   * Same rules and default as `maxWidth`.
   */
  maxHeight?: number;
  /**
   * Output format: `'jpeg'` (or `'jpg'`), `'png'`, `'webp'`, `'avif'` or
   * `'auto'`, in any case. Not a string: `TypeError`. Default: 'auto', the
   * best this browser can encode, which
   * never returns a bigger file. An explicit format is always honoured, even
   * when the file grows (`savings` is then negative), except that a source
   * already in that format is kept when re-encoding can't shrink it (PNG
   * aside, which is lossless and capped only by `maxSizeMB`). A format
   * the browser can't encode falls back to the best one it can, with
   * `reason: 'unsupported-format'`. An animated GIF, APNG or WebP comes back
   * untouched whatever is asked, with `reason: 'animated'`, when passed as a
   * File or Blob (a URL source isn't checked); so does an SVG File or Blob,
   * with `reason: 'vector'`.
   */
  format?: 'jpeg' | 'png' | 'webp' | 'avif' | 'auto';
  /**
   * Target output file size, in MB (1 MB = 1,048,576 bytes), above 0.
   * Quality is lowered to meet it (four encodes at most per size), then, if quality alone can't, the long edge
   * steps down, to 480 px at the least. When even that misses, the result is
   * the smallest file made and `missedTarget` is `true`. Lossy output is
   * additionally never larger than the source. 0 or below means no target.
   * Default: `Infinity`, no target (output is still never larger than the
   * source, except for an explicit format or PNG).
   */
  maxSizeMB?: number;
  /**
   * Maximum decodable input resolution, in total pixels (width × height), above
   * 0. Guards against a crafted file declaring an enormous resolution from a
   * tiny number of bytes; a larger image rejects with `code: 'too-large'`.
   * 0, below 0 or not a number: `TypeError`. Default: 100,000,000 (100 MP,
   * about twice a 45 MP camera photo; a 108 or 200 MP phone photo is refused),
   * also for `undefined` and `null`. Raise it to accept those, or pass
   * `Infinity` to disable.
   */
  maxInputPixels?: number;
  /**
   * Background for transparent pixels when the output is JPEG, which has no
   * transparency: any CSS color string. Other formats keep transparency.
   * Default: '#ffffff' (white).
   */
  backgroundColor?: string;
  /** @deprecated No-op — aspect ratio is always preserved when resizing. */
  preserveAspectRatio?: boolean;
  /**
   * Cancels the compression when aborted: the promise rejects with the
   * signal's `reason`, as `fetch()` does, or an `AbortError` (`kind:
   * 'aborted'`) when it gave none. In a batch (`compressMany()`), one
   * signal cancels every file still to finish. In a pool, this is the way to
   * cancel a job. Default: none.
   */
  signal?: AbortSignal;
  /** Called as the compression goes, with progress from 0 to 1. Default: none. */
  onProgress?: (event: ProgressEvent) => void;
}

export interface ProgressEvent {
  /** Progress from 0 to 1 */
  progress: number;
  /** Current stage */
  stage: 'loading' | 'resizing' | 'compressing' | 'done';
}

export interface MultiProgressEvent extends ProgressEvent {
  /** Index of the current file */
  fileIndex: number;
  /** Total number of files */
  totalFiles: number;
  /** Overall progress from 0 to 1 across all files */
  overallProgress: number;
}

export interface CompressResult {
  /** Optimized File object */
  file: File;
  /** Optimized Blob */
  blob: Blob;
  /** Object URL for preview (revoke with URL.revokeObjectURL when done) */
  url: string;
  /**
   * Output width in pixels, as encoded. Output stays inside the format's edge
   * limit (WebP: 16,383) and the canvas the browser really gives, so it can
   * be smaller than asked.
   */
  width: number;
  /** Output height in pixels, as encoded (see `width`). */
  height: number;
  /**
   * Original width in pixels, upright: the file's own size, even when the
   * browser decoded it smaller, as a low-memory phone does with a large photo.
   */
  originalWidth: number;
  /** Original height in pixels (see `originalWidth`). */
  originalHeight: number;
  /** Original file size in bytes */
  originalSize: number;
  /** Compressed file size in bytes */
  compressedSize: number;
  /** Size reduction percentage (e.g. 85.3 means 85.3% smaller) */
  savings: number;
  /**
   * The format the output's bytes really are, in canonical names: `'jpeg'`
   * (never `'jpg'`), `'png'`, `'webp'`, `'avif'`, or for a kept source its own
   * format, such as `'gif'` or `'heic'`.
   */
  format: string;
  /** The output's MIME type, matching its bytes (`blob.type` and `file.type` are the same) */
  mimeType: string;
  /**
   * `true` when the source itself came back, byte for byte, with its own name,
   * type and dimensions: no encode was smaller, or the source is an
   * animation (`reason` says which).
   */
  kept: boolean;
  /**
   * Why the result isn't exactly what was asked, or `null` when it is:
   * `'not-smaller'` when the source was kept because no encode beat it, and
   * `'unsupported-format'` when this browser can't encode the asked format,
   * so the result is in the best one it can, and `'animated'` when the source
   * is an animated GIF, APNG or animated WebP, which comes back untouched
   * whatever was asked, since a re-encode would keep only its first frame,
   * and `'vector'` when the source is SVG, which also comes back untouched.
   * More reasons may be added; treat
   * an unknown one as "not what was asked".
   */
  reason: CompressReason | null;
  /**
   * `true` when `maxSizeMB` could not be met even at the smallest size the
   * search tried; the result is then the smallest file it made (or the
   * source, when that is smaller). Also `true` when a kept animation or SVG
   * is larger than `maxSizeMB`. `false` with no `maxSizeMB`.
   */
  missedTarget: boolean;
}

/** Why a result isn't exactly what was asked (see `CompressResult.reason`). */
export type CompressReason = 'not-smaller' | 'unsupported-format' | 'animated' | 'vector';

/**
 * Compress a single image file, blob, or URL.
 *
 * HEIC/HEIF input is accepted: Safari/iOS decode it natively, while other
 * browsers lazily load an optional codec (`heic-to`) on the first HEIC image.
 * Output is always one of the web formats above — HEIC is input-only.
 */
export function compress(
  source: File | Blob | string,
  options?: CompressOptions
): Promise<CompressResult>;

/**
 * Alias for compress().
 */
export function compressFile(
  file: File | Blob | string,
  options?: CompressOptions
): Promise<CompressResult>;

/**
 * The coarser 1.x classification every error still carries as `kind`, kept
 * so code that checks it works as before; `code` is the precise one. Each
 * code has one kind (see `ErrorCode`). `'aborted'`: a cancel, an
 * `AbortError`.
 */
export type ErrorKind = 'decode' | 'aborted' | 'unsupported' | 'too-large' | 'queue-full' | 'timeout' | 'destroyed' | 'generic';

/**
 * Why a compression failed, stable across releases. Each has a docs page at
 * `https://compresso.izaias.xyz/docs/errors#<code>`, which its message ends
 * with. The `kind` each keeps from 1.x is in brackets.
 *
 * - `'invalid-option'`: an option would break the output, as `maxWidth: 0`.
 *   A `TypeError`, not a `CompressoError`, as in 1.1. [none]
 * - `'invalid-source'`: the source is not a File, Blob or URL, or
 *   `compressMany()` got no list of files (that one a `TypeError`). [generic]
 * - `'fetch-failed'`: a URL source didn't load: a 404, a network or CORS
 *   error. [decode]
 * - `'decode-failed'`: the browser couldn't decode the file: damaged, or a
 *   format it can't read. [decode]
 * - `'heic-codec-missing'`: HEIC input that needs the optional `heic-to`
 *   package, and it isn't installed or didn't load. [decode]
 * - `'too-large'`: more pixels than `maxInputPixels`, or than this browser's
 *   canvas memory holds. [too-large]
 * - `'encode-failed'`: the browser couldn't encode the output. [generic]
 * - `'unsupported-environment'`: called outside a browser or Web Worker,
 *   as in Node.js or server-side rendering. [generic]
 * - `'queue-full'`: the pool already holds `maxQueueLength` waiting jobs. [queue-full]
 * - `'timeout'`: a pool job sent no progress for `timeoutMs`. [timeout]
 * - `'worker-crashed'`: the pool's worker died during the job. [generic]
 * - `'destroyed'`: the call came after `pool.destroy()`. [destroyed]
 *
 * A cancel has no code: it rejects with the signal's `reason`, or an
 * `AbortError` when it gave none.
 */
export type ErrorCode =
  | 'invalid-option'
  | 'invalid-source'
  | 'fetch-failed'
  | 'decode-failed'
  | 'heic-codec-missing'
  | 'too-large'
  | 'encode-failed'
  | 'unsupported-environment'
  | 'queue-full'
  | 'timeout'
  | 'worker-crashed'
  | 'destroyed';

/**
 * Every failure but a cancel and a `TypeError` for a bad argument. Its
 * short message names the cause, and ends with the code's docs page, which
 * gives the fix;
 * `cause` is the browser's own error, where there is one. Check `code`
 * rather than `instanceof`: the main and pool entries are separate bundles,
 * each with its own class.
 */
export class CompressoError extends Error {
  name: 'CompressoError';
  code: ErrorCode;
  kind: ErrorKind;
  cause?: unknown;
}

/** Files for a batch: an array, a `FileList`, or any other iterable or array-like. */
export type BatchSource = Iterable<File | Blob | string> | ArrayLike<File | Blob | string>;

/**
 * One outcome of a `compressMany()` batch — the standard
 * `Promise.allSettled()` result shape, so a failure in one file never fails
 * the whole batch.
 */
export type CompressManyResult =
  | { status: 'fulfilled'; value: CompressResult }
  | { status: 'rejected'; reason: Error & { code?: ErrorCode; kind?: ErrorKind } };

/**
 * Compress many files on the main thread, one at a time. Never rejects for
 * one file's failure: each file's outcome is one entry in the returned array,
 * in input order. Rejects only for a caller error (`files` not iterable).
 * The pool's `compressMany()` has the same shape and runs them in parallel.
 */
export function compressMany(
  files: BatchSource,
  options?: CompressOptions,
  onProgress?: (event: MultiProgressEvent) => void
): Promise<CompressManyResult[]>;

/**
 * Compress multiple image files sequentially.
 *
 * @deprecated Use `compressMany()`: it takes any iterable, a `FileList` too,
 * and one failed file doesn't reject the whole batch. Kept as it is.
 */
export function compressMultiple(
  files: (File | Blob | string)[],
  options?: CompressOptions & {
    onProgress?: (event: MultiProgressEvent) => void;
  }
): Promise<CompressResult[]>;

/**
 * Create a reusable compressor with preset defaults. A call's own options
 * win, except where they are `undefined` or `null`, which keep the preset.
 */
export function createCompressor(defaults?: CompressOptions): {
  compress: (
    source: File | Blob | string,
    options?: CompressOptions
  ) => Promise<CompressResult>;
  /** @deprecated Use `compressMany()`. */
  compressMultiple: (
    files: (File | Blob | string)[],
    options?: CompressOptions
  ) => Promise<CompressResult[]>;
  compressMany: (
    files: BatchSource,
    options?: CompressOptions,
    onProgress?: (event: MultiProgressEvent) => void
  ) => Promise<CompressManyResult[]>;
};

/**
 * Check if a format is supported by the current browser.
 */
export function isFormatSupported(format: string): boolean;

/**
 * Get the best supported format for the current browser.
 */
export function getBestFormat(): string;

/**
 * Detect the format of a file from its MIME type or extension, in canonical
 * names (`'jpeg'`, never `'jpg'`), or `null` when neither names a known one.
 * A URL is read by its path: `'photo.jpg?w=200#x'` is `'jpeg'`.
 */
export function detectFormat(file: File | Blob | string): string | null;

/**
 * Heuristic check for whether a source is HEIC/HEIF (by MIME type or extension;
 * a URL's query string and hash are ignored). Reads no bytes, so a Blob with
 * neither a type nor a name gives `false`; `compress()` still decodes one whose
 * bytes are HEIC. Useful for showing a "converting…" hint before the lazy codec loads.
 */
export function isHeicSource(source: File | Blob | string): boolean;

/**
 * Decode a HEIC/HEIF source to a displayable PNG Blob using a lazily-loaded codec.
 * Handy for previewing a HEIC file in browsers that can't render it natively.
 */
export function decodeHeic(source: File | Blob | string): Promise<Blob>;

/**
 * Format bytes into a human-readable string, in base 1024: `KB` is 1,024 bytes
 * (a KiB), up to `TB`. Whole bytes, one decimal past them (`'1.5 KB'`); a value
 * that rounds to 1,024 of a unit moves up one (`'1.0 MB'`). Negatives keep their
 * sign, and a value that isn't a finite number gives `'0 B'`.
 */
export function formatBytes(bytes: number): string;
