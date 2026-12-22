import { describe, expect, it } from 'vitest';
import { fitVideo, planVideo, resolveFormat } from '../src/plan.js';

const MB = 1024 * 1024;

/** A 60 s, 4K, 30 fps phone clip with sound, at about 50 Mbps (H.264, as many Android phones record). */
const clip = (extra) => ({
  width: 3840,
  height: 2160,
  fps: 30,
  durationMs: 60_000,
  hasAudio: true,
  originalSize: 360 * MB,
  ...extra,
});
const h264 = (extra) => ({ codecs: ['h264'], ...extra });

/**
 * A fake encoder whose output is `overshoot(pass)` times what the bitrates it
 * is given add up to, the way a hardware encoder misses its bitrate.
 */
function fakeHost(source, { codecs = ['h264'], overshoot = () => 1 } = {}) {
  const calls = { encodes: [], keeps: 0, discards: 0 };
  const host = {
    source,
    codecs,
    async encode(settings) {
      calls.encodes.push(settings);
      const nominal = ((settings.videoBitrate + settings.audioBitrate) * source.durationMs) / 8000;
      const bytes = Math.round(nominal * overshoot(calls.encodes.length));
      return { result: { bytes, ...settings }, bytes };
    },
    async keep() {
      calls.keeps++;
      return { bytes: source.originalSize };
    },
    discard() {
      calls.discards++;
    },
  };
  return { host, calls };
}

describe('resolveFormat for codecs', () => {
  it('takes the first preferred codec the host writes, the fallback otherwise', () => {
    expect(resolveFormat(['hevc', 'h264'], ['h264'], 'h264')).toBe('h264');
    expect(resolveFormat(['av1'], ['hevc'], 'h264')).toBe('h264');
  });
});

