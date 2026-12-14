/**
 * The page's `<img>` fallback (src/platform.js): where `createImageBitmap`
 * rejects `imageOrientation: 'from-image'`, as engines too old to know it do,
 * the main thread decodes through `<img>`, which still applies EXIF
 * orientation, and a truncated file is still refused. Its own file, because the fallback, once learned, holds for
 * the rest of the page, and each test file gets a page of its own.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { compress } from '../../src/compress.js';
import { FIXTURES, fixture } from './support/fixtures.js';
import { expectUpright } from './support/honest.js';

describe("where createImageBitmap can't orient, the page decodes through <img>", () => {
  const real = globalThis.createImageBitmap;
  let optionCalls = 0;
  beforeAll(() => {
    globalThis.createImageBitmap = (source, options) => {
      if (!options) return real(source);
      optionCalls++;
      return Promise.reject(new TypeError("The provided value 'from-image' is not a valid enum value"));
    };
  });
  afterAll(() => { globalThis.createImageBitmap = real; });

  for (const file of Object.keys(FIXTURES).filter((name) => FIXTURES[name].orientation)) {
    it(`${file} still comes out upright`, async () => {
      await expectUpright(await compress(await fixture(file)));
    });
  }

  it('still refuses a truncated JPEG, which <img> would draw half blank (COR-07)', async () => {
    await expect(compress(await fixture('photo-truncated.jpg'))).rejects.toMatchObject({ kind: 'decode' });
  });

  it('asks createImageBitmap once, then goes straight to <img>', () => {
    expect(optionCalls).toBe(1);
  });
});
