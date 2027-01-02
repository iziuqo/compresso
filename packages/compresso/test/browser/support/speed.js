/**
 * Speed budgets for the benchmark corpus (test/browser/benchmark.test.js).
 *
 * `COMPRESSO_SPEED` picks the mode, handed to the browser as `speedMode`
 * (see vitest.config.js):
 * - unset: each case runs once and nothing is timed, as on every pull request;
 * - `check` (the nightly job): each case runs five times and fails when the
 *   median is more than 25% over its baseline in speed-baselines/<browser>.json;
 * - `record`: the same five runs, written as the new baselines.
 *
 * Five runs and a median, so one slow run on a shared CI machine (or the
 * first run's one-time capability probe) can't fail the night on its own.
 * Baselines are per browser and per machine: record them on the runner the
 * nightly uses (see test/browser/README.md).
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

/**
 * Runs `run` and returns its first result; in `check` or `record` mode, runs
 * it `RUNS` times and checks or records the median time under `name`.
 */
export async function timed(name, run) {
  const times = [];
  let result;
  for (let i = 0; i < (MODE === 'off' ? 1 : RUNS); i++) {
    const started = performance.now();
    const value = await run();
    times.push(performance.now() - started);
    if (!i) result = value;
  }
  if (MODE === 'off') return result;

  const ms = Math.round(median(times) * 10) / 10;
  console.log(`${name} in ${server.browser}: ${ms} ms (median of ${RUNS})`);
  if (MODE === 'record') {
    recorded[name] = ms;
    // Written after every case, so the file holds every case that has run.
    // The path is relative to the package root, where Vitest runs.
    await commands.writeFile(`test/browser/${BASELINE_FILE}`, `${JSON.stringify(recorded, null, 2)}\n`);
  } else {
    expect(baseline[name], `no baseline for ${name} in ${BASELINE_FILE}: record one (test/browser/README.md)`).toBeTypeOf('number');
    expect(ms, `${name} took ${ms} ms in ${server.browser}, over ${SLOWDOWN_ALLOWED * 100}% of its ${baseline[name]} ms baseline`)
      .toBeLessThanOrEqual(baseline[name] * SLOWDOWN_ALLOWED);
  }
  return result;
}
