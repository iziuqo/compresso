/**
 * Speed budgets for the benchmark corpus (test/browser/benchmark.test.js).
 *
 * `COMPRESSO_SPEED` picks the mode, handed to the browser as `speedMode`
 * (see vitest.config.js):
 * - unset: each case runs once and nothing is timed, as on every pull request;
 * - `check` (the nightly job): each case runs five times and fails when its
 *   cost is more than 25% over its baseline in speed-baselines/<browser>.json;
 * - `record`: the same five runs, written as the new baselines.
 *
 * A case's cost is not milliseconds but its median time divided by the median
 * time of a fixed reference task (encode and decode one generated JPEG in the
 * same browser) timed right before each run. Shared CI machines vary a lot
 * from run to run: on GitHub's runners the same commit measured up to 61%
 * slower in WebKit on a second run (compresso.js #159), far past the 25%
 * budget. That slowness hits the reference task as much as the case, so the
 * ratio cancels it, while a slower compress() still moves the ratio.
 *
 * Five runs and a median, so one slow run (or the first run's one-time
 * capability probe) can't fail the night on its own. Baselines are per
 * browser: record them on the runner the nightly uses (test/browser/README.md).
 */
import { expect, inject } from 'vitest';
import { commands, server } from 'vitest/browser';

const MODE = inject('speedMode') || 'off';
const RUNS = 5;
/** How much slower than its baseline a case may get before the night fails. */
const SLOWDOWN_ALLOWED = 1.25;

const BASELINE_FILE = `speed-baselines/${server.browser}.json`;
const baselines = import.meta.glob('../speed-baselines/*.json', { eager: true, import: 'default' });
const baseline = baselines[`../${BASELINE_FILE}`] || {};
const recorded = {};

const median = (values) => [...values].sort((a, b) => a - b)[values.length >> 1];

/** The reference picture: fixed pseudo-random pixels, so the JPEG encoder does real work. */
const REFERENCE_SIZE = [1024, 768];
let referencePixels;

/**
 * The reference task: draw the reference picture, encode it as JPEG and decode
 * it again, with the browser's own canvas and decoder and no compresso.js code,
 * so a change to the library can't move it. Returns its time in ms.
 */
async function timeReference() {
  const [width, height] = REFERENCE_SIZE;
  if (!referencePixels) {
    referencePixels = new ImageData(width, height);
    let seed = 1;
    for (let i = 0; i < referencePixels.data.length; i++) {
      seed = (seed * 1103515245 + 12345) >>> 0; // a fixed LCG: the same pixels every run
      referencePixels.data[i] = i % 4 === 3 ? 255 : seed >>> 24;
    }
  }
  const started = performance.now();
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  canvas.getContext('2d').putImageData(referencePixels, 0, 0);
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.8));
  (await createImageBitmap(blob)).close();
  canvas.width = 0; // drop the pixels now rather than at the next collection
  return performance.now() - started;
}

/**
 * Runs `run` and returns its first result; in `check` or `record` mode, runs
 * it `RUNS` times, each after one reference task, and checks or records the
 * case's cost (median time over the reference's median time) under `name`.
 */
export async function timed(name, run) {
  if (MODE === 'off') return run();

  const times = [];
  const references = [];
  let result;
  for (let i = 0; i < RUNS; i++) {
    references.push(await timeReference());
    const started = performance.now();
    const value = await run();
    times.push(performance.now() - started);
    if (!i) result = value;
  }

  const cost = Math.round((median(times) / median(references)) * 1000) / 1000;
  console.log(`${name} in ${server.browser}: ${median(times).toFixed(1)} ms, ${cost}x the reference task (medians of ${RUNS})`);
  if (MODE === 'record') {
    recorded[name] = cost;
    // Written after every case, so the file holds every case that has run.
    // The path is relative to the package root, where Vitest runs.
    await commands.writeFile(`test/browser/${BASELINE_FILE}`, `${JSON.stringify(recorded, null, 2)}\n`);
  } else {
    expect(baseline[name], `no baseline for ${name} in ${BASELINE_FILE}: record one (test/browser/README.md)`).toBeTypeOf('number');
    expect(cost, `${name} cost ${cost}x the reference task in ${server.browser}, over ${SLOWDOWN_ALLOWED * 100}% of its ${baseline[name]}x baseline`)
      .toBeLessThanOrEqual(baseline[name] * SLOWDOWN_ALLOWED);
  }
  return result;
}
