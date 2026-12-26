/**
 * compresso.js/video: make a video fit, in the browser, with no server.
 * WebCodecs encodes, through Mediabunny (an optional peer: `npm i mediabunny`),
 * and `planVideo` from compresso.js/plan decides the settings.
 */

/** A codec this entry can write into MP4. H.264 plays everywhere; the rest are smaller for the same picture. */
export type BrowserVideoCodec = 'h264' | 'hevc' | 'vp9' | 'av1';

/** Why a browser can't compress video (see `canCompressVideo`). */
export type VideoSupportReason =
  /** No WebCodecs `VideoEncoder` and `VideoDecoder`. */
  | 'no-webcodecs'
  /** The optional `mediabunny` package isn't installed or failed to load. */
  | 'no-mediabunny'
  /**
   * No working encoder for any codec asked for, at the source's size (1080p
   * without a source). Working means a two-second test encode, run once a
   * page, came out with a picture near the bitrate asked for: Safari on iOS
   * 16.4–17.x fails it.
   */
  | 'no-encoder'
  /** The source has no video track. */
  | 'no-video-track'
  /** This browser can't decode the source's video codec. */
  | 'undecodable'
  /** The source isn't a video container Mediabunny reads. */
  | 'unreadable';

export interface VideoSupport {
  /** `true` when `compressVideo` can run here (on `source`, when given). */
  supported: boolean;
  /** The codecs asked for that this browser can encode, best first; empty when unsupported. */
  codecs: BrowserVideoCodec[];
  /** Why not, or null when supported. More reasons may be added; treat an unknown one as unsupported. */
  reason: VideoSupportReason | null;
}

/**
 * Whether this browser can compress video, and with which codecs. With a
 * `source`, also whether it decodes that file and encodes at its size. The
 * first call per codec runs a two-second test encode (see `'no-encoder'`);
 * later calls reuse its answer. Never rejects.
 */
export function canCompressVideo(
  source?: Blob | null,
  /** `codecs` to check, best first. Default: ['h264'], as `compressVideo` writes. */
  options?: { codecs?: readonly BrowserVideoCodec[] },
): Promise<VideoSupport>;

export interface CompressVideoOptions {
  /** Output must be at or under this many MB. Default: none (the source's own size still caps it) */
  maxSizeMB?: number;
  /** Picture quality, 0–1, when no target binds. Default: 0.8 */
  quality?: number;
  /** Cap on the long edge, in pixels. Default: none */
  maxLongEdge?: number;
  /** Cap on the frame rate. Default: none (a size target caps it at 30) */
  maxFps?: number;
  /**
   * Keep the sound track. AAC is copied as is, unless `maxSizeMB` leaves it
   * too little room: then it is re-encoded at 96 or 64 kbps where the browser
   * can. Other sound is re-encoded to
   * AAC where the browser can (only AAC plays in every MP4 player), else
   * copied when MP4 holds it, else re-encoded. Default: true
   */
  audio?: boolean;
  /** Codecs to write, best first; the first this browser encodes wins. Default: ['h264'] */
  codecs?: readonly BrowserVideoCodec[];
  /**
   * Where the output MP4 is built. `'memory'` is fastest. `'disk'` streams it
   * to the origin private file system (OPFS), so a big clip's output never
   * sits in RAM; `result.file` then reads from disk, and is deleted a day
   * later on a later page load. `'auto'` uses disk for a source over 128 MB
   * where the browser can write OPFS files (Chrome 86+, Firefox 111+,
   * Safari 26+), memory otherwise. `'disk'` rejects where OPFS can't be written.
   * Default: 'auto'
   */
  storage?: 'auto' | 'memory' | 'disk';
  /** Cancels the job; it then rejects with an `AbortError`. */
  signal?: AbortSignal;
  /** Progress, 0–1, across every pass that runs (up to three); it never goes back and ends at 1. */
  onProgress?: (progress: number) => void;
}

/** The encoder settings a result was made at (`VideoSettings` from compresso.js/plan). */
export interface VideoResultSettings {
  codec: BrowserVideoCodec;
  width: number;
  height: number;
  fps: number;
  videoBitrate: number;
  /** The copied track's own bitrate (`copyAudio`), the re-encode's, or 0 for no sound. */
  audioBitrate: number;
  /** The sound track was copied as is, rather than re-encoded at `audioBitrate`. */
  copyAudio: boolean;
  /** The size the plan expected, in bytes. */
  bytes: number;
}

export interface CompressVideoResult {
  /** The MP4 (named after the source, `.mp4`), or the source itself when `kept` (see there). */
  file: File;
  /** Output size in bytes. */
  size: number;
  /** Source size in bytes. */
  originalSize: number;
  /** Output width in pixels, as displayed. */
  width: number;
  /** Output height in pixels, as displayed. */
  height: number;
  /** Length in milliseconds. */
  durationMs: number;
  /** What it was encoded at; null when the source was kept. */
  settings: VideoResultSettings | null;
  /**
   * `true` when the source came back unchanged, because nothing smaller was
   * possible. With `audio: false`, its picture is copied as is into an MP4
   * without the sound.
   */
  kept: boolean;
  /** `true` when `maxSizeMB` could not be met; the result is then the smallest file made, or the source. */
  missedTarget: boolean;
}

/**
 * Make a video fit: at or under `maxSizeMB` when given, never bigger than the
 * source, as MP4, in two encodes at most (three when the browser's encoder
 * ignores a lower bitrate, as Safari 26's does, the last at a smaller
 * frame). Reads MP4, MOV, WebM, MKV and more.
 * Rejects when this browser can't (check `canCompressVideo` first). Every
 * encode is read back before it is returned: when it has no picture, the
 * output is deleted and the promise rejects with no `reason` (the file is
 * damaged: a browser whose encoder fails is refused up front, with
 * `reason: 'no-encoder'`).
 */
export function compressVideo(source: Blob, options?: CompressVideoOptions): Promise<CompressVideoResult>;
