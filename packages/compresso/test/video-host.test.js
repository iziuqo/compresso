/**
 * compresso.js/video's guard against broken encoders, in Node, with a fake
 * Mediabunny. Real iPhones showed the two faults this stands in for: Safari
 * on iOS 16.4–17.x ignoring the bitrate (21–74 times it) and iOS 16.4 writing
 * an MP4 with no picture. The fake lets each fault happen on cue, which no
 * test browser can do; test/browser/video.test.js covers real encodes.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const MB = 1024 * 1024;
/** The fault the fake encoder has: none, a runaway bitrate, or no picture. */
let fault;
/** Whether the fake's two-second test encode runs away too (as on iOS 16.4–17.x). */
let testEncodeRunsAway;
/** What each fake MP4 holds, by its byte length (the fake's files are opaque bytes). */
const contents = new Map();
/** The fake OPFS-free outputs deleted so far: none must survive a broken encode. */
let made;

/** A fake MP4 of `bytes` bytes holding `packets` video packets over `seconds`. */
function fakeMp4(bytes, packets, seconds) {
  contents.set(bytes, { packets, seconds });
  made.push(bytes);
  return new ArrayBuffer(bytes);
}

vi.mock('mediabunny', () => {
  class Quality { constructor({ bitrate }) { this.bitrate = bitrate; } }
  class BufferTarget { buffer = null; }
  class Mp4OutputFormat { getSupportedAudioCodecs() { return ['aac', 'opus']; } }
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
    async getPrimaryAudioTrack() { return null; }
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
    async init({ output, video }) {
      return {
        isValid: true, discardedTracks: [],
        async execute() {
          const planned = Math.ceil((video.quality?.bitrate ?? 0) * 10 / 8);
          output.target.buffer = fault === 'runaway' ? fakeMp4(planned * 21 + 3, 300, 10)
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

  it('never returns a file with no picture, nor one that ran away from its bitrate', async () => {
    // The test encode passed here, so the file is blamed (no reason); where it
    // fails too, canCompressVideo already said no-encoder (next test).
    for (const [kind, why] of [['no-picture', /made no picture; the file may be damaged/], ['runaway', /ignored its bitrate .*; the file may be damaged/]]) {
      const { compressVideo } = await load();
      fault = kind;
      const error = await compressVideo(source()).catch((e) => e);
      expect(error.message).toMatch(why);
      expect(error.reason).toBeUndefined();
    }
  });

  it('says no-encoder up front when the test encode runs away, and does it once a page', async () => {
    const { canCompressVideo, compressVideo } = await load();
    testEncodeRunsAway = true;
    expect(await canCompressVideo()).toEqual({ supported: false, codecs: [], reason: 'no-encoder' });
    expect(await canCompressVideo(source())).toMatchObject({ reason: 'no-encoder' });
    await expect(compressVideo(source())).rejects.toMatchObject({ reason: 'no-encoder' });
    expect(made).toHaveLength(1); // one test encode, however often it is asked
  });

  it('checks H.264 only unless asked for more', async () => {
    const { canCompressVideo } = await load();
    expect((await canCompressVideo()).codecs).toEqual(['h264']);
    expect((await canCompressVideo(null, { codecs: ['vp9', 'h264'] })).codecs).toEqual(['vp9', 'h264']);
  });
});
