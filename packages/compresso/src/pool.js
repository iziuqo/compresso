import { compressBatch, oneAtATime } from './batch.js';
import { compress as compressOne } from './compress.js';
import { decodeHeicToBitmap } from './heic.js';
import { errorData, fail, fromData } from './errors.js';
import { abortError } from './host.js';
import { ensureCapabilities } from './platform.js';
import { normalizeOptions } from './options.js';
import { probeDimensions } from './probe.js';
import { detectFormat, resultFile } from './utils.js';

export { CompressoError } from './errors.js';

/**
 * A fixed pool of compression workers, for running many compressions in
 * parallel off the main thread. `createPool()` never throws for lack of
 * Worker support (or a CSP that blocks worker construction) — it falls back
 * to a correct, serial, main-thread implementation with the exact same
 * shape, so a host never branches on which one it got (see
 * `createWorkerPool` below).
 *
 * Generalizes compresso-app's proven `engine/pool.ts` + `engine/worker.ts`,
 * plus a resilience subsystem that single internal app didn't need: a worker
 * can crash natively (OOM, driver fault) or be silently suspended by the OS
 * (iOS backgrounding a tab), and a cooperative postMessage protocol alone has
 * no way to detect either — both would otherwise strand a job, and a pool
 * slot, forever. See `failSlot` below.
 */

/**
 * The longest a job may go without a progress message, for a photo up to
 * PIXELS_PER_TIMEOUT; bigger photos get proportionally longer (PERF-01). A
 * job that keeps reporting progress is never cut off, however long it takes.
 */
const DEFAULT_TIMEOUT_MS = 30_000;
const PIXELS_PER_TIMEOUT = 12_000_000;
/** Pixels per byte of a typical photo, for files whose header probe.js can't read (HEIC, AVIF). */
const PIXELS_PER_BYTE = 6;
/** The longest delay setTimeout honours; a longer one fires at once. */
const MAX_TIMER_MS = 2 ** 31 - 1;
/** Replacements for workers that crash one after another, before the pool gives up on workers. */
const MAX_CRASH_REPLACEMENTS = 2;

export function isPoolSupported() {
  return typeof Worker !== 'undefined' && typeof OffscreenCanvas !== 'undefined';
}

/**
 * Memory-bound, not CPU-bound: every busy worker can be holding a decoded
 * ~12 MP bitmap, about 48 MB. `navigator.deviceMemory` (Chromium-family
 * only, coarse GB buckets) caps it at 4 on a device with 4 GB or less.
 * Where it is missing (Safari, Firefox), a touch-first device, with more
 * than one touch point and a coarse primary pointer, is taken for a phone
 * and gets 2 (PERF-10): iOS Safari ends a tab long before the phone's RAM
 * runs out, and reports neither its memory nor its model. A laptop with a
 * touchscreen has a fine primary pointer, so it keeps its cores; an iPad
 * without a trackpad counts as a phone, which costs it speed, not safety.
 * No user-agent sniffing. In a worker, `navigator` has no `maxTouchPoints`,
 * so `matchMedia` (page only) is never reached. A host that knows its
 * hardware better should pass an explicit `size`.
 */
export function defaultPoolSize() {
  const nav = typeof navigator === 'undefined' ? {} : navigator;
  const cores = Math.max(1, Math.min(nav.hardwareConcurrency || 4, 8));
  const mem = nav.deviceMemory;
  const phone = !mem && nav.maxTouchPoints > 1 && matchMedia('(pointer:coarse)').matches;
  return Math.min(cores, phone ? 2 : mem <= 4 ? 4 : 8);
}

