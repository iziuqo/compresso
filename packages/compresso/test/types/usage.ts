/**
 * Type-level exercise of the documented public API — README Quick Start,
 * Options, and "Batch & Workers" — against the hand-written declarations in
 * types/. Never executed; compiled with `npm run test:types` (tsc --noEmit)
 * to catch drift between the README and the declarations.
 */
import {
  CompressoError,
  compress,
  compressFile,
  compressMany,
  compressMultiple,
  createCompressor,
  decodeHeic,
  detectFormat,
  formatBytes,
  getBestFormat,
  isFormatSupported,
  isHeicSource,
} from 'compresso.js';

import { CompressoError as PoolCompressoError, createPool, defaultPoolSize, isPoolSupported } from 'compresso.js/pool';
import type { ErrorCode } from 'compresso.js';

import type {
  CompressOptions,
  CompressResult,
  MultiProgressEvent,
  ProgressEvent,
} from 'compresso.js';

import { allocateBudget, fitVideo, planVideo } from 'compresso.js/plan';

import type { VideoDecision, VideoHost, VideoSettings, VideoSource } from 'compresso.js/plan';

import { canCompressVideo, compressVideo } from 'compresso.js/video';
import type { CompressVideoResult, VideoSupport } from 'compresso.js/video';

import type {
  CompressManyResult,
  ErrorKind,
  Pool,
  PoolOptions,
  PoolStats,
} from 'compresso.js/pool';

const file = new File([new ArrayBuffer(8)], 'photo.jpg', { type: 'image/jpeg' });

// Every documented option — README Options table + types/index.d.ts.
const options: CompressOptions = {
  quality: 0.8,
  maxWidth: 1920,
  maxHeight: Infinity,
  format: 'webp',
  maxSizeMB: 2,
  maxInputPixels: 100_000_000,
  backgroundColor: '#ffffff',
  preserveAspectRatio: true,
  signal: new AbortController().signal,
  onProgress(event: ProgressEvent) {
    console.log(`[${event.stage}] ${event.progress}`);
  },
};

async function compressOne(): Promise<CompressResult> {
  const result = await compress(file, options);
  const {
    file: optimized,
    blob,
    url,
    width,
    height,
    originalWidth,
    originalHeight,
    originalSize,
    compressedSize,
    savings,
    format,
    mimeType,
    missedTarget,
    kept,
    reason,
  } = result;
  const flagged: boolean = missedTarget;
  const untouched: boolean = kept;
  const why: 'not-smaller' | 'unsupported-format' | 'animated' | 'vector' | null = reason;
  console.log(
    `${savings}% smaller`,
    optimized,
    blob,
    url,
    width,
    height,
    originalWidth,
    originalHeight,
    originalSize,
    compressedSize,
    format,
    mimeType,
    flagged,
    untouched,
    why,
  );
  return result;
}

async function acceptedSources(): Promise<void> {
  await compress(file);
  await compress(new Blob([new ArrayBuffer(8)], { type: 'image/png' }));
  await compress('https://example.com/photo.jpg');
  await compressFile(file, { quality: 0.5 });

  for (const fmt of ['jpeg', 'png', 'webp', 'avif', 'auto'] as const) {
    await compress(file, { format: fmt });
  }
}

async function compressManyFiles(): Promise<CompressResult[]> {
  return compressMultiple([file, file], {
    quality: 0.8,
    onProgress(event) {
      // The declared onProgress is an intersection of both callbacks, so the
      // contextual parameter type is the union — narrow for the multi-only
      // fields.
      if ('fileIndex' in event) {
        console.log(
          `${event.fileIndex + 1}/${event.totalFiles} — ${Math.round(event.overallProgress * 100)}%`,
        );
      } else {
        console.log(`[${event.stage}] ${event.progress}`);
      }
    },
  });
}

async function compressManyOnTheMainThread(list: FileList): Promise<void> {
  const results: CompressManyResult[] = await compressMany(list, { quality: 0.8 }, (event) => {
    console.log(event.fileIndex, event.overallProgress);
  });
  const kinds: (ErrorKind | undefined)[] = results.map((r) => (r.status === 'rejected' ? r.reason.kind : undefined));
  const destroyed: ErrorKind = 'destroyed';
  console.log(kinds, destroyed, await compressMany(new Set([file])));
}

async function errorsWithCodes(source: File): Promise<void> {
  try {
    await compress(source);
  } catch (error) {
    if (error instanceof CompressoError || error instanceof PoolCompressoError) {
      const code: ErrorCode = error.code;
      const kind: ErrorKind = error.kind;
      console.error(code, kind, error.message, error.cause);
    } else if (error instanceof Error && error.name === 'AbortError') {
      console.log('cancelled');
    }
  }
  const destroyed: ErrorCode = 'destroyed';
  console.log(destroyed);
}

function reusableCompressor(): void {
  const compressor = createCompressor({ quality: 0.8, format: 'avif' });
  console.log(compressor.compressMultiple([file]), compressor.compressMany([file]));
  void compressor.compress(file);
}

