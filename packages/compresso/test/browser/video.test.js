/**
 * `compresso.js/video` end to end where WebCodecs is: a clip made here (H.264
 * at a high bitrate, with an Opus sound track), compressed under a size
 * target, then read back to prove it is a real, smaller MP4 of the same
 * length. Engines without WebCodecs (or without an H.264 encoder) check that
 * `canCompressVideo` says why instead. `storage: 'disk'` runs the same job
 * with the output streamed to OPFS, where the engine can write it. The
 * planner's own rules are tested in Node by test/video.test.js.
 */
import { describe, expect, it } from 'vitest';
import { ALL_FORMATS, AudioBufferSource, canEncodeAudio, BlobSource, BufferTarget, CanvasSink, CanvasSource, Input, Mp4OutputFormat, Output, Quality } from 'mediabunny';
import { canCompressVideo, compressVideo } from '../../src/compress-video.js';

const MB = 1024 * 1024;
const support = await canCompressVideo();
const canRun = support.supported && support.codecs.includes('h264');
/**
 * The sound an Opus clip comes out with: AAC where this browser encodes AAC
 * (only AAC plays in every MP4 player), else the Opus copied as is.
 */
const opusBecomes = (await canEncodeAudio('aac', { numberOfChannels: 2, sampleRate: 48_000 }).catch(() => false)) ? 'aac' : 'opus';
/**
 * Whether this page can write OPFS files, which `storage: 'disk'` needs:
 * tried for real, since some test browsers have the API but refuse the write.
 */
const canWriteDisk = await (async () => {
  try {
    const root = await navigator.storage.getDirectory();
    await (await (await root.getFileHandle('.probe', { create: true })).createWritable()).close();
    await root.removeEntry('.probe');
    return true;
  } catch {
    return false;
  }
})();

/** The names of the files in compresso.js's OPFS folder (none when it doesn't exist yet). */
async function diskOutputs() {
  const root = await navigator.storage.getDirectory();
  const folder = await root.getDirectoryHandle('compresso.js-video', { create: true });
  const names = [];
  for await (const name of folder.keys()) names.push(name);
  return names;
}

/**
 * A `seconds`-long clip at `width` × `height`, 30 fps, at 12 Mbps: a moving
 * gradient, drifting shapes and grain, which compress like camera footage
 * rather than like a flat colour or pure noise, and, with `sound`, a 440 Hz
 * tone as Opus. A red square marks the stored picture's top-left corner, so a
 * test can see which way up a player shows it. `rotation` stores the picture
 * turned, as phones do for a portrait clip; `variableFrameRate` alternates
 * runs of 60 and 24 fps frames, as phones do when the light changes.
 */
async function makeClip({ width = 1280, height = 720, seconds = 3, sound = true, rotation = 0, variableFrameRate = false } = {}) {
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext('2d');
  const target = new BufferTarget();
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target });
  const video = new CanvasSource(canvas, { codec: 'avc', quality: new Quality({ bitrate: 12_000_000 }) });
  output.addVideoTrack(video, variableFrameRate ? { rotation } : { rotation, frameRate: 30 });
  const audio = sound ? new AudioBufferSource({ codec: 'opus', quality: new Quality({ bitrate: 128_000 }) }) : null;
  if (audio) output.addAudioTrack(audio);
  await output.start();
  let seed = 7;
  const random = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
  for (let frame = 0, time = 0; time < seconds - 1e-6; frame++) {
    const duration = !variableFrameRate ? 1 / 30 : frame % 20 < 10 ? 1 / 60 : 1 / 24;
    const gradient = context.createLinearGradient(frame * 8, 0, width, height);
    gradient.addColorStop(0, '#2b5876');
    gradient.addColorStop(1, '#e0c3a0');
    context.fillStyle = gradient;
    context.fillRect(0, 0, width, height);
    // Shapes that drift across the frame, as things do on camera, and grain.
    for (let i = 0; i < 80; i++) {
      context.fillStyle = `hsl(${(i * 47) % 360} 70% 50%)`;
      context.fillRect(((i * 97 + frame * (2 + (i % 5))) % width), ((i * 61 + frame * (i % 3)) % height), 20 + (i % 7) * 12, 20 + (i % 5) * 12);
    }
    for (let i = 0; i < 300; i++) {
      context.fillStyle = `rgb(255 255 255 / ${random() * 0.3})`;
      context.fillRect(random() * width, random() * height, 2, 2);
    }
    context.fillStyle = '#f00';
    context.fillRect(0, 0, width / 4, height / 4);
    await video.add(time, duration);
    time += duration;
  }
  if (audio) {
    const tone = new AudioBuffer({ length: 48_000 * seconds, sampleRate: 48_000, numberOfChannels: 2 });
    for (let channel = 0; channel < 2; channel++) {
      const samples = tone.getChannelData(channel);
      for (let i = 0; i < samples.length; i++) samples[i] = 0.3 * Math.sin((2 * Math.PI * 440 * i) / 48_000);
    }
    await audio.add(tone);
  }
  await output.finalize();
  return new File([target.buffer], 'clip.mov', { type: 'video/mp4' });
}

