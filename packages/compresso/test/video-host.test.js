/**
 * compresso.js/video's guard against broken encoders, in Node, with a fake
 * Mediabunny. Real iPhones showed the two faults this stands in for: Safari
 * on iOS 16.4–17.x ignoring the bitrate (21–74 times it) and iOS 16.4 writing
 * an MP4 with no picture. The fake lets each fault happen on cue, which no
 * test browser can do; test/browser/video.test.js covers real encodes.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const MB = 1024 * 1024;
/** The fault the fake encoder has: none, a runaway bitrate, a bitrate floor (Safari 26) or no picture. */
let fault;
/** Whether the fake's two-second test encode runs away too (as on iOS 16.4–17.x). */
let testEncodeRunsAway;
/** What each fake MP4 holds, by its byte length (the fake's files are opaque bytes). */
const contents = new Map();
/** The fake outputs made so far (test encodes included). */
let made;
/** The source's sound track (null: none), and the sound option each conversion got. */
let sound;
let soundOptions;
/** The frame height each conversion was asked for. */
let heights;
/** Whether the `decoder-once` fault has failed its one conversion yet. */
let decoderFailed;
/** The `hardwareAcceleration` hint each conversion was given. */
let hints;
/** Called by the `software-aborts` fault as its software retry starts: the user cancels then. */
let onSoftwareRetry;

/** A fake MP4 of `bytes` bytes holding `packets` video packets over `seconds`. */
function fakeMp4(bytes, packets, seconds) {
  contents.set(bytes, { packets, seconds });
  made.push(bytes);
  return new ArrayBuffer(bytes);
}

vi.mock('mediabunny', () => {
  class Quality { constructor({ bitrate }) { this.bitrate = bitrate; } }
  class BufferTarget { buffer = null; }
  class Mp4OutputFormat { getSupportedAudioCodecs() { return ['aac', 'opus', 'ac3']; } }
  class BlobSource { constructor(blob) { this.bytes = blob.size; } }
  class BufferSource { constructor(buffer) { this.bytes = buffer.byteLength; } }
  /** The source clip is 10 s; any other size is a fake output looked up in `contents`. */
  class Input {
    constructor({ source }) { this.held = contents.get(source.bytes) ?? { packets: 300, seconds: 10 }; }
    async getPrimaryVideoTrack() {
      const { packets, seconds } = this.held;
      return packets === 0 ? null : {
        displayWidth: 1920, displayHeight: 1080, canDecode: async () => true,
        computePacketStats: async () => ({ packetCount: packets, averagePacketRate: 30 }),
        computeDuration: async () => seconds,
      };
    }
    async getPrimaryAudioTrack() { return sound; }
    async computeDuration() { return this.held.seconds; }
    dispose() {}
  }
  class Output {
    state = 'pending';
    constructor({ target }) { this.target = target; }
    addVideoTrack() {}
    async start() {}
    /** Only the test encode finalises an Output by hand: 2 s asked at 1 Mbps (250,000 bytes). */
    async finalize() { this.target.buffer = fakeMp4(testEncodeRunsAway ? 250_000 * 21 + 1 : 250_001, 60, 2); this.state = 'finalized'; }
    async cancel() {}
  }
  class VideoSampleSource { async add() {} }
  class VideoSample { close() {} }
  const Conversion = {
    async init({ output, video, audio }) {
      soundOptions.push(audio);
      hints.push(video.hardwareAcceleration);
      return {
        isValid: true, discardedTracks: [],
        async execute() {
          // Firefox on Windows: its decoder fails with an EncodingError, once or every time.
          this.onProgress?.(0); // as Mediabunny does when a conversion starts
          // Firefox on Windows: its encoder fails on the hardware path; `software-broken` has no software path either.
          const software = video.hardwareAcceleration === 'prefer-software';
          if (fault === 'software-broken' && software) throw new Error('no software encoder');
          if (fault === 'software-aborts' && software) { onSoftwareRetry(); throw new Error('cancelled'); }
          if (fault === 'decoder' || (fault === 'decoder-once' && !decoderFailed) || (['encoder', 'software-broken', 'software-aborts'].includes(fault) && !software)) {
            this.onProgress?.(0.4); // it fails midway
            decoderFailed = true;
            throw Object.assign(new Error('The given encoding is not supported.'), { name: 'EncodingError' });
          }
          const planned = Math.ceil((video.quality?.bitrate ?? 0) * 10 / 8);
          heights.push(video.height);
          // The floor: 0.25 bits per pixel per frame, near the 0.21 iOS 26 wrote for a 1080p30 clip, so this 16 MB one would grow.
          const floored = Math.ceil((0.25 * (video.width ?? 1920) * (video.height ?? 1080) * 30 * 10) / 8);
          output.target.buffer = fault === 'runaway' ? fakeMp4(planned * 21 + 3, 300, 10)
            : fault === 'floor' ? fakeMp4(Math.max(planned, floored) + 7, 300, 10)
            : fault === 'no-picture' ? fakeMp4(202_097, 0, 10)
            : fakeMp4(planned + 5, 300, 10);
          output.state = 'finalized';
        },
        cancel() {},
      };
    },
  };
  return {
    ALL_FORMATS: [], Quality, BufferTarget, Mp4OutputFormat, BlobSource, BufferSource, Input, Output, VideoSampleSource, VideoSample, Conversion,
    canEncodeVideo: async () => true, canEncodeAudio: async () => true,
  };
});

