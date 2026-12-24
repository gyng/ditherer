import { AVSeekFlag, WebDemuxer } from "web-demuxer";
import webDemuxerWasmUrl from "web-demuxer/wasm?url";

/** One frame of the source file, with the time it is shown for. */
export type SourceFrame = {
  timestampUs: number;
  durationUs: number;
  /** Closed once the callback returns. */
  frame: VideoFrame;
  /** Degrees clockwise that the file asks players to turn it. */
  rotation: number;
  last: boolean;
};

export type SourceInfo = { frameRate: number | null; hasSound: boolean };

type ReadSourceFramesOptions = {
  source: string;
  startSec: number;
  /** `Infinity` reads to the end of the file. */
  endSec: number;
  /** How long the video plays, which is how long its last frame is held. */
  lengthSec: number;
  /** For files that do not say, where a decoder guesses otherwise than a player. */
  colorSpace?: VideoColorSpaceInit | undefined;
  isAborted: () => boolean;
  onInfo?: (info: SourceInfo) => void;
  /** Gets every frame once, in order. Return `false` to stop. */
  onFrame: (frame: SourceFrame) => Promise<boolean>;
};

/** Frames given to the decoder at once. A decoder has few to lend, so more would stall it. */
const MOST_QUEUED = 4;
const STALLED_MS = 10_000;
/** Frames are stored out of order, so some shown before the end come after it in the file. */
const END_PADDING_SEC = 2;
const DEFAULT_FRAME_US = 33_333;

export const parseFrameRate = (rate: string | undefined) => {
  const [over, under = 1] = (rate ?? "").split("/").map(Number);
  const value = over / under;
  return Number.isFinite(value) && value > 0 ? value : null;
};

/**
 * Decodes a video file from start to end without playing it, so that no frame is
 * dropped, repeated or guessed from a clock.
 */
export const readSourceFrames = async ({
  source,
  startSec,
  endSec,
  lengthSec,
  colorSpace,
  isAborted,
  onInfo,
  onFrame,
}: ReadSourceFramesOptions) => {
  if (typeof VideoDecoder === "undefined") {
    throw new Error("This browser has no video decoder for files.");
  }
  // The demuxer cannot read `blob:` addresses, which is what an opened file has.
  const response = await fetch(source);
  if (!response.ok) throw new Error(`The video could not be read (${response.status}).`);
  const file = new File([await response.blob()], "source");

  const demuxer = new WebDemuxer({
    wasmFilePath: new URL(webDemuxerWasmUrl, window.location.href).href,
  });
  const decoded: VideoFrame[] = [];
  let decoder: VideoDecoder | null = null;
  let held: VideoFrame | null = null;
  let failure: Error | null = null;
  let wake = () => {};

  try {
    await demuxer.load(file);
    const [stated, stream, streams] = await Promise.all([
      demuxer.getDecoderConfig("video"),
      demuxer.getMediaStream("video"),
      demuxer.getAVStreams(),
    ]);
    onInfo?.({
      frameRate: parseFrameRate(stream.avg_frame_rate),
      hasSound: streams.some((entry) => entry.codec_type_string === "audio"),
    });
    const config = colorSpace ? { ...stated, colorSpace } : stated;
    const support = await VideoDecoder.isConfigSupported(config);
    if (!support.supported) throw new Error(`This browser cannot decode ${config.codec}.`);

    decoder = new VideoDecoder({
      output: (frame) => {
        decoded.push(frame);
        wake();
      },
      error: (error) => {
        failure = error instanceof Error ? error : new Error(String(error));
        wake();
      },
    });
    const active = decoder;
    active.addEventListener("dequeue", () => wake());
    active.configure(config);

    const startUs = startSec * 1_000_000;
    const endUs = endSec * 1_000_000;
    let stopped = false;
    let lastDurationUs = 0;

    const give = async (frame: VideoFrame, durationUs: number, last: boolean) => {
      if (frame.timestamp >= endUs) stopped = true;
      else if (frame.timestamp + durationUs > startUs) {
        const { rotation = 0 } = frame as VideoFrame & { rotation?: number };
        const more = await onFrame({
          timestampUs: frame.timestamp,
          durationUs,
          frame,
          rotation: rotation ? 0 : (stream.rotation ?? 0),
          last,
        });
        if (!more) stopped = true;
      }
    };
    /** A frame lasts until the next one, so each is given when that arrives. */
    const drain = async () => {
      while (decoded.length > 0 && !stopped && !isAborted()) {
        const next = decoded.shift()!;
        const current = held;
        held = next;
        if (!current) continue;
        const durationUs = next.timestamp - current.timestamp;
        try {
          if (durationUs > 0) {
            lastDurationUs = durationUs;
            await give(current, durationUs, false);
          }
        } finally {
          current.close();
        }
      }
      if (failure) throw failure;
    };
    const waitForDecoder = () =>
      new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, 250);
        wake = () => {
          clearTimeout(timer);
          resolve();
        };
      });
    const drainUntil = async (ready: () => boolean) => {
      let changedAt = performance.now();
      for (;;) {
        if (decoded.length > 0) changedAt = performance.now();
        await drain();
        if (ready() || stopped || isAborted()) return;
        if (performance.now() - changedAt > STALLED_MS) throw new Error("The decoder stalled.");
        if (decoded.length === 0) await waitForDecoder();
      }
    };

    const whole = startSec <= 0 && !Number.isFinite(endSec);
    const reader = (
      whole
        ? demuxer.read("video")
        : demuxer.read(
            "video",
            Math.max(0, startSec),
            Number.isFinite(endSec) ? endSec + END_PADDING_SEC : 0,
            AVSeekFlag.AVSEEK_FLAG_BACKWARD,
          )
    ).getReader();
    let ended = false;
    try {
      while (!stopped && !isAborted()) {
        const { done, value } = await reader.read();
        if (done) {
          ended = true;
          break;
        }
        active.decode(value);
        await drainUntil(() => active.decodeQueueSize < MOST_QUEUED);
      }
    } finally {
      if (!ended) await reader.cancel().catch(() => {});
      reader.releaseLock();
    }

    if (!stopped && !isAborted()) {
      let flushed = false;
      active.flush().then(
        () => {
          flushed = true;
          wake();
        },
        (error) => {
          failure ??= error instanceof Error ? error : new Error(String(error));
          wake();
        },
      );
      await drainUntil(() => flushed && decoded.length === 0);
    }
    const final = held as VideoFrame | null;
    if (final && !stopped && !isAborted()) {
      const usualUs = final.duration || lastDurationUs || DEFAULT_FRAME_US;
      const heldUs = lengthSec * 1_000_000 - final.timestamp;
      // Lengths are rounded, and sound can run on a little, so only a clear hold counts.
      await give(final, heldUs > usualUs * 2 ? heldUs : usualUs, true);
    }
  } finally {
    if (decoder && decoder.state !== "closed") decoder.close();
    (held as VideoFrame | null)?.close();
    for (const frame of decoded) frame.close();
    demuxer.destroy();
  }
};
