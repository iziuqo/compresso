import { BatchSource, CompressManyResult, CompressOptions, CompressoError, CompressResult, ErrorCode, ErrorKind, MultiProgressEvent } from './index.js';

// Re-exported from the one import above, so the pool's types resolve './index.js' once.
export type { BatchSource, CompressManyResult, ErrorCode, ErrorKind };
/** The pool entry's own `CompressoError` class: check `code` to match either entry's. */
export { CompressoError };

/** Options for `createPool()`. All optional — sensible defaults apply. */
export interface PoolOptions {
  /** Number of workers to spawn. Default: `defaultPoolSize()`. */
  size?: number;
  /**
   * Override the worker script's URL — an escape hatch for bundlers that
   * can't resolve `new URL('./worker.js', import.meta.url)` correctly, or
   * for hosting the worker file under a specific CSP-nonce'd path. Default:
   * the built `worker.js` shipped alongside `pool.js`.
   */
  workerUrl?: string | URL;
  /**
   * @deprecated Since 1.1 this does nothing: workers no longer load the HEIC
   * codec. The page decodes HEIC for them with the app's own `heic-to`.
   * Still accepted, so existing code keeps working.
   */
  heicToUrl?: string | URL;
  /**
   * Maximum number of jobs allowed to wait in the queue at once. Once
   * exceeded, further `compress()`/`compressMany()` calls reject immediately
   * with `code: 'queue-full'` instead of growing the queue further. Default:
   * unbounded.
   */
  maxQueueLength?: number;
  /**
   * Milliseconds a job may go without reporting progress before its worker
   * is considered stuck and replaced; the clock restarts on every progress
   * message, so a long job that keeps working is never cut off. The time
   * scales with the photo: a 12 MP photo or smaller gets `timeoutMs`, a
   * 48 MP one four times as much, counting up to `maxInputPixels`. Guards against a silently-suspended worker
   * (e.g. iOS backgrounding a tab) or a hung decode. Pass `Infinity` to
   * disable. Default: `30000`.
   */
  timeoutMs?: number;
}

/** A snapshot of a pool's current load — deliberately minimal, for diagnostics/bug reports. */
export interface PoolStats {
  /** Number of workers in the pool (0 on the fallback path). */
  size: number;
  /** Number of workers currently running a job. */
  busy: number;
  /** Number of jobs waiting for a free worker. */
  queued: number;
  /** Running count of crash/timeout-triggered worker replacements since the pool was created. */
  recoveries: number;
  /** Where jobs run: in workers, or serially on the main thread. */
  mode: 'workers' | 'main-thread';
  /**
   * Why the pool runs on the main thread; `null` while it uses workers.
   * `workers-unsupported`: no Worker or OffscreenCanvas. `worker-blocked`:
   * constructing a worker threw (e.g. a CSP), or the worker URL couldn't be
   * resolved (a bundle without `import.meta.url`, such as an IIFE, and no
   * `workerUrl` given). `worker-failed-to-load`: a
   * worker failed before it loaded (e.g. a 404 worker URL), so the pool
   * stopped spawning them. `worker-crashed-repeatedly`: loaded workers
   * crashed three times in a row.
   */
  reason: null | 'workers-unsupported' | 'worker-blocked' | 'worker-failed-to-load' | 'worker-crashed-repeatedly';
}

/**
 * A fixed-size pool of workers for compressing many images in parallel, off
 * the main thread. Falls back to a correct, serial, main-thread
 * implementation in any environment without Worker/OffscreenCanvas support
 * (or where constructing a worker is blocked, e.g. by a page's CSP) — same
 * shape either way, so a host never needs to branch on which it got.
 */
export interface Pool {
  /**
   * Compress one file through the pool (or the fallback path). Cancel it
   * with `options.signal`: it rejects with an `AbortError`, or the signal's
   * own `reason`. After `destroy()`, rejects at once with `code: 'destroyed'`.
   */
  compress(source: File | Blob | string, options?: CompressOptions): Promise<CompressResult>;
  /**
   * Compress many files in parallel. Never rejects for an individual file's
   * failure — each input's outcome is reported as one entry in the returned
   * array, in input order. Takes an array, a `FileList` or any other
   * iterable; only rejects for a caller error (`files` not iterable).
   * `options.signal` cancels every file still to finish.
   */
  compressMany(
    files: BatchSource,
    options?: CompressOptions,
    onProgress?: (event: MultiProgressEvent) => void
  ): Promise<CompressManyResult[]>;
  /**
   * Cancel a queued or in-flight job by id. No-op for an unknown id.
   *
   * @deprecated The pool never hands out a job's id: pass an `AbortSignal`
   * as `options.signal` instead, which also stops a main-thread job.
   */
  cancel(id: string): void;
  /**
   * Cancel every queued and in-flight job (they reject with an
   * `AbortError`, `kind: 'aborted'`), then terminate all workers. For good: a
   * later `compress()` rejects at once with `code: 'destroyed'`, so create a new
   * pool instead, e.g. on each mount.
   */
  destroy(): void;
  /** A snapshot of the pool's current load. */
  stats(): PoolStats;
}

/** Whether this environment can run the real worker pool (Worker + OffscreenCanvas). */
export function isPoolSupported(): boolean;

/**
 * A memory-aware default worker count: cores, capped at 8; at most 4 where
 * `navigator.deviceMemory` reports 4 GB or less (Chromium-family only); and
 * at most 2 on a touch-first device that doesn't report its memory (iOS
 * Safari, Firefox on Android), found from its touch points and coarse
 * pointer, never its user agent. Override with `createPool({ size })` on
 * hardware you know better than this heuristic can.
 */
export function defaultPoolSize(): number;

/**
 * Create a pool of workers for parallel image compression. Never throws for
 * lack of Worker support — it feature-detects and falls back to a serial,
 * main-thread implementation with the same shape. Also falls back if worker
 * construction itself is blocked (e.g. by a page's CSP).
 */
export function createPool(options?: PoolOptions): Pool;