/** A fresh copy of the module, so its once-a-page test encode runs again. */
const load = async () => { vi.resetModules(); return import('../src/compress-video.js'); };
/** The 10 s, 16 MB 1080p30 source clip. */
const source = () => new File([new ArrayBuffer(16 * MB)], 'clip.mov', { type: 'video/quicktime' });

beforeEach(() => {
  vi.stubGlobal('VideoEncoder', class {});
  vi.stubGlobal('VideoDecoder', class {});
  fault = null;
  testEncodeRunsAway = false;
  made = [];
  sound = null;
  soundOptions = [];
  hints = [];
  heights = [];
  decoderFailed = false;
});
afterEach(() => vi.unstubAllGlobals());

describe('compressVideo with a broken encoder', () => {
  it('compresses as usual with an honest one', async () => {
    const { compressVideo } = await load();
    const result = await compressVideo(source());
    expect(result.kept).toBe(false);
    expect(result.file.name).toBe('clip.mp4');
    expect(result.size).toBeLessThan(16 * MB);
  });

  it('never returns a file with no picture, and blames the file', async () => {
    // The test encode passed, so the file is to blame (no reason); a browser
    // whose test encode fails never gets this far (next test).
    const { compressVideo } = await load();
    fault = 'no-picture';
    const error = await compressVideo(source()).catch((e) => e);
    expect(error.message).toMatch(/made no picture; the file may be damaged/);
    expect(error.reason).toBeUndefined();
  });

  it('steps the frame down for an encoder with a bitrate floor, instead of keeping the source', async () => {
    const { compressVideo } = await load();
    fault = 'floor';
    const result = await compressVideo(source());
    expect(heights).toEqual([1080, 1080, 720]);
    expect(result.kept).toBe(false);
    expect(result.size).toBeLessThan(16 * MB);
  });

  it('tries a conversion once more when the codec fails with an EncodingError midway', async () => {
    const { compressVideo } = await load();
    fault = 'decoder-once';
    const seen = [];
    const result = await compressVideo(source(), { onProgress: (p) => seen.push(p) });
    expect(seen).toEqual([...seen].sort((x, y) => x - y)); // the retry never moves progress back
    expect(hints).toEqual([undefined, 'prefer-software']); // one conversion each: the failed try, then software
    expect(result.kept).toBe(false);
  });

  it('runs the retry on software codecs, which the encoder fault needs', async () => {
    const { compressVideo } = await load();
    fault = 'encoder';
    const result = await compressVideo(source());
    expect(hints).toEqual([undefined, 'prefer-software']);
    expect(result.kept).toBe(false);
  });

  it('rejects as aborted, not with the codec error, when the user cancels during the retry', async () => {
    const { compressVideo } = await load();
    fault = 'software-aborts';
    const controller = new AbortController();
    onSoftwareRetry = () => controller.abort();
    const error = await compressVideo(source(), { signal: controller.signal }).catch((e) => e);
    expect(error.name).toBe('AbortError');
  });

  it('rejects with the first error when the software retry fails too', async () => {
    const { compressVideo } = await load();
    fault = 'software-broken';
    const error = await compressVideo(source()).catch((e) => e);
    expect(error.name).toBe('EncodingError');
    expect(hints).toEqual([undefined, 'prefer-software']);
  });

  it('rejects when the codec fails twice', async () => {
    const { compressVideo } = await load();
    fault = 'decoder';
    const error = await compressVideo(source()).catch((e) => e);
    expect(error.name).toBe('EncodingError');
    expect(soundOptions).toHaveLength(2);
  });

  it('never rejects an honest encoder for size alone: the planner corrects it', async () => {
    // Chrome on Android overshoots about 2 times at 60 fps; a faster clip
    // could pass 4. The second pass divides the bitrate by the overshoot,
    // and the never-bigger rule keeps the source if that misses too.
    const { compressVideo } = await load();
    fault = 'runaway';
    const result = await compressVideo(source());
    expect(result.size).toBeLessThanOrEqual(16 * MB);
    expect(soundOptions).toHaveLength(2); // two encodes: the second corrected
  });

  it('says no-encoder up front when the test encode runs away, and does it once a page', async () => {
    const { canCompressVideo, compressVideo } = await load();
    testEncodeRunsAway = true;
    expect(await canCompressVideo()).toEqual({ supported: false, codecs: [], reason: 'no-encoder' });
    expect(await canCompressVideo(source())).toMatchObject({ reason: 'no-encoder' });
    await expect(compressVideo(source())).rejects.toMatchObject({ reason: 'no-encoder' });
    expect(made).toHaveLength(1); // one test encode, however often it is asked
  });

  it('copies sound the browser can\'t decode, instead of dropping it', async () => {
    // Re-encoding to AAC needs a decoder: Mediabunny drops a track it can't
    // decode without an error, which would leave a silent MP4.
    const { compressVideo } = await load();
    sound = {
      codec: 'ac3', numberOfChannels: 2, sampleRate: 48_000, canDecode: async () => false,
      computePacketStats: async () => ({ averageBitrate: 192_000 }),
    };
    await compressVideo(source());
    expect(soundOptions.at(-1)).toEqual({});
  });

  it('copies AAC, unless a target leaves it too little room: then re-encodes it', async () => {
    // 256 kbps over the 10 s clip is 320 KB of sound: fine without a target,
    // too much of a 1 MB one, whose sound share is 96 kbps.
    const { compressVideo } = await load();
    sound = {
      codec: 'aac', numberOfChannels: 2, sampleRate: 48_000, canDecode: async () => true,
      computePacketStats: async () => ({ averageBitrate: 256_000 }),
    };
    await compressVideo(source());
    expect(soundOptions.at(-1)).toEqual({});
    await compressVideo(source(), { maxSizeMB: 1 });
    expect(soundOptions.at(-1)).toMatchObject({ codec: 'aac', quality: { bitrate: 96_000 } });
  });

  it('checks H.264 only unless asked for more', async () => {
    const { canCompressVideo } = await load();
    expect((await canCompressVideo()).codecs).toEqual(['h264']);
    expect((await canCompressVideo(null, { codecs: ['vp9', 'h264'] })).codecs).toEqual(['vp9', 'h264']);
  });
});