describe('fitVideo', () => {
  it('without a target, keeps the size and frame rate and sets bits by quality', () => {
    const out = fitVideo(clip({ width: 1920, height: 1080 }), h264({ quality: 0.8 }));
    expect(out).toMatchObject({ codec: 'h264', width: 1920, height: 1080, fps: 30, audioBitrate: 96_000 });
    // 0.1 bits per pixel per frame at 1080p30: about 6.2 Mbps.
    expect(out.videoBitrate).toBe(Math.round(0.125 * 0.8 * 1920 * 1080 * 30));
  });

  it('gives bigger and faster pictures fewer bits per pixel, so a phone clip shrinks', () => {
    const at = (width, height, fps) => fitVideo(clip({ width, height, fps, originalSize: 10_000 * MB }), h264()).videoBitrate;
    const anchor = at(1920, 1080, 30);
    expect(at(3840, 2160, 30) / anchor).toBeCloseTo(4 ** 0.75, 2);
    expect(at(1920, 1080, 60) / anchor).toBeCloseTo(2 ** 0.5, 2);
    // A typical iPhone 1080p60 HEVC clip at 14 Mbps, 8 s: H.264 out is well under the source.
    const phone = clip({ width: 1080, height: 1920, fps: 60, durationMs: 8000, originalSize: 14_412_359, audioBitrate: 128_000 });
    expect(fitVideo(phone, h264()).bytes).toBeLessThan(0.7 * phone.originalSize);
    // A clip already at about 5 Mbps 1080p30 has nothing to give: keep it.
    expect(fitVideo(clip({ width: 1920, height: 1080, durationMs: 10_000, originalSize: 5_000_000 * 10 / 8 }), h264())).toBeNull();
  });

  it('caps the long edge and frame rate, keeping even dimensions and the aspect ratio', () => {
    const out = fitVideo(clip({ width: 1080, height: 1920, fps: 60 }), h264({ maxLongEdge: 1281, maxFps: 30 }));
    expect(out).toMatchObject({ width: 720, height: 1280, fps: 30 });
  });

  it('never upscales', () => {
    const out = fitVideo(clip({ width: 640, height: 360, originalSize: 50 * MB }), h264({ targetBytes: 40 * MB }));
    expect(out).toMatchObject({ width: 640, height: 360 });
  });

  it('asks HEVC for fewer bits than H.264 for the same picture', () => {
    const source = clip();
    expect(fitVideo(source, { codecs: ['hevc'] }).videoBitrate).toBeLessThan(fitVideo(source, h264()).videoBitrate);
  });

  it('returns null (keep the source) when nothing smaller is possible without a target', () => {
    expect(fitVideo(clip({ originalSize: 5 * MB }), h264())).toBeNull();
  });

  it('meets a target: bitrate from the budget, a step down the ladder, 30 fps', () => {
    const out = fitVideo(clip({ fps: 60 }), h264({ targetBytes: 10 * MB }));
    const seconds = 60;
    expect(out.bytes).toBeLessThanOrEqual(10 * MB);
    expect(out.fps).toBe(30);
    expect(out.audioBitrate).toBe(96_000);
    expect(((out.videoBitrate + out.audioBitrate) * seconds) / 8).toBeLessThanOrEqual(10 * MB * 0.92);
    // ~1.2 Mbps of video: 720p is too few bits per pixel for H.264, 540p is enough.
    expect(out).toMatchObject({ width: 960, height: 540 });
    expect(fitVideo(clip(), { codecs: ['hevc'], targetBytes: 10 * MB })).toMatchObject({ height: 720 });
  });

  it('drops audio to the tight rate, or entirely when asked', () => {
    expect(fitVideo(clip(), h264({ targetBytes: 3 * MB })).audioBitrate).toBe(64_000);
    expect(fitVideo(clip(), h264({ targetBytes: 3 * MB, audio: false })).audioBitrate).toBe(0);
    expect(fitVideo(clip({ hasAudio: false }), h264()).audioBitrate).toBe(0);
  });

  it('budgets a copied sound track at its own bitrate, at any budget', () => {
    const copied = clip({ audioBitrate: 128_000 });
    expect(fitVideo(copied, h264()).audioBitrate).toBe(128_000);
    expect(fitVideo(copied, h264({ targetBytes: 3 * MB })).audioBitrate).toBe(128_000);
    expect(fitVideo(copied, h264({ targetBytes: 3 * MB, audio: false })).audioBitrate).toBe(0);
    expect(fitVideo(clip({ audioBitrate: 128_000, hasAudio: false }), h264()).audioBitrate).toBe(0);
  });

  it('re-encodes a copied track a target has no room for, where the host can', () => {
    // 3 MB over 60 s leaves sound about 46 kbps: a 128 kbps copy would starve the picture.
    const copied = clip({ audioBitrate: 128_000, canReencodeAudio: true });
    expect(fitVideo(copied, h264())).toMatchObject({ audioBitrate: 128_000, copyAudio: true });
    expect(fitVideo(copied, h264({ targetBytes: 300 * MB }))).toMatchObject({ audioBitrate: 128_000, copyAudio: true });
    expect(fitVideo(copied, h264({ targetBytes: 3 * MB }))).toMatchObject({ audioBitrate: 64_000, copyAudio: false });
    // One no bigger than its re-encode would be is copied: re-encoding only loses quality.
    const small = clip({ audioBitrate: 50_000, canReencodeAudio: true });
    expect(fitVideo(small, h264({ targetBytes: 2 * MB }))).toMatchObject({ audioBitrate: 50_000, copyAudio: true });
    // A track the host can only copy is copied, whatever the target.
    expect(fitVideo(clip({ audioBitrate: 128_000 }), h264({ targetBytes: 3 * MB }))).toMatchObject({ audioBitrate: 128_000, copyAudio: true });
    expect(fitVideo(clip(), h264({ targetBytes: 3 * MB })).copyAudio).toBe(false);
  });

  it('never plans a picture under the floor bitrate, so a tiny clip is kept', () => {
    // A 2x2 pixel clip would plan almost 0 bps from its pixels alone.
    const tiny = clip({ width: 2, height: 2, durationMs: 10_000, originalSize: 40_000, hasAudio: false });
    expect(fitVideo(tiny, h264())).toBeNull();
    expect(fitVideo({ ...tiny, originalSize: 0 }, h264()).videoBitrate).toBe(100_000);
  });

  it('fits a 1080p clip under 0.5 MB in one pass with its 241 KB sound copied', async () => {
    // 20 s at 96.4 kbps: a 241 KB sound track, as Chromium copied one as is.
    const source = clip({ width: 1920, height: 1080, durationMs: 20_000, originalSize: 19.8 * MB, audioBitrate: 96_400 });
    // The host copies sound whatever the plan asks for, so only the copied rate counts.
    const { host, calls } = fakeHost(source);
    const encode = host.encode;
    host.encode = (settings) => encode({ ...settings, audioBitrate: source.audioBitrate });
    const { kept, missedTarget, result } = await planVideo(host, h264({ targetBytes: 0.5 * MB }));
    expect({ kept, missedTarget }).toEqual({ kept: false, missedTarget: false });
    expect(result.bytes).toBeLessThanOrEqual(0.5 * MB);
    expect(calls.encodes).toHaveLength(1);
  });

  it('bottoms out at the smallest rung and a floor bitrate when the target is out of reach', () => {
    const out = fitVideo(clip({ durationMs: 600_000 }), h264({ targetBytes: MB }));
    expect(out).toMatchObject({ height: 360, videoBitrate: 100_000 });
    expect(out.bytes).toBeGreaterThan(MB);
  });

  it('prices in an overshoot by asking for proportionally fewer bits', () => {
    const first = fitVideo(clip(), h264({ targetBytes: 10 * MB }));
    const second = fitVideo(clip(), h264({ targetBytes: 10 * MB }), 1.1);
    expect(second.videoBitrate).toBeLessThan(first.videoBitrate / 1.09);
    expect(second.bytes).toBeLessThanOrEqual(10 * MB);
  });

  it('needs the duration', () => {
    expect(() => fitVideo(clip({ durationMs: 0 }), h264())).toThrow(RangeError);
  });
});