// `heicToUrl` is still accepted and does nothing: workers no longer load the codec.
export function createPool({ size, workerUrl, maxQueueLength = Infinity, timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  const pool = (reason, url) => createWorkerPool(reason ? 0 : size ?? defaultPoolSize(), url, maxQueueLength, timeoutMs, reason);
  if (!isPoolSupported()) return pool('workers-unsupported', null);
  try {
    // Resolved here, never at import (PKG-03): a bundle without
    // `import.meta.url` (an esbuild IIFE) makes this throw, and importing the
    // pool must still work there, in Node, Bun and Deno. Keep the literal
    // `new URL('./worker.js', import.meta.url)`: bundlers find the worker by it.
    return pool(null, workerUrl ?? new URL('./worker.js', import.meta.url));
  } catch {
    // Most likely a CSP blocking worker construction (see README's "Batch &
    // Workers" section), or no `import.meta.url` to find the worker by — a
    // restricted host still gets correct, serial behavior instead of an
    // uncaught throw.
    return pool('worker-blocked', null);
  }
}

/**
 * The pool. Without workers (`reason` says why: none in this environment, or
 * none allowed to start) it has no slots and runs every job on the main
 * thread, one at a time, with the same shape, so a host never branches on
 * which one it got. That is the concrete form of "degrades gracefully": the
 * degradation lives here, once, instead of in every consumer.
 */
function createWorkerPool(size, workerUrl, maxQueueLength, timeoutMs, reason) {
  let seq = 0;
  let recoveries = 0;
  let caps = null;
  let capsPromise = null;
  // `reason`: why the pool runs on the main thread, given up on workers or
  // never had them; null while it uses them.
  let crashesInARow = 0;
  // Set by destroy(), for good: a job that was waiting then is cancelled, and
  // a later compress() rejects at once instead of waiting on a dead pool.
  let destroyed = false;
  const queue = [];
  const slots = [];

  function spawn() {
    const worker = new Worker(workerUrl, { type: 'module' });
    worker.onmessage = (e) => receive(worker, e.data);
    // Failures a cooperative postMessage protocol cannot self-report: a
    // native crash (onerror) or an undeserializable message (onmessageerror,
    // e.g. a worker that died mid-postMessage). Both are treated as fatal to
    // that worker — see crash.
    worker.onerror = () => crash(slotFor(worker), 'crashed unexpectedly');
    worker.onmessageerror = () => crash(slotFor(worker), 'sent an unreadable message');
    return worker;
  }

  // Spawn eagerly (matches the reference implementation) so a CSP-blocked
  // `new Worker()` throws here, synchronously, where createPool() can catch
  // it and fall back — rather than surfacing later on the first compress().
  try {
    for (let i = 0; i < size; i++) slots.push({ worker: spawn(), task: null, ready: false });
  } catch (err) {
    for (const slot of slots) slot.worker.terminate();
    throw err;
  }

  function slotFor(worker) {
    return slots.find((s) => s.worker === worker);
  }

  /**
   * Run a job on the main thread once the pool has given up on workers, one
   * at a time, as in the fallback pool. One still waiting its turn when the
   * pool is destroyed is cancelled.
   */
  const onMainThread = oneAtATime((file, options) => {
    if (destroyed) throw abortError();
    return compressOne(file, options);
  });

  function receive(worker, msg) {
    const slot = slotFor(worker);
    // worker.js posts `ready` once its module has loaded; see crash. A
    // retired worker's messages never get here: retire() drops its handler.
    if (msg.type === 'ready') return void (slot.ready = true);
    // Guards against a late message from a just-cancelled or just-timed-out
    // job being misattributed to whatever new job this worker slot picks up
    // next. Load-bearing, not incidental: without it, a cancelled job's
    // late result would settle the next job with the wrong image.
    if (!slot?.task || slot.task.id !== msg.id) return;

    // The worker can't read this HEIC natively: decode it here, with the
    // app's own heic-to, and hand the worker the bitmap (see worker.js).
    // Decodes queue in heic-to's one worker, so this one may wait for every
    // other worker's: the watchdog allows for that, and stays bounded.
    if (msg.type === 'decode-heic') {
      watch(slot, slots.length);
      return void decodeHeicToBitmap(msg.blob).then(
        (image) => worker.postMessage({ type: 'heic-decoded', id: msg.id, image }, [image]),
        (err) => worker.postMessage({ type: 'heic-decoded', id: msg.id, error: errorData(err) })
      );
    }
    if (msg.type === 'progress') {
      watch(slot);
      slot.task.options.onProgress?.({ progress: msg.progress, stage: msg.stage });
      return;
    }

    clearTimeout(slot.timeoutHandle);
    const task = slot.task;
    slot.task = null;
    crashesInARow = 0;
    if (msg.type === 'done') task.resolve(toResult(task.file, msg.result));
    else task.reject(fromData(msg.error));
    pump();
  }

  /** Stop a slot's worker for good: no timer, no handlers. */
  function retire(slot) {
    clearTimeout(slot.timeoutHandle);
    slot.worker.onmessage = slot.worker.onerror = slot.worker.onmessageerror = null;
    slot.worker.terminate();
  }

  /** Crash or timeout: reject the in-flight job (if any) with `error`, replace the worker. */
  function failSlot(slot, error) {
    if (!slot) return; // already replaced/cleared by a concurrent failure or destroy()
    slot.task?.reject(error);
    retire(slot);
    slot.task = null;
    slot.ready = false;
    slot.worker = spawn();
    recoveries++;
    pump();
  }

  /**
   * A worker that fails before it is ready can't load at all (a 404 or
   * blocked worker URL, a broken bundle), and every replacement would fail
   * the same way, in a loop (PKG-01). The pool then gives up on workers.
   * A worker that crashes after loading rejects its own job and is
   * replaced, but only MAX_CRASH_REPLACEMENTS times in a row.
   */
  function crash(slot, what) {
    if (!slot) return;
    if (!slot.ready) return giveUp('worker-failed-to-load');
    const error = fail('worker-crashed', `Worker ${what}`);
    if (crashesInARow++ < MAX_CRASH_REPLACEMENTS) return failSlot(slot, error);
    slot.task?.reject(error);
    slot.task = null;
    giveUp('worker-crashed-repeatedly');
  }

  /** Retire every worker; queued and in-flight jobs carry on on the main thread, in order. */
  function giveUp(why) {
    reason = why;
    const tasks = [...slots.map((slot) => slot.task).filter(Boolean), ...queue.splice(0)];
    slots.forEach(retire);
    slots.length = 0;
    for (const task of tasks) onMainThread(task.file, task.options).then(task.resolve, task.reject);
  }

  /**
   * (Re)start a busy slot's watchdog: the job has `timeoutMs`, scaled to its
   * photo, until its next message, `turns` times over when it waits its turn.
   */
  function watch(slot, turns = 1) {
    clearTimeout(slot.timeoutHandle);
    if (timeoutMs !== Infinity) {
      slot.timeoutHandle = setTimeout(() => failSlot(slot, fail('timeout', 'Compression timed out')), Math.min(timeoutMs * slot.task.scale * turns, MAX_TIMER_MS));
    }
  }

  function pump() {
    for (const slot of slots) {
      if (slot.task || queue.length === 0) continue;
      const task = queue.shift();
      slot.task = task;
      watch(slot);
      // The options a worker can be sent: a signal and a callback can't cross.
      const { signal, onProgress, ...params } = task.options;
      slot.worker.postMessage({ type: 'run', id: task.id, file: task.file, params, caps });
    }
  }

  function run(id, file, options) {
    return new Promise((resolve, reject) => {
      if (queue.length >= maxQueueLength) {
        reject(fail('queue-full', 'Pool queue is full'));
        return;
      }
      const task = { id, file, options, scale: silenceScale(file?.size * PIXELS_PER_BYTE, options), resolve, reject };
      // The header gives the real pixel count a moment later; the next
      // progress message restarts the watchdog with it.
      if (file instanceof Blob) {
        probeDimensions(file).then((size) => size && (task.scale = silenceScale(size.width * size.height, options)), () => {});
      }
      queue.push(task);
      pump();
    });
  }

  /**
   * Drop a queued task, or signal an in-flight one to stop. Unlike the
   * reference implementation, the in-flight case also settles the task and
   * frees the slot immediately — waiting for a confirmation message would
   * hang forever, since a worker that observes its own abort deliberately
   * posts nothing back (see worker.js). This is safe precisely because of
   * the stale-message guard in `receive()` above: if the worker's aborted
   * job does eventually post something, its `id` will no longer match
   * whatever this slot has moved on to, and it's discarded.
   *
   * @deprecated Pass an AbortSignal as `signal` instead: the pool never
   * hands a caller a job's id, and a signal also stops a main-thread job.
   */
  function cancel(id, signal) {
    const i = queue.findIndex((t) => t.id === id);
    if (i >= 0) {
      const [task] = queue.splice(i, 1);
      task.reject(abortError(signal));
      return;
    }
    const slot = slots.find((s) => s.task?.id === id);
    if (!slot) return;
    slot.worker.postMessage({ type: 'abort', id });
    clearTimeout(slot.timeoutHandle);
    slot.task.reject(abortError(signal));
    slot.task = null;
    pump();
  }

  function destroy() {
    destroyed = true;
    for (const task of queue.splice(0)) task.reject(abortError());
    for (const slot of slots) {
      retire(slot);
      slot.task?.reject(abortError());
    }
    slots.length = 0;
  }

  function stats() {
    return {
      size: slots.length, busy: slots.filter((s) => s.task).length, queued: queue.length, recoveries,
      mode: reason ? 'main-thread' : 'workers', reason,
    };
  }

  // Read once, at the call, as compress() reads them (RFC 0002): a copy, so a
  // caller that reuses its options object can't change a job still waiting,
  // and a value that would break the output rejects here, before any work.
  async function compress(file, options) {
    if (destroyed) throw fail('destroyed', 'Pool was destroyed');
    options = normalizeOptions(options);
    // Plain checks, not `??=`: Chrome 81 and Firefox 74 can't parse ES2021.
    if (caps == null) caps = await (capsPromise || (capsPromise = ensureCapabilities()));
    // destroy() came while this call waited for caps, as in a React
    // StrictMode mount, which destroys the first pool at once.
    if (destroyed) throw abortError();
    // SVG too: a worker can't decode it, and the main thread returns it as it is.
    if (reason || detectFormat(file || '') === 'svg') return onMainThread(file, options);
    if (options.signal?.aborted) throw abortError(options.signal);

    const id = `job-${++seq}`;
    const onAbort = () => cancel(id, options.signal);
    options.signal?.addEventListener('abort', onAbort, { once: true });
    try {
      return await run(id, file, options);
    } finally {
      options.signal?.removeEventListener('abort', onAbort);
    }
  }

  const compressMany = (files, options, onProgress) => compressBatch(files, options, onProgress, compress);

  return { compress, compressMany, cancel, destroy, stats };
}

/**
 * How many `timeoutMs` a job of this many pixels may stay silent: one per 12 MP,
 * at least one (`|| 1`: a URL source). Pixels count up to the job's
 * `maxInputPixels`, since a bigger photo is refused once its header is read, so
 * a crafted header can't stretch the watchdog to hours.
 */
const silenceScale = (pixels, options) =>
  Math.max(1, Math.min(pixels, options.maxInputPixels) / PIXELS_PER_TIMEOUT || 1);

/**
 * worker.js deliberately omits `url`/`file` from its `done` message (a
 * main-thread object URL is meaningless off-thread, and `file`/`blob` are
 * the same bytes) — reconstruct the full public `CompressResult` shape here,
 * on the main thread, the same way `compress.js`'s own pipeline does.
 */
function toResult(source, result) {
  const { blob, ...rest } = result;
  return {
    file: resultFile(source, blob, rest),
    blob,
    url: URL.createObjectURL(blob),
    ...rest,
  };
}