/** What a file really holds, read back with Mediabunny. */
async function probe(file) {
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
  const video = await input.getPrimaryVideoTrack();
  const audio = await input.getPrimaryAudioTrack();
  return {
    format: (await input.getFormat()).name,
    width: video.displayWidth,
    height: video.displayHeight,
    codec: video.codec,
    seconds: await input.computeDuration(),
    audio: audio?.codec ?? null,
  };
}

/**
 * Which corner of the picture, as a player shows it (rotation applied), the
 * red square from `makeClip` is in, read from the frame at `seconds`.
 */
async function redCorner(file, seconds = 0.5) {
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
  const { canvas } = await new CanvasSink(await input.getPrimaryVideoTrack(), { poolSize: 1 }).getCanvas(seconds);
  const context = canvas.getContext('2d');
  const isRed = (x, y) => {
    const [r, g, b] = context.getImageData(Math.floor(x * canvas.width), Math.floor(y * canvas.height), 1, 1).data;
    return r > 180 && g < 80 && b < 80;
  };
  return ['top-left', 'top-right', 'bottom-left', 'bottom-right'].find((corner) =>
    isRed(corner.endsWith('left') ? 0.05 : 0.95, corner.startsWith('top') ? 0.05 : 0.95),
  );
}

describe('canCompressVideo', () => {
  it('says what this browser can do, with a reason when it cannot', async () => {
    if (support.supported) expect(support).toMatchObject({ reason: null, codecs: expect.arrayContaining([expect.any(String)]) });
    else expect(support).toMatchObject({ codecs: [], reason: expect.any(String) });
  });

  it('says a file with no video in it has no video track', async () => {
    const result = await canCompressVideo(new File([new Uint8Array(64)], 'empty.mp4'));
    expect(result.supported).toBe(false);
    expect(['unreadable', 'no-video-track', 'no-webcodecs']).toContain(result.reason);
  });
});