async function helpers(): Promise<void> {
  console.log(
    formatBytes(originalSizeGuess(64 * 1024 * 1024)),
    isFormatSupported('webp'),
    getBestFormat(),
    detectFormat(file),
    isHeicSource(file),
  );

  const previewBlob: Blob = await decodeHeic(file);
  console.log(previewBlob);
}

function originalSizeGuess(bytes: number): number {
  return bytes;
}

function poolSetup(): void {
  console.log(isPoolSupported(), defaultPoolSize());

  const poolOptions: PoolOptions = {
    size: 2,
    workerUrl: '/static/compresso-worker.js',
    heicToUrl: '/static/heic-to.wasm',
    maxQueueLength: 16,
    timeoutMs: 30_000,
  };
  const pool: Pool = createPool(poolOptions);
  console.log(pool);
}

async function batchAndWorkers(): Promise<File[]> {
  const pool = createPool();
  const uploads: File[] = [];

  const results = await pool.compressMany(
    [file, file],
    { quality: 0.8, format: 'webp' },
    (event: MultiProgressEvent) => {
      console.log(
        `${event.fileIndex + 1}/${event.totalFiles} — ${Math.round(event.overallProgress * 100)}%`,
      );
    },
  );

  for (const result of results) {
    if (result.status === 'fulfilled') {
      uploads.push(result.value.file);
    } else {
      const kind: ErrorKind | undefined = result.reason.kind;
      console.error('One file failed:', result.reason, kind);
    }
  }

  const settled: CompressManyResult[] = results;
  console.log(settled);

  void (await pool.compress(file, { quality: 0.5 }));
  const input = document.createElement('input');
  void (await pool.compressMany(input.files!, { signal: new AbortController().signal }));
  pool.cancel('job-id');

  const statistics: PoolStats = pool.stats();
  const { size, busy, queued, recoveries } = statistics;
  console.log(size, busy, queued, recoveries);

  pool.destroy();
  return uploads;
}

void compressOne();
void acceptedSources();
void compressManyFiles();
void compressManyOnTheMainThread(document.createElement('input').files!);
void reusableCompressor();
void helpers();
void poolSetup();
void batchAndWorkers();

// README "Bring your own encoder": the video planner.
async function videoPlanner(): Promise<VideoDecision<string>> {
  const source: VideoSource = {
    width: 3840,
    height: 2160,
    fps: 30,
    durationMs: 60_000,
    hasAudio: true,
    originalSize: 360_000_000,
  };
  const [targetBytes] = allocateBudget(10_000_000, [source.originalSize]);
  const settings: VideoSettings | null = fitVideo(source, { codecs: ['hevc'], targetBytes });
  // With a floor measured by `planVideo` (bits per pixel per frame).
  const floored: VideoSettings | null = fitVideo(source, { codecs: ['hevc'], targetBytes }, 1.2, 0.034);
  void floored;
  console.log(settings?.videoBitrate);

  const host: VideoHost<string> = {
    source,
    codecs: ['hevc', 'h264'],
    encode: async ({ width, height, fps, videoBitrate, audioBitrate }, { signal, onProgress }) => {
      console.log(width, height, fps, videoBitrate, audioBitrate, signal?.aborted);
      onProgress?.(1);
      return { result: 'file:///out.mp4', bytes: 9_000_000 };
    },
    keep: async () => 'file:///in.mp4',
    discard: () => {},
  };
  return planVideo(host, { codecs: ['hevc', 'h264'], targetBytes, audio: true, maxFps: 30 });
}
void videoPlanner();

// What the declarations must reject.
// @ts-expect-error 'gif' is not a documented output format
void compress(file, { format: 'gif' });

// @ts-expect-error quality must be a number
void compress(file, { quality: 'high' });

// @ts-expect-error unknown options are rejected
void compress(file, { maxWidthpx: 1920 });

// @ts-expect-error workerUrl must be a string or URL
void createPool({ workerUrl: 123 });

void planVideo(
  {
    source: {} as VideoSource,
    codecs: ['h264'],
    // @ts-expect-error a video host must report the encoded size
    encode: async () => ({ result: 1 }),
    keep: async () => 1,
  },
  { codecs: ['h264'] },
);

// README "Video in the browser".
async function clipUnder8MB(clip: File): Promise<File | null> {
  const support: VideoSupport = await canCompressVideo(clip, { codecs: ['hevc', 'h264'] });
  if (!support.supported) return null;
  const result: CompressVideoResult = await compressVideo(clip, { maxSizeMB: 8, codecs: support.codecs, onProgress: (p: number) => void p });
  const bitrate: number | undefined = result.settings?.videoBitrate;
  void [bitrate, result.kept, result.missedTarget, result.durationMs];
  return result.file;
}
void clipUnder8MB;
// @ts-expect-error: MP4 output takes H.264, HEVC, VP9 or AV1
void compressVideo(new Blob(), { codecs: ['mpeg2'] });
