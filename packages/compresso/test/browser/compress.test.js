import { describe, expect, it } from 'vitest';
import { compress } from '../../src/compress.js';
import { fixture } from './support/fixtures.js';
import { expectHonestResult } from './support/honest.js';
import { itTracked } from './support/known-bugs.js';

describe('compress() — real decode, committed fixtures (every CI run, every engine)', () => {
  it('compresses a JPEG, respecting the never-bigger guarantee', async () => {
    const file = await fixture('sample.jpg');
    const result = await compress(file, { format: 'auto' });
    expect(result.originalWidth).toBe(64);
    expect(result.originalHeight).toBe(64);
    expect(result.compressedSize).toBeGreaterThan(0);
    expect(result.compressedSize).toBeLessThanOrEqual(result.originalSize);
    await expectHonestResult(result, file);
  });

  it('compresses a PNG via auto-format, respecting the never-bigger guarantee', async () => {
    // format: 'auto' never resolves to 'png' (getBestFormat only picks avif/webp/
    // jpeg), so the never-bigger guarantee is in force here even though the
    // source is a PNG — unlike the explicit-format case below.
    const file = await fixture('sample.png');
    const result = await compress(file, { format: 'auto' });
    expect(result.originalWidth).toBe(64);
    expect(result.originalHeight).toBe(64);
    expect(result.format).not.toBe('png');
    expect(result.compressedSize).toBeLessThanOrEqual(result.originalSize);
    await expectHonestResult(result, file);
  });

  it('keeps a PNG as PNG on request, exempt from the never-bigger guarantee', async () => {
    // PNG ignores quality, so a size search can't shrink it — this is the one
    // documented, deliberate exception to the invariant the other tests assert.
    const file = await fixture('sample.png');
    const result = await compress(file, { format: 'png' });
    expect(result.mimeType).toBe('image/png');
    expect(result.originalWidth).toBe(64);
    expect(result.originalHeight).toBe(64);
    await expectHonestResult(result, file);
  });

  itTracked('compress/untyped-heic', 'decodes HEIC input (native on WebKit, lazy WASM elsewhere) and compresses it', async () => {
    const file = await fixture('sample.heic', { type: '' }); // no MIME — matches a typical iPhone upload
    const result = await compress(file, { format: 'auto' });
    expect(result.originalWidth).toBe(64);
    expect(result.originalHeight).toBe(64);
    expect(result.compressedSize).toBeGreaterThan(0);
    await expectHonestResult(result, file);
  });

  it('decodes HEIC that says nothing of itself, by its bytes, as Windows and Android hand it over', async () => {
    const file = await fixture('sample.heic', { type: '', name: 'image' });
    for (const source of [file, new Blob([file])]) {
      const result = await compress(source, { format: 'jpeg' });
      expect([result.originalWidth, result.originalHeight]).toEqual([64, 64]);
    }
  });

  it('decodes AVIF input and compresses it, respecting the never-bigger guarantee', async () => {
    // Notably exercises the "no re-encode in the target format beats the
    // source" fallback on WebKit, where auto falls back to JPEG and AVIF's
    // own encoding is typically more efficient than JPEG can match at any
    // quality — compress() returns the AVIF source unchanged in that case,
    // honestly relabeled as its own format. See CHANGELOG.md's [Unreleased]
    // "Fixed" entry for the bug this used to hit before that fallback existed.
    const file = await fixture('sample.avif');
    const result = await compress(file, { format: 'auto' });
    expect(result.originalWidth).toBe(64);
    expect(result.originalHeight).toBe(64);
    expect(result.compressedSize).toBeLessThanOrEqual(result.originalSize);
    await expectHonestResult(result, file);
  });
});
