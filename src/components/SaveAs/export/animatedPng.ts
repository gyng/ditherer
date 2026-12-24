import { zlibSync } from "fflate";
import type { FrameSink } from "./renderVideoFrames";

const SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];
/** Parts of a second for times: fine enough for any frame rate, coarser for long holds. */
const SCALES = [10_000, 1000, 100];
const LONGEST_DELAY = 0xffff;
const LONGEST_US = (LONGEST_DELAY / 100) * 1e6;

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  return value >>> 0;
});

const chunk = (type: string, data: Uint8Array) => {
  const bytes = new Uint8Array(data.length + 12);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, data.length);
  for (let index = 0; index < 4; index += 1) bytes[4 + index] = type.charCodeAt(index);
  bytes.set(data, 8);
  let crc = 0xffffffff;
  for (let index = 4; index < data.length + 8; index += 1)
    crc = CRC_TABLE[(crc ^ bytes[index]) & 0xff] ^ (crc >>> 8);
  view.setUint32(data.length + 8, (crc ^ 0xffffffff) >>> 0);
  return bytes;
};

/** Each row as its difference from the one above, which packs flat areas and patterns well. */
const packRows = (pixels: Uint8ClampedArray, width: number, height: number) => {
  const stride = width * 4;
  const rows = new Uint8Array((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    const from = y * stride;
    const to = y * (stride + 1);
    rows[to] = 2;
    for (let x = 0; x < stride; x += 1)
      rows[to + 1 + x] = pixels[from + x] - (y > 0 ? pixels[from + x - stride] : 0);
  }
  return zlibSync(rows, { level: 6 });
};

type Frame = { data: Uint8Array; startUs: number; endUs: number };

/** Keeps every frame, its exact color and its exact time, none of which a GIF can promise. */
export const createAnimatedPng = (width: number, height: number) => {
  const frames: Frame[] = [];
  let previous: Uint8ClampedArray | null = null;

  const addPixels = (pixels: Uint8ClampedArray, timestampUs: number, durationUs: number) => {
    const endUs = timestampUs + durationUs;
    const last = frames[frames.length - 1];
    const before = previous;
    previous = pixels;
    // A still part is one long frame, as far as the longest time a frame can have.
    if (
      before &&
      endUs - last.startUs <= LONGEST_US &&
      pixels.every((value, index) => value === before[index])
    ) {
      last.endUs = endUs;
      return;
    }
    frames.push({ data: packRows(pixels, width, height), startUs: timestampUs, endUs });
  };

  const finish = () => {
    const parts: Uint8Array[] = [Uint8Array.from(SIGNATURE)];
    const header = new Uint8Array(13);
    const headerView = new DataView(header.buffer);
    headerView.setUint32(0, width);
    headerView.setUint32(4, height);
    header.set([8, 6, 0, 0, 0], 8);
    parts.push(chunk("IHDR", header));
    const control = new Uint8Array(8);
    new DataView(control.buffer).setUint32(0, frames.length);
    parts.push(chunk("acTL", control));

    let sequence = 0;
    frames.forEach(({ data, startUs, endUs }, index) => {
      // From rounded times and not rounded lengths, so that nothing adds up.
      const ticksAt = (scale: number) =>
        Math.round((endUs * scale) / 1e6) - Math.round((startUs * scale) / 1e6);
      const scale = SCALES.find((each) => ticksAt(each) <= LONGEST_DELAY) ?? 100;
      const frameControl = new Uint8Array(26);
      const view = new DataView(frameControl.buffer);
      view.setUint32(0, sequence++);
      view.setUint32(4, width);
      view.setUint32(8, height);
      view.setUint16(20, Math.max(1, Math.min(LONGEST_DELAY, ticksAt(scale))));
      view.setUint16(22, scale);
      parts.push(chunk("fcTL", frameControl));
      if (index === 0) {
        parts.push(chunk("IDAT", data));
        return;
      }
      const numbered = new Uint8Array(data.length + 4);
      new DataView(numbered.buffer).setUint32(0, sequence++);
      numbered.set(data, 4);
      parts.push(chunk("fdAT", numbered));
    });
    parts.push(chunk("IEND", new Uint8Array(0)));
    return new Blob(parts as BlobPart[], { type: "image/png" });
  };

  return {
    addPixels,
    addFrame: ({ canvas, timestampUs, durationUs }) => {
      const context = canvas.getContext("2d");
      if (!context) throw new Error("The frame could not be read.");
      addPixels(context.getImageData(0, 0, width, height).data, timestampUs, durationUs);
    },
    finish,
  } satisfies FrameSink & Record<string, unknown>;
};
