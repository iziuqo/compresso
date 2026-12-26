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
 * is given add up to, the way a hardware encoder misses its bitrate. With
 * `floor(settings)` (bits per pixel per frame), it never writes the picture
 * under that, whatever it is asked for, as Safari 26's H.264 encoder does.
 */
function fakeHost(source, { codecs = ['h264'], overshoot = () => 1, floor = () => 0 } = {}) {
  const calls = { encodes: [], keeps: 0, discards: 0 };
  const host = {
    source,
    codecs,
    async encode(settings) {
      calls.encodes.push(settings);
      const picture = Math.max(
        settings.videoBitrate * overshoot(calls.encodes.length),
        floor(settings) * settings.width * settings.height * settings.fps,
      );
      const bytes = Math.round(((picture + settings.audioBitrate * overshoot(calls.encodes.length)) * source.durationMs) / 8000);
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

describe('fitVideo with a floor', () => {
  const minutes = (n) => clip({ width: 1280, height: 720, durationMs: n * 60_000, originalSize: 60 * MB });

  it('is the same plan with a floor of 0 or none', () => {
    for (const recipe of [h264(), h264({ targetBytes: 10 * MB }), h264({ targetBytes: 0.5 * MB })]) {
      expect(fitVideo(clip(), recipe, 1.2, 0)).toEqual(fitVideo(clip(), recipe, 1.2));
    }
  });

  it('with a target, picks the largest frame whose floor fits, down to 240p only with a floor', () => {
    // 0.034 bits per pixel per frame: what Safari 26 on a Mac wrote at 360p30.
    const settings = fitVideo(minutes(6), h264({ targetBytes: 10 * MB }), 1, 0.034);
    expect(settings.height).toBe(240);
    expect(settings.bytes).toBeLessThanOrEqual(10 * MB);
    expect(fitVideo(minutes(6), h264({ targetBytes: 10 * MB })).height).toBe(360);
  });

  it('without a target, steps the frame down at its own frame rate instead of keeping the source', () => {
    // A 1080p30 clip at 12 Mbps, and the 0.21 bits iOS 26 wrote for it.
    const source = clip({ width: 1920, height: 1080, durationMs: 10_000, originalSize: 15.1e6 });
    expect(fitVideo(source, h264(), 2.2).height).toBe(1080); // without a floor, fewer bits at full size
    const settings = fitVideo(source, h264(), 2.2, 0.21);
    expect(settings).toMatchObject({ height: 720, fps: 30 });
    expect(settings.bytes).toBeLessThan(15.1e6);
  });

  it('still keeps the source when no smaller frame beats it', () => {
    const tiny = clip({ width: 320, height: 240, durationMs: 10_000, originalSize: 100_000 });
    expect(fitVideo(tiny, h264(), 1, 0.5)).toBeNull();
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

  it('runs one more pass at a smaller frame when the encoder ignores a lower bitrate (Safari 26)', async () => {
    // Safari on a Mac: 0.032 bits per pixel per frame at 720p, 0.034 below; it honours a high ask at 0.74 of it.
    const floor = (s) => (s.height >= 720 ? 0.032 : 0.034);
    const sixMinutes = clip({ width: 1280, height: 720, durationMs: 360_000, originalSize: 60 * MB });
    const { host, calls } = fakeHost(sixMinutes, { overshoot: () => 0.74, floor });
    const decision = await planVideo(host, h264({ targetBytes: 10 * MB }));
    expect(calls.encodes.map((s) => s.height)).toEqual([360, 360, 240]);
    expect(calls.discards).toBe(2);
    expect(decision).toMatchObject({ kept: false, missedTarget: false });
    expect(decision.result.bytes).toBeLessThanOrEqual(10 * MB);
  });

  it('meets a 4K60 target on iOS 26 one rung down', async () => {
    const fourK = clip({ fps: 60, durationMs: 10_000, originalSize: 60 * MB });
    const { host, calls } = fakeHost(fourK, { floor: () => 0.14 });
    const decision = await planVideo(host, h264({ targetBytes: 18 * MB }));
    expect(calls.encodes).toHaveLength(3);
    expect(calls.encodes[2]).toMatchObject({ height: 1080, fps: 30 });
    expect(decision.missedTarget).toBe(false);
  });

  it('shrinks, rather than keeps, a clip whose floor sat above the source without a target (iOS 26)', async () => {
    const phone = clip({ width: 1920, height: 1080, durationMs: 10_000, originalSize: 15.1e6 });
    const { host, calls } = fakeHost(phone, { floor: () => 0.21 });
    const decision = await planVideo(host, h264());
    expect(calls.encodes.map((s) => s.height)).toEqual([1080, 1080, 720]);
    expect(decision.kept).toBe(false);
    expect(decision.result.bytes).toBeLessThan(15.1e6);
  });

  it('gives an honest encoder no third pass, even when it misses by jitter', async () => {
    const { host: steady, calls: steadyCalls } = fakeHost(clip(), { overshoot: () => 2 });
    await planVideo(steady, h264({ targetBytes: 50 * MB }));
    // The same two plans as before floors existed: the first, then the overshoot priced in.
    const first = fitVideo(clip(), h264({ targetBytes: 50 * MB }));
    const second = fitVideo(clip(), h264({ targetBytes: 50 * MB }), 2);
    expect(steadyCalls.encodes).toEqual([first, second]);
    const { host: jitter, calls: jitterCalls } = fakeHost(clip(), { overshoot: (pass) => (pass === 1 ? 2 : 2.24) });
    expect((await planVideo(jitter, h264({ targetBytes: 50 * MB }))).missedTarget).toBe(true);
    expect(jitterCalls.encodes).toHaveLength(2);
  });

  it('infers nothing, and runs no third pass, when the correction stepped a rung down', async () => {
    // 37.3 MB puts the first plan at 1080p just over the clean line, so the
    // correction drops to 720p and asks for more bits per pixel: a miss
    // there says nothing about a floor.
    const { host, calls } = fakeHost(clip(), { overshoot: (pass) => (pass === 1 ? 1.1 : 1.25) });
    const decision = await planVideo(host, h264({ targetBytes: 37.3e6 }));
    expect(calls.encodes.map((s) => s.height)).toEqual([1080, 720]);
    expect(decision.missedTarget).toBe(true);
  });

  it('runs no extra pass when a floor leaves no smaller frame', async () => {
    const tiny = clip({ width: 426, height: 240, durationMs: 360_000, originalSize: 60 * MB });
    const { host, calls } = fakeHost(tiny, { floor: () => 0.1 });
    await planVideo(host, h264({ targetBytes: 10 * MB }));
    expect(calls.encodes).toHaveLength(2);
  });

  it('never moves its progress back over three passes, and ends at 1', async () => {
    const seen = [];
    const fakeWithProgress = fakeHost(clip({ width: 1920, height: 1080, durationMs: 10_000, originalSize: 15.1e6 }), { floor: () => 0.21 });
    const encode = fakeWithProgress.host.encode;
    fakeWithProgress.host.encode = async (settings, options) => {
      for (const f of [0, 0.5, 1]) options.onProgress(f);
      return encode(settings, options);
    };
    await planVideo(fakeWithProgress.host, h264(), { onProgress: (p) => seen.push(p) });
    expect(fakeWithProgress.calls.encodes).toHaveLength(3);
    expect(seen).toEqual([...seen].sort((a, b) => a - b));
    expect(seen.at(-1)).toBe(1);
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
