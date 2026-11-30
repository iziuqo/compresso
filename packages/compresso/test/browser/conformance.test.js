/**
 * The conformance suite (test/conformance/invariants.js) in real engines:
 * each of the seven promises on each path it applies to, one test apiece.
 * The browser project runs it on src/, the dist project on the build; the
 * device lab page runs the same file (lab/checks.mjs, check `conformance`).
 */
import { describe, expect, it } from 'vitest';
import { server } from 'vitest/browser';
import { compress } from '../../src/index.js';
import { createPool } from '../../src/pool.js';
import { planPhoto } from '../../src/plan.js';
import { APPLIES, INVARIANTS, check } from '../conformance/invariants.js';

const lib = { compress, createPool, planPhoto };
/** The pool path is skipped on Linux WebKit, as in pool.test.js: its CI build drops the connection under real workers. */
const skip = (path) => path === 'pool' && server.browser === 'webkit';

describe.each(INVARIANTS)('conformance: %s', (invariant) => {
  it.each(APPLIES[invariant])('on the %s path', { timeout: 60_000 }, async (path) => {
    if (skip(path)) return;
    expect(await check(invariant, path, lib), `${invariant} on ${path}`).toEqual([]);
  });
});