describe.runIf(canRun)('compressVideo', () => {
  it('fits a 720p clip with sound under 1 MB, as a real MP4 of the same length', async () => {
    const clip = await makeClip();
    const progress = [];
    const result = await compressVideo(clip, { maxSizeMB: 1, onProgress: (p) => progress.push(p) });
    expect(result).toMatchObject({ kept: false, missedTarget: false, originalSize: clip.size });
    expect(result.size).toBeLessThanOrEqual(MB);
    expect(result.size).toBeLessThan(clip.size);
    expect([result.file.name, result.file.type]).toEqual(['clip.mp4', 'video/mp4']);
    const out = await probe(result.file);
    expect(out).toMatchObject({ format: 'MP4', codec: 'avc', audio: opusBecomes, width: result.width, height: result.height });
    expect(out.seconds).toBeCloseTo(3, 0);
    // The Opus track was copied, so the plan budgeted its own bitrate.
    expect(result.settings.audioBitrate).toBeGreaterThan(64_000);
    expect(progress.at(-1)).toBe(1);
  }, 120_000);

  it('drops the sound when asked', async () => {
    const result = await compressVideo(await makeClip({ seconds: 1 }), { maxSizeMB: 0.5, audio: false });
    expect((await probe(result.file)).audio).toBeNull();
    if (!result.kept) expect(result.settings.audioBitrate).toBe(0);
  }, 120_000);

  it('drops the sound even when nothing smaller can be encoded, copying the picture as is', async () => {
    // Already small: no encode at quality 1 beats it, so the source is kept, without its sound.
    const small = await compressVideo(await makeClip({ width: 320, height: 240, seconds: 1 }), { maxSizeMB: 0.2 });
    const result = await compressVideo(small.file, { quality: 1, audio: false });
    const out = await probe(result.file);
    expect(out.audio).toBeNull();
    expect(result.size).toBeLessThanOrEqual(small.size);
    if (result.kept) expect(out.codec).toBe((await probe(small.file)).codec);
  }, 120_000);

  it('caps the long edge', async () => {
    const result = await compressVideo(await makeClip({ seconds: 1, sound: false }), { maxLongEdge: 640 });
    expect([result.width, result.height]).toEqual([640, 360]);
    expect((await probe(result.file)).width).toBe(640);
  }, 120_000);

  it('keeps the source when nothing smaller is possible, never a bigger file', async () => {
    const small = await compressVideo(await makeClip({ width: 320, height: 240, seconds: 1, sound: false }), { maxSizeMB: 0.2 });
    const again = await compressVideo(small.file, { quality: 1 });
    expect(again.size).toBeLessThanOrEqual(small.size);
    if (again.kept) expect(again.file).toBe(small.file);
  }, 120_000);

  it('shows a portrait (rotated) clip the same way up, at portrait size', async () => {
    const clip = await makeClip({ seconds: 1, sound: false, rotation: 90 });
    expect(await redCorner(clip)).toBe('top-right');
    const result = await compressVideo(clip, { maxLongEdge: 640 });
    expect([result.width, result.height]).toEqual([360, 640]);
    expect(await probe(result.file)).toMatchObject({ width: 360, height: 640 });
    expect(await redCorner(result.file)).toBe('top-right');
  }, 120_000);

  it('keeps an odd size in even pixels, with nothing cropped or stretched', async () => {
    // 854 × 480 is 16:9 "480p"; 854 isn't a multiple of 16, as encoders prefer.
    const result = await compressVideo(await makeClip({ width: 854, height: 480, seconds: 1, sound: false }), { maxLongEdge: 640 });
    expect([result.width, result.height]).toEqual([640, 358]);
    expect(await probe(result.file)).toMatchObject({ width: 640, height: 358 });
    expect(await redCorner(result.file)).toBe('top-left');
  }, 120_000);

  it('keeps a variable frame rate clip in time, and caps it at 30 fps for a target', async () => {
    const clip = await makeClip({ seconds: 2, variableFrameRate: true });
    const result = await compressVideo(clip, { maxSizeMB: 0.5 });
    const out = await probe(result.file);
    expect(out.seconds).toBeCloseTo(2, 1);
    expect(result.settings.fps).toBeLessThanOrEqual(30);
    expect(out.audio).toBe(opusBecomes);
  }, 120_000);

  it('stops with an AbortError when cancelled', async () => {
    const clip = await makeClip({ seconds: 2, sound: false });
    const controller = new AbortController();
    const job = compressVideo(clip, { maxSizeMB: 0.5, signal: controller.signal, onProgress: () => controller.abort() });
    await expect(job).rejects.toMatchObject({ name: 'AbortError' });
  }, 120_000);
});

describe.runIf(canRun && canWriteDisk)("compressVideo with storage: 'disk'", () => {
  it('streams the output to OPFS and gives a real MP4 that reads from there', async () => {
    const clip = await makeClip({ seconds: 2 });
    const before = await diskOutputs();
    const result = await compressVideo(clip, { maxSizeMB: 0.5, storage: 'disk' });
    expect(result).toMatchObject({ kept: false, missedTarget: false });
    expect(result.size).toBeLessThanOrEqual(0.5 * MB);
    const out = await probe(result.file);
    expect(out).toMatchObject({ format: 'MP4', codec: 'avc', audio: opusBecomes });
    expect(out.seconds).toBeCloseTo(2, 0);
    // Exactly one new file: the result. A discarded first pass is deleted.
    const added = (await diskOutputs()).filter((name) => !before.includes(name));
    expect(added).toHaveLength(1);
  }, 120_000);

  it('writes fast start: the index (moov) comes before the media (mdat)', async () => {
    const result = await compressVideo(await makeClip({ seconds: 1, sound: false }), { maxSizeMB: 0.3, storage: 'disk' });
    const head = new TextDecoder('latin1').decode(await result.file.slice(0, 64 * 1024).arrayBuffer());
    expect(head.indexOf('moov')).toBeGreaterThan(0);
    expect(head.indexOf('moov')).toBeLessThan(head.indexOf('mdat'));
  }, 120_000);

  it('leaves nothing on disk when cancelled', async () => {
    const clip = await makeClip({ seconds: 2, sound: false });
    const before = await diskOutputs();
    const controller = new AbortController();
    const job = compressVideo(clip, { maxSizeMB: 0.5, storage: 'disk', signal: controller.signal, onProgress: (p) => p > 0.1 && controller.abort() });
    await expect(job).rejects.toMatchObject({ name: 'AbortError' });
    await expect.poll(async () => (await diskOutputs()).filter((name) => !before.includes(name))).toEqual([]);
  }, 120_000);
});
