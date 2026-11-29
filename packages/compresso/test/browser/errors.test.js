/**
 * The same bad input gives the same error from `compress()` and from the
 * pool, for every committed fixture (C2, COR-08): the same `code` and 1.x
 * `kind`, since the worker posts its error structured and the pool no longer
 * guesses from its text. Cancels are an `AbortError` on both paths, and a
 * URL that 404s is a fetch failure, not a decode one (COR-17).
 */
import { afterAll, describe, expect, it } from 'vitest';
import { compress } from '../../src/compress.js';
import { createPool } from '../../src/pool.js';
import { FIXTURES, fixture } from './support/fixtures.js';

const settled = (promise) => promise.then(() => ({ code: 'ok' }), (error) => error);
/** What a test compares: the code and kind, or `ok` for a result. */
const outcome = ({ code, kind, name }) => ({ code, kind, name });

/**
 * Bad inputs made from a fixture, each with the code both paths must give.
 * `TRUNCATED`: a cut-off file fails to decode, is refused by its header
 * (the pixel flood), or, where the engine draws what it has, succeeds; the
 * main thread's `<img>` draws more cut-off
 * files than a worker's `createImageBitmap` does, which is COR-07, not an
 * error-code difference, so only a failure's code is compared.
 */
const TRUNCATED = ['ok', 'decode-failed', 'too-large'];
const BAD_INPUTS = {
  'an option that would break the output': [async (file) => [await fixture(file), { maxWidth: 0 }], 'invalid-option'],
  'more pixels than maxInputPixels': [async (file) => [await fixture(file), { maxInputPixels: 1 }], 'too-large'],
  'bytes that are not an image, under its name and type': [
    async (file) => [new File([new Uint8Array(512).fill(7)], file, { type: FIXTURES[file].type }), {}],
    'decode-failed',
  ],
  'its first 64 bytes only': [
    async (file) => [new File([(await fixture(file)).slice(0, 64)], file, { type: FIXTURES[file].type }), {}],
    TRUNCATED,
  ],
  'a URL that 404s': [async (file) => [new URL(`/no-such-fixture/${file}`, location.href).href, {}], 'fetch-failed'],
};

const pool = createPool({ size: 1 });
afterAll(() => pool.destroy());

describe('the same bad input gives the same error from compress() and the pool, every fixture', () => {
  for (const [input, [make, code]] of Object.entries(BAD_INPUTS)) {
    describe(input, () => {
      for (const file of Object.keys(FIXTURES)) {
        it(file, async () => {
          const [source, options] = await make(file);
          const main = outcome(await settled(compress(source, options)));
          const worker = outcome(await settled(pool.compress(source, options)));
          if (code === TRUNCATED) {
            for (const path of [main, worker]) expect(TRUNCATED).toContain(path.code);
            if (main.code !== 'ok' && worker.code !== 'ok') expect(worker).toEqual(main);
            return;
          }
          expect(worker, 'the pool gives what compress() gives').toEqual(main);
          expect(main.code).toBe(code);
        });
      }
    });
  }
});

describe('cancels', () => {
  it('a pool cancel is an AbortError with kind aborted, before and during the job', async () => {
    const source = await fixture('photo.jpg');
    const early = await settled(pool.compress(source, { signal: AbortSignal.abort() }));
    expect(early).toMatchObject({ name: 'AbortError', kind: 'aborted' });
    const controller = new AbortController();
    const running = settled(pool.compress(source, { signal: controller.signal }));
    controller.abort();
    expect(await running).toMatchObject({ name: 'AbortError', kind: 'aborted' });
  });

  it("rejects with the signal's own reason on both paths, as fetch() does", async () => {
    const reason = new Error('the user left the page');
    const source = await fixture('photo.jpg');
    expect(await settled(compress(source, { signal: AbortSignal.abort(reason) }))).toBe(reason);
    expect(await settled(pool.compress(source, { signal: AbortSignal.abort(reason) }))).toBe(reason);
  });
});

describe('messages', () => {
  it('name the cause, link the docs, and keep the cause', async () => {
    const error = await settled(compress(new File([new Uint8Array(512).fill(7)], 'broken.jpg', { type: 'image/jpeg' })));
    expect(error).toMatchObject({ name: 'CompressoError', code: 'decode-failed', kind: 'decode' });
    expect(error.message).toBe('Failed to load image (https://compresso.izaias.xyz/docs/errors#decode-failed)');
    expect(error.cause).toBeDefined();
  });

  it('a 404 names the URL and its status', async () => {
    const error = await settled(compress(new URL('/no-such-fixture/photo.jpg', location.href).href));
    expect(error.message).toMatch(/no-such-fixture\/photo\.jpg: 404 /);
  });
});