describe('planVideo', () => {
  it('without a target, corrects an encoder that writes twice the bitrate asked, instead of keeping the source', async () => {
    // A 1080p60 phone clip at 14 Mbps; the encoder doubles every bitrate, as Chrome on Android did at 60 fps.
    const phone = clip({ width: 1080, height: 1920, fps: 60, durationMs: 8000, originalSize: 14_412_359 });
    const { host, calls } = fakeHost(phone, { overshoot: () => 2 });
    const { kept, result } = await planVideo(host, h264());
    expect(kept).toBe(false);
    expect(calls.encodes).toHaveLength(2);
    expect(calls.encodes[1].videoBitrate).toBe(Math.round(calls.encodes[0].videoBitrate / 2));
    expect(result.bytes).toBeLessThan(phone.originalSize);
  });

  it('encodes once when the encoder lands on target', async () => {
    const { host, calls } = fakeHost(clip(), { codecs: ['hevc', 'h264'] });
    const out = await planVideo(host, { codecs: ['hevc'], targetBytes: 10 * MB });
    expect(out).toMatchObject({ kept: false, missedTarget: false, settings: { codec: 'hevc' } });
    expect(calls.encodes).toHaveLength(1);
  });

  it('runs one correction pass when the encoder overshoots, discarding the miss', async () => {
    const { host, calls } = fakeHost(clip(), { overshoot: () => 1.15 });
    const out = await planVideo(host, h264({ targetBytes: 10 * MB }));
    expect(calls.encodes).toHaveLength(2);
    expect(calls.discards).toBe(1);
    expect(out.result.bytes).toBeLessThanOrEqual(10 * MB);
    expect(out.missedTarget).toBe(false);
  });

  it('gives the smaller miss and says so after two passes over the target', async () => {
    // The encoder misses by more on the second pass than on the first.
    const { host, calls } = fakeHost(clip(), { overshoot: (pass) => (pass === 1 ? 1.2 : 1.5) });
    const out = await planVideo(host, h264({ targetBytes: 10 * MB }));
    expect(out).toMatchObject({ kept: false, missedTarget: true });
    expect(out.result.bytes).toBeLessThan(clip().originalSize);
    expect(calls.encodes).toHaveLength(2);
  });

  it('skips the correction when the plan already expected to miss', async () => {
    const { host, calls } = fakeHost(clip({ durationMs: 600_000 }));
    const out = await planVideo(host, h264({ targetBytes: MB }));
    expect(out).toMatchObject({ kept: false, missedTarget: true });
    expect(calls.encodes).toHaveLength(1);
  });

  it('keeps the source, and says the target was missed, when a miss is also bigger', async () => {
    const { host } = fakeHost(clip(), { overshoot: () => 1e3 });
    expect(await planVideo(host, h264({ targetBytes: 10 * MB }))).toMatchObject({ kept: true, missedTarget: true });
  });

  it('never returns a bigger file: keeps the source', async () => {
    const small = clip({ originalSize: 5 * MB });
    const { host, calls } = fakeHost(small);
    expect(await planVideo(host, h264())).toMatchObject({ kept: true, settings: null, missedTarget: false });
    expect(calls.encodes).toHaveLength(0);

    // The plan looked smaller, but the encode came out bigger: keep the source.
    const { host: wild, calls: wildCalls } = fakeHost(clip(), { overshoot: () => 1e3 });
    expect(await planVideo(wild, h264())).toMatchObject({ kept: true, missedTarget: false });
    expect(wildCalls.discards).toBe(1);
  });

  it('ends its progress at 1', async () => {
    const { host } = fakeHost(clip());
    const progress = [];
    await planVideo(host, h264(), { onProgress: (p) => progress.push(p) });
    expect(progress.at(-1)).toBe(1);
  });

  it('honours an abort signal', async () => {
    const { host, calls } = fakeHost(clip());
    await expect(planVideo(host, h264(), { signal: AbortSignal.abort() })).rejects.toMatchObject({
      name: 'AbortError',
    });
    expect(calls.encodes).toHaveLength(0);
  });
});
