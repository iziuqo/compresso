/**
 * The error factory (errors.js), cancels (host.js's `abortError`) and URL
 * fetches (source.js's `blobOf`), in plain Node: every failure has a stable
 * code, its 1.x kind, a docs link and its cause (C2, COR-08, COR-17, API-04).
 * test/browser/errors.test.js checks both paths agree in a real engine.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CompressoError, errorData, fail, fromData, typeError } from '../src/errors.js';
import { abortError, throwIfAborted } from '../src/host.js';
import { blobOf } from '../src/source.js';
import { normalizeOptions } from '../src/options.js';
import { compress } from '../src/compress.js';

const DOCS = 'https://compresso.izaias.xyz/docs/errors#';

describe('fail()', () => {
  it('makes a CompressoError with its code, 1.x kind, docs link and cause', () => {
    const cause = new Error('raw');
    const error = fail('decode-failed', "Couldn't decode.", cause);
    expect(error).toBeInstanceOf(CompressoError);
    expect(error).toBeInstanceOf(Error);
    expect(error).toMatchObject({ name: 'CompressoError', code: 'decode-failed', kind: 'decode', cause });
    expect(error.message).toBe(`Couldn't decode. (${DOCS}decode-failed)`);
  });

  it.each([
    ['fetch-failed', 'decode'], ['decode-failed', 'decode'], ['heic-codec-missing', 'decode'],
    ['unsupported-environment', 'generic'], ['too-large', 'too-large'], ['queue-full', 'queue-full'],
    ['timeout', 'timeout'], ['destroyed', 'destroyed'], ['encode-failed', 'generic'],
    ['worker-crashed', 'generic'], ['invalid-source', 'generic'],
  ])('keeps the 1.x kind of %s: %s', (code, kind) => {
    expect(fail(code, 'x').kind).toBe(kind);
  });

});

describe('typeError()', () => {
  it('stays a TypeError, with a code and the docs link', () => {
    const error = typeError('invalid-option', 'quality must be from 0 to 1, got high');
    expect(error).toBeInstanceOf(TypeError);
    expect(error).toMatchObject({ code: 'invalid-option', message: `quality must be from 0 to 1, got high (${DOCS}invalid-option)` });
  });

  it("is what an option that would break the output throws (C1's checks)", () => {
    expect(() => normalizeOptions({ maxWidth: 0 })).toThrow(expect.objectContaining({ name: 'TypeError', code: 'invalid-option' }));
  });
});

describe('errorData() and fromData()', () => {
  it('rebuild the same error across postMessage, without its cause', () => {
    const original = fail('too-large', 'Too big.', new Error('raw'));
    const data = errorData(original);
    expect(data).toEqual({ code: 'too-large', message: original.message });
    const rebuilt = fromData(structuredClone(data));
    expect(rebuilt).toBeInstanceOf(CompressoError);
    expect(rebuilt).toMatchObject({ name: 'CompressoError', code: 'too-large', kind: 'too-large', message: original.message });
  });
});

describe('abortError()', () => {
  it("is an AbortError with the 1.x kind: 'aborted' when there is no signal or no reason", () => {
    for (const error of [abortError(), abortError({ aborted: true })]) {
      expect(error).toBeInstanceOf(DOMException);
      expect(error).toMatchObject({ name: 'AbortError', kind: 'aborted' });
    }
  });

  it("is the signal's own reason, as fetch() rejects", () => {
    const reason = new Error('user left');
    expect(abortError(AbortSignal.abort(reason))).toBe(reason);
    expect(abortError(AbortSignal.abort(reason)).kind).toBeUndefined();
  });

  it("is the browser's default reason, an AbortError, tagged with the 1.x kind", () => {
    const signal = AbortSignal.abort();
    expect(abortError(signal)).toBe(signal.reason);
    expect(signal.reason).toMatchObject({ name: 'AbortError', kind: 'aborted' });
  });

  it('is an Error named AbortError where there is no DOMException (React Native)', () => {
    vi.stubGlobal('DOMException', undefined);
    try {
      expect(abortError()).toMatchObject({ name: 'AbortError', kind: 'aborted' });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('is what throwIfAborted() throws, only once aborted', () => {
    expect(() => throwIfAborted(new AbortController().signal)).not.toThrow();
    const reason = new Error('stop');
    expect(() => throwIfAborted(AbortSignal.abort(reason))).toThrow(reason);
  });
});

describe('blobOf()', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('returns a Blob as it is, without fetching', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const blob = new Blob(['x']);
    await expect(blobOf(blob)).resolves.toBe(blob);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('reports a 404 as a fetch failure, not a decode one (COR-17)', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('Not found', { status: 404 })));
    await expect(blobOf('https://example.com/missing.jpg')).rejects.toMatchObject({
      code: 'fetch-failed',
      message: expect.stringContaining('missing.jpg: 404'),
    });
  });

  it('reports a network or CORS error as a fetch failure, with it as the cause', async () => {
    const cause = new TypeError('Failed to fetch');
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(cause));
    await expect(blobOf('https://example.com/photo.jpg')).rejects.toMatchObject({ code: 'fetch-failed', cause });
  });

  it('refuses a source that is neither a Blob nor a URL', async () => {
    await expect(blobOf(42)).rejects.toMatchObject({ code: 'invalid-source' });
  });
});

describe('compress() outside a browser', () => {
  it("rejects with code 'unsupported-environment'", async () => {
    await expect(compress(new Blob(['x']))).rejects.toMatchObject({ code: 'unsupported-environment', kind: 'generic' });
  });
});
