import { beforeEach, describe, expect, it, vi } from 'vitest';

// The main entry's compressMany(): batching, not image work, is under test,
// so compress.js is mocked as in pool.test.js.
vi.mock('../src/compress.js', () => ({ compress: vi.fn() }));

const { compress: mockCompress } = await import('../src/compress.js');
const { compressMany, compressMultiple, createCompressor } = await import('../src/index.js');

beforeEach(() => {
  mockCompress.mockReset();
});

describe('compressMany() — main entry', () => {
  it('runs one file at a time, in order, with one allSettled-shaped outcome per file', async () => {
    let running = 0;
    const order = [];
    mockCompress.mockImplementation(async (file) => {
      expect(running++).toBe(0); // never two at once on the main thread
      await new Promise((resolve) => setTimeout(resolve, 1));
      running--;
      order.push(file);
      if (file === 'fails') throw Object.assign(new Error('boom'), { kind: 'decode' });
      return `ok:${file}`;
    });

    await expect(compressMany(['a', 'fails', 'c'])).resolves.toEqual([
      { status: 'fulfilled', value: 'ok:a' },
      { status: 'rejected', reason: expect.objectContaining({ kind: 'decode' }) },
      { status: 'fulfilled', value: 'ok:c' },
    ]);
    expect(order).toEqual(['a', 'fails', 'c']);
  });

  it('takes a FileList, or any other iterable or array-like', async () => {
    mockCompress.mockImplementation(async (file) => file);
    const expected = [{ status: 'fulfilled', value: 'a' }, { status: 'fulfilled', value: 'b' }];
    await expect(compressMany({ 0: 'a', 1: 'b', length: 2 })).resolves.toEqual(expected);
    await expect(compressMany(new Set(['a', 'b']))).resolves.toEqual(expected);
  });

  it('rejects for an argument that is not a list of files, without compressing', async () => {
    for (const notFiles of ['nope', 42, {}, null]) {
      await expect(compressMany(notFiles)).rejects.toThrow(TypeError);
    }
    expect(mockCompress).not.toHaveBeenCalled();
  });

  it('passes the options to every file and reports the batch progress, as the pool does', async () => {
    mockCompress.mockImplementation(async (file, options) => {
      options.onProgress({ progress: 1, stage: 'done' });
      return file;
    });
    const events = [];
    const signal = new AbortController().signal;
    await compressMany(['a', 'b'], { quality: 0.5, signal }, (event) => events.push(event));
    expect(mockCompress).toHaveBeenCalledWith('a', expect.objectContaining({ quality: 0.5, signal }));
    expect(events).toEqual([
      { progress: 1, stage: 'done', fileIndex: 0, totalFiles: 2, overallProgress: 0.5 },
      { progress: 1, stage: 'done', fileIndex: 1, totalFiles: 2, overallProgress: 1 },
    ]);
  });

  it('is on createCompressor() too, with its defaults', async () => {
    mockCompress.mockImplementation(async (file) => file);
    await createCompressor({ quality: 0.3 }).compressMany(['a'], { format: 'webp' });
    expect(mockCompress).toHaveBeenCalledWith('a', expect.objectContaining({ quality: 0.3, format: 'webp' }));
  });
});

describe('compressMultiple() — deprecated, kept as it was', () => {
  it('resolves with the results in order, reporting the batch progress through options.onProgress', async () => {
    mockCompress.mockImplementation(async (file, options) => {
      options.onProgress({ progress: 0.5, stage: 'compressing' });
      options.onProgress({ progress: 1, stage: 'done' }); // as compress() always ends
      return `ok:${file}`;
    });
    const events = [];
    await expect(compressMultiple(['a', 'b'], { onProgress: (event) => events.push(event) })).resolves.toEqual(['ok:a', 'ok:b']);
    expect(events.map((event) => [event.fileIndex, event.overallProgress])).toEqual([[0, 0.25], [0, 0.5], [1, 0.75], [1, 1]]);
  });

  it('rejects with the first failure and compresses nothing after it', async () => {
    const boom = new Error('boom');
    mockCompress.mockImplementation(async (file) => {
      if (file === 'fails') throw boom;
      return file;
    });
    await expect(compressMultiple(['a', 'fails', 'c'])).rejects.toBe(boom);
    expect(mockCompress.mock.calls.map(([file]) => file)).toEqual(['a', 'fails']);
  });
});
