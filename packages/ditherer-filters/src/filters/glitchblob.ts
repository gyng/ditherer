import {
  damageDefaults,
  damageOptions,
  damageRandom,
  damageTick,
  mulberry32,
} from "../utils/glitchDamage";
import { BOOL, ENUM, RANGE } from "../constants/controlTypes";
import { cloneCanvas } from "../utils/index";
import { sourcePixels } from "../utils/sourcePixels";
import { unzlibSync, zlibSync } from "fflate";
import { defineFilter, type FilterOptionValues } from "./types";

export const IMAGE_JPEG = "IMAGE_JPEG";
export const IMAGE_PNG = "IMAGE_PNG";
export const IMAGE_WEBP = "IMAGE_WEBP";
export const IMAGE_BMP = "IMAGE_BMP";

type Random = () => number;

const AREA = {
  ANYWHERE: "ANYWHERE",
  TOP: "TOP",
  MIDDLE: "MIDDLE",
  BOTTOM: "BOTTOM",
  BURST: "BURST",
};

const isBmp = (options: { format?: string }) =>
  options.format === IMAGE_BMP || !(String(options.format) in formatMap);

const formatMap: Record<string, string> = {
  [IMAGE_JPEG]: "image/jpeg",
  [IMAGE_PNG]: "image/png",
  [IMAGE_WEBP]: "image/webp",
  [IMAGE_BMP]: "image/bmp",
};

export const optionTypes = {
  format: {
    type: ENUM,
    options: [
      {
        name: "JPEG",
        value: IMAGE_JPEG,
        desc: "Blocks smear, shift and change color.",
      },
      {
        name: "PNG",
        value: IMAGE_PNG,
        desc: "Colors run down and across from each hit.",
      },
      {
        name: "WebP",
        value: IMAGE_WEBP,
        desc: "One hit can scramble everything below it.",
      },
      {
        name: "BMP",
        value: IMAGE_BMP,
        desc: "Clean horizontal slices. The rest stays intact.",
      },
    ],
    default: IMAGE_JPEG,
    desc: "Image format to corrupt",
  },
  errors: {
    type: RANGE,
    range: [0, 300],
    step: 1,
    default: 30,
    desc: "Hits per pattern. Cumulative divides the 300-hit limit across the patterns kept.",
  },
  area: {
    type: ENUM,
    label: "Where",
    options: [
      { name: "Anywhere", value: AREA.ANYWHERE },
      { name: "Top", value: AREA.TOP },
      { name: "Middle", value: AREA.MIDDLE },
      { name: "Bottom", value: AREA.BOTTOM },
      { name: "Burst", value: AREA.BURST, desc: "All hits land close together, somewhere random." },
    ],
    default: AREA.ANYWHERE,
    desc: "Where the hits land. In compressed formats the damage also spreads down from there.",
  },
  hitSize: {
    type: RANGE,
    label: "Hit size",
    range: [1, 100],
    step: 1,
    default: 20,
    desc: "How much of the file one hit can damage",
    visibleWhen: (options: { format?: string; errDrop?: boolean }) =>
      isBmp(options) || Boolean(options.errDrop),
  },
  errTranspose: {
    type: BOOL,
    label: "Move data",
    default: true,
    desc: "Puts data in the wrong place",
  },
  errSubstitute: {
    type: BOOL,
    label: "Scramble data",
    default: true,
    desc: "Overwrites data with wrong values",
  },
  errRepeat: {
    type: BOOL,
    label: "Repeat data",
    default: false,
    desc: "Gets stuck and writes the same data again",
  },
  errDrop: {
    type: BOOL,
    label: "Drop chunks",
    default: false,
    desc: "Loses pieces of the file. BMP shows black gaps, and other formats slip sideways.",
  },
  errShift: {
    type: BOOL,
    label: "Shift rows",
    default: false,
    desc: "Slides strips of the picture sideways",
    visibleWhen: isBmp,
  },
  errSwap: {
    type: BOOL,
    label: "Swap channels",
    default: false,
    desc: "Trades red, green and blue in strips of the picture",
    visibleWhen: isBmp,
  },
  hold: {
    type: BOOL,
    label: "Hold still",
    default: false,
    desc: "Reuse the same pattern while the picture moves. BMP keeps the same slices. Compressed formats can still flicker as the file changes.",
  },
  newDamage: {
    ...damageOptions.newDamage,
    options: [
      ...damageOptions.newDamage.options,
      {
        name: "Cumulative",
        value: "cumulative",
        desc: "Add damage at a set rate and keep recent hits on the moving picture. BMP keeps the same slices between hits.",
      },
    ],
  },
  rate: damageOptions.rate,
  patterns: {
    type: RANGE,
    label: "Patterns kept",
    range: [2, 12],
    step: 1,
    default: 4,
    desc: "How many patterns to layer before the oldest drops out. Four patterns at four per second keep one second of damage.",
    visibleWhen: (options: FilterOptionValues) =>
      !options.hold && options.newDamage === "cumulative",
  },
  seed: {
    type: RANGE,
    range: [0, 9999],
    step: 1,
    default: 1,
    desc: "Picks which damage is held",
    visibleWhen: (options: { hold?: boolean }) => Boolean(options.hold),
  },
  jpegQuality: {
    type: RANGE,
    label: "Quality",
    range: [0, 1],
    step: 0.01,
    default: 0.92,
    desc: "Quality before corruption. Lower gives larger, blockier damage.",
    visibleWhen: (options: { format?: string }) =>
      options.format === IMAGE_JPEG || options.format === IMAGE_WEBP,
  },
};

const defaults = {
  area: optionTypes.area.default,
  hitSize: optionTypes.hitSize.default,
  errDrop: optionTypes.errDrop.default,
  errShift: optionTypes.errShift.default,
  errSwap: optionTypes.errSwap.default,
  hold: optionTypes.hold.default,
  ...damageDefaults,
  patterns: optionTypes.patterns.default,
  seed: optionTypes.seed.default,
  errRepeat: optionTypes.errRepeat.default,
  errTranspose: optionTypes.errTranspose.default,
  errSubstitute: optionTypes.errSubstitute.default,
  errors: optionTypes.errors.default,
  format: optionTypes.format.default,
  jpegQuality: optionTypes.jpegQuality.default,
};

type GlitchblobOptions = FilterOptionValues & typeof defaults;

type PngContext = {
  filter: Uint8Array;
  skippedBeforeIdat: Uint8Array[];
  skippedAfterIdat: Uint8Array[];
};

class PngError extends Error {
  constructor(...params: ConstructorParameters<typeof Error>) {
    super(...params);
    const ErrorWithCaptureTrace = Error as ErrorConstructor & {
      captureStackTrace?: (
        _target: object,
        _constructorOpt?: abstract new (..._args: never[]) => object,
      ) => void;
    };
    ErrorWithCaptureTrace.captureStackTrace?.(this, PngError);
  }
}

const BMP_HEADER_SIZE = 54;

/** An uncompressed 24-bit BMP, which browsers can open but not write. */
export const encodeBmp = (
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
): Uint8Array<ArrayBuffer> => {
  const headerSize = BMP_HEADER_SIZE;
  const stride = Math.ceil((width * 3) / 4) * 4;
  const bytes = new Uint8Array(headerSize + stride * height);
  const view = new DataView(bytes.buffer);
  bytes.set([0x42, 0x4d]); // "BM"
  view.setUint32(2, bytes.length, true);
  view.setUint32(10, headerSize, true);
  view.setUint32(14, 40, true); // size of the info header
  view.setInt32(18, width, true);
  view.setInt32(22, height, true);
  view.setUint16(26, 1, true); // planes
  view.setUint16(28, 24, true); // bits per pixel
  view.setUint32(34, stride * height, true);
  for (let y = 0; y < height; y += 1) {
    // Rows run from the bottom up, in blue, green, red order.
    let to = headerSize + (height - 1 - y) * stride;
    for (let from = y * width * 4; from < (y + 1) * width * 4; from += 4) {
      bytes[to++] = pixels[from + 2];
      bytes[to++] = pixels[from + 1];
      bytes[to++] = pixels[from];
    }
  }
  return bytes;
};

// Serialise a canvas to a Blob. Works on both HTMLCanvasElement (main thread,
// uses the callback-based toBlob) and OffscreenCanvas (worker thread, uses
// the Promise-returning convertToBlob) so glitchblob can run in either.
const canvasToBlob = (
  image: HTMLCanvasElement | OffscreenCanvas,
  format: string,
  quality: number,
): Promise<Blob> => {
  const mime = formatMap[format];
  const offscreen = image as OffscreenCanvas;
  if (typeof offscreen.convertToBlob === "function") {
    return offscreen.convertToBlob({ type: mime, quality });
  }
  return new Promise((resolve, reject) => {
    (image as HTMLCanvasElement).toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error("Canvas export failed"));
      },
      mime,
      quality,
    );
  });
};

const blobToImage = (blob: Blob) => createImageBitmap(blob);

const isExpectedGlitchFailure = (error: unknown) => {
  if (!(error instanceof Error)) return false;
  const message = error.message.toLowerCase();
  return (
    message.includes("invalid length/literal") ||
    message.includes("invalid distance") ||
    message.includes("unexpected eof") ||
    message.includes("crc") ||
    message.includes("image") ||
    message.includes("decode") ||
    message.includes("usable")
  );
};

const blobToUint8Array = async (blob: Blob) => new Uint8Array(await blob.arrayBuffer());

export const transformTranspose = (
  header: number,
  input: Uint8Array,
  random: Random = Math.random,
): Uint8Array => {
  const idx = header + Math.floor(random() * (input.length - header - 1));
  const tmp = input[idx];
  input[idx] = input[idx + 1];
  input[idx + 1] = tmp;
  return input;
};

export const transformSubstitute = (
  header: number,
  input: Uint8Array,
  random: Random = Math.random,
): Uint8Array => {
  const by = Math.floor(random() * 256);
  const idx = header + Math.floor(random() * (input.length - header));
  input[idx] = by;
  return input;
};

export const transformRepeat = (
  header: number,
  input: Uint8Array,
  random: Random = Math.random,
): Uint8Array => {
  const idx = header + Math.floor(random() * (input.length - header));
  const by = input[idx];

  const repeatedBuf = new Uint8Array(Math.floor(random() * 10));
  for (let i = 0; i < repeatedBuf.length; i += 1) {
    repeatedBuf[i] = by;
  }

  const newOut = new Uint8Array(input.length + repeatedBuf.length - 1);
  newOut.set(input.subarray(0, idx), 0);
  let wrote = idx;
  newOut.set(repeatedBuf, wrote);
  wrote += repeatedBuf.length;
  newOut.set(input.subarray(idx + 1), wrote);
  return newOut;
};

/** A place in the data with room for a run of `length` bytes after the header. */
const runStart = (header: number, total: number, length: number, random: Random) =>
  header + Math.floor(random() * Math.max(0, total - header - length));

/** Leaves a run out. Everything after it moves up. */
export const transformDrop = (
  header: number,
  input: Uint8Array,
  random: Random,
  longest: number,
): Uint8Array => {
  const room = Math.max(0, input.length - header - 1);
  const length = Math.min(room, 1 + Math.floor(random() * longest));
  const start = runStart(header, input.length, length, random);
  const shorter = new Uint8Array(input.length - length);
  shorter.set(input.subarray(0, start));
  shorter.set(input.subarray(start + length), start);
  return shorter;
};

export type RunDamage = "move" | "mask" | "stick" | "drop" | "shift" | "swap";

/**
 * One error in raw pixels, where a single byte would be one speck. Damages a run
 * of up to `longest` bytes instead, and never changes the size.
 */
export const damageRun = (
  header: number,
  bytes: Uint8Array,
  kind: RunDamage,
  random: Random,
  longest: number,
): Uint8Array => {
  return applyDamage(bytes, chooseDamage(header, bytes.length, kind, random, longest));
};

function chooseDamage(
  header: number,
  total: number,
  kind: RunDamage,
  random: Random,
  longest: number,
) {
  // Mostly short runs, with a few long ones.
  const length = Math.min(total - header, 3 + Math.floor(random() ** 2 * longest));
  const start = runStart(header, total, length, random);
  const value =
    kind === "move"
      ? runStart(header, total, length, random)
      : kind === "mask"
        ? 1 + Math.floor(random() * 255)
        : kind === "shift"
          ? Math.floor(random() * length)
          : 0;
  return { kind, start, length, value };
}

function applyDamage(
  bytes: Uint8Array,
  { kind, start, length, value }: ReturnType<typeof chooseDamage>,
) {
  const run = bytes.subarray(start, start + length);
  if (kind === "move") {
    bytes.copyWithin(start, value, value + length);
  } else if (kind === "mask") {
    for (let i = 0; i < length; i += 1) run[i] ^= value;
  } else if (kind === "stick") {
    for (let i = 3; i < length; i += 1) run[i] = run[i - 3];
  } else if (kind === "drop") {
    run.fill(0);
  } else if (kind === "shift") {
    const head = run.slice(0, value);
    run.copyWithin(0, value);
    run.set(head, length - value);
  } else {
    for (let i = 0; i + 2 < length; i += 3) {
      const first = run[i];
      run[i] = run[i + 1];
      run[i + 1] = run[i + 2];
      run[i + 2] = first;
    }
  }
  return bytes;
}

/** The part of the picture that gets hit, as fractions from the top. */
const hitArea = (area: string, random: Random): [number, number] => {
  if (area === AREA.TOP) return [0, 1 / 3];
  if (area === AREA.MIDDLE) return [1 / 3, 2 / 3];
  if (area === AREA.BOTTOM) return [2 / 3, 1];
  if (area === AREA.BURST) {
    const start = random() * 0.85;
    return [start, start + 0.15];
  }
  return [0, 1];
};

export function patternsKept(options: FilterOptionValues) {
  if (options.hold || options.newDamage !== "cumulative") return 1;
  const [min, max] = optionTypes.patterns.range;
  return Math.max(min, Math.min(max, Math.round(Number(options.patterns)) || defaults.patterns));
}

// Replay the edits from oldest to newest on the current source. Keeping
// previous output pixels would freeze the subject and make seeks, dropped
// frames and preview/worker handoffs change the result.
function damagePatterns(options: FilterOptionValues) {
  const errors = Number(options.errors ?? defaults.errors);
  if (options.hold) return { errors, randoms: [mulberry32(Number(options.seed ?? defaults.seed))] };
  if (options.newDamage !== "cumulative") return { errors, randoms: [damageRandom(options)] };
  const keep = patternsKept(options);
  const tick = Math.max(0, damageTick(options) || 0);
  const length = Math.min(keep, tick + 1);
  return {
    // Bound both raw runs and edits that resize a compressed file. Use
    // the full window for the cap so earlier patterns don't shrink on load.
    errors: Math.min(errors, Math.floor(optionTypes.errors.range[1] / keep)),
    randoms: Array.from({ length }, (_, i) => damageRandom(options, tick - length + 1 + i)),
  };
}

// Raw BMP corruption never changes the file length, so the same seeded
// sequence can be replayed over bytes or sampled directly from source pixels.
export function* bmpRuns(
  size: number,
  options: FilterOptionValues,
  patterns = damagePatterns(options),
) {
  const longest = size * 0.002 * Number(options.hitSize ?? defaults.hitSize);
  const kinds: RunDamage[] = [];
  if (options.errTranspose) kinds.push("move");
  if (options.errSubstitute) kinds.push("mask");
  if (options.errRepeat) kinds.push("stick");
  if (options.errDrop) kinds.push("drop");
  if (options.errShift) kinds.push("shift");
  if (options.errSwap) kinds.push("swap");
  if (!kinds.length) return;
  for (const random of patterns.randoms) {
    const [top, bottom] = hitArea(String(options.area ?? defaults.area), random);
    // BMP stores the bottom row first. Offsets exclude its header.
    const from = Math.floor(size * (1 - bottom)),
      to = Math.ceil(size * (1 - top));
    if (to - from < 2) continue;
    for (let i = 0; i < patterns.errors; i++) {
      const kind = kinds[Math.floor(random() * kinds.length)];
      yield chooseDamage(from, to, kind, random, longest);
    }
  }
}

export const setU32 = (data: Uint8Array, value: number) => {
  const tmpBuf = new ArrayBuffer(4);
  new DataView(tmpBuf).setUint32(0, value);

  data[0] = new Uint8Array(tmpBuf)[0];
  data[1] = new Uint8Array(tmpBuf)[1];
  data[2] = new Uint8Array(tmpBuf)[2];
  data[3] = new Uint8Array(tmpBuf)[3];
};

export const getU32 = (data: Uint8Array) => {
  const tmpBuf = new ArrayBuffer(4);

  new Uint8Array(tmpBuf)[0] = data[0];
  new Uint8Array(tmpBuf)[1] = data[1];
  new Uint8Array(tmpBuf)[2] = data[2];
  new Uint8Array(tmpBuf)[3] = data[3];

  return new DataView(tmpBuf).getUint32(0);
};

const crcTable = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

export const computeCrc = (data: Uint8Array, crcBuf: Uint8Array) => {
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i += 1) {
    crc = (crc >>> 8) ^ crcTable[(crc ^ data[i]) & 0xff];
  }
  crc ^= 0xffffffff;

  setU32(crcBuf, crc);
};

/**
 * Each row of a PNG starts with a byte that picks one of five filters, and one
 * wrong value makes the whole file unreadable. Data that slipped sideways puts
 * pixels there, so every row gets a filter that exists.
 */
export const repairPngRows = (rows: Uint8Array, header: Uint8Array) => {
  const width = getU32(header.subarray(8, 12));
  const bitDepth = header[16];
  const channels = ({ 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 } as Record<number, number>)[header[17]] ?? 4;
  const stride = 1 + Math.ceil((width * channels * bitDepth) / 8);
  for (let row = 0; row < rows.length; row += stride) rows[row] %= 5;
};

export const postprocessPNG = (ctx: PngContext) => {
  const CHUNK_SIZE = 8192;
  // prettier-ignore
  const pngHeader = new Uint8Array([ 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

  let outSize = pngHeader.length;
  const filterDeflate = zlibSync(ctx.filter, { level: 1 });

  for (let i = 0; i < ctx.skippedBeforeIdat.length; i += 1) {
    outSize += ctx.skippedBeforeIdat[i].length;
  }

  for (let s = 0; s < filterDeflate.length; s += CHUNK_SIZE) {
    outSize += filterDeflate.subarray(s, s + CHUNK_SIZE).length + 12;
  }

  for (let i = 0; i < ctx.skippedAfterIdat.length; i += 1) {
    outSize += ctx.skippedAfterIdat[i].length;
  }

  const out = new Uint8Array(outSize);
  let outOff = 0;
  out.set(pngHeader, outOff);
  outOff += pngHeader.length;
  for (let i = 0; i < ctx.skippedBeforeIdat.length; i += 1) {
    out.set(ctx.skippedBeforeIdat[i], outOff);
    outOff += ctx.skippedBeforeIdat[i].length;
  }

  for (let s = 0; s < filterDeflate.length; s += CHUNK_SIZE) {
    const data = filterDeflate.subarray(s, s + CHUNK_SIZE);
    const chunkTmp = new Uint8Array(data.length + 12);

    setU32(chunkTmp.subarray(0, 4), data.length);
    chunkTmp[4 + 0] = 73;
    chunkTmp[4 + 1] = 68;
    chunkTmp[4 + 2] = 65;
    chunkTmp[4 + 3] = 84;

    let chunkOffset = 8;
    chunkTmp.set(data, chunkOffset);
    chunkOffset += data.length;
    computeCrc(chunkTmp.subarray(4, chunkOffset), chunkTmp.subarray(chunkOffset, chunkOffset + 4));
    chunkOffset += 4;
    out.set(chunkTmp.subarray(0, chunkOffset), outOff);
    outOff += chunkOffset;
  }

  for (let i = 0; i < ctx.skippedAfterIdat.length; i += 1) {
    out.set(ctx.skippedAfterIdat[i], outOff);
    outOff += ctx.skippedAfterIdat[i].length;
  }

  return out;
};

export const preprocessPNG = (buffer: Uint8Array): PngContext => {
  let offset = 0;
  const skippedBeforeIdat: Uint8Array[] = [];
  const skippedAfterIdat: Uint8Array[] = [];

  // prettier-ignore
  const pngHeader = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  for (; offset < pngHeader.length; offset += 1) {
    if (buffer[offset] !== pngHeader[offset]) {
      throw new PngError("invalid magic");
    }
  }
  let dataBytes = 0;
  // measure.
  for (;;) {
    if (buffer.length < offset + 4) {
      throw new PngError("truncated");
    }
    const length = getU32(buffer.subarray(offset, offset + 4));
    if (length < 0) {
      throw new Error("Unreachable?");
    }
    offset += 4;

    if (buffer.length < offset + length + 4) {
      // not a valid PNG
      throw new PngError("truncated");
    }
    const headerType = String.fromCharCode.apply(
      null,
      Array.from(buffer.subarray(offset, offset + 4)),
    );
    offset += 4;

    dataBytes += length;
    offset += length;

    offset += 4;
    if (headerType === "IEND") {
      break;
    }
  }

  offset = 0;
  const filterDeflated = new Uint8Array(dataBytes);
  let outPos = 0;
  let beforeIdat = true;
  for (; offset < pngHeader.length; offset += 1) {
    if (buffer[offset] !== pngHeader[offset]) {
      // not a PNG
      throw new PngError("invalid magic");
    }
  }
  for (;;) {
    if (buffer.length < offset + 4) {
      // not a valid PNG
      throw new PngError("truncated");
    }

    const chunkStart = offset;
    const length = getU32(buffer.subarray(offset, offset + 4));
    offset += 4;
    if (length < 0) {
      throw new Error("Unreachable?");
    }
    if (buffer.length < offset + length + 4) {
      // not a valid PNG
      throw new PngError("truncated");
    }
    const headerType = String.fromCharCode.apply(
      null,
      Array.from(buffer.subarray(offset, offset + 4)),
    );
    offset += 4;
    if (headerType === "IDAT") {
      for (let i = 0; i < length; i += 1) {
        filterDeflated[outPos] = buffer[offset + i];
        outPos += 1;
      }
      beforeIdat = false;
    }
    offset += length;
    offset += 4;

    if (headerType !== "IDAT") {
      const chunk = buffer.subarray(chunkStart, offset);
      if (beforeIdat) {
        skippedBeforeIdat.push(chunk);
      } else {
        skippedAfterIdat.push(chunk);
      }
    }
    if (headerType === "IEND") {
      break;
    }
  }
  return {
    filter: unzlibSync(filterDeflated),
    skippedBeforeIdat,
    skippedAfterIdat,
  };
};

/** Where a JPEG's picture starts, after the tables it cannot be read without. */
export const findJpegPicture = (bytes: Uint8Array): number | null => {
  for (let at = 2; at + 4 <= bytes.length && bytes[at] === 0xff;) {
    const next = at + 2 + ((bytes[at + 2] << 8) | bytes[at + 3]);
    if (bytes[at + 1] === 0xda) return next < bytes.length ? next : null;
    at = next;
  }
  return null;
};

/** Size of the lossy frame header; the lossless one is shorter. */
const WEBP_FRAME_HEADER = 10;

/** Where the data of a WebP's picture starts, after its chunk's name and size. */
export const findWebpPicture = (bytes: Uint8Array): number | null => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let at = 12; at + 8 <= bytes.length;) {
    const name = String.fromCharCode(...bytes.subarray(at, at + 4));
    if (name === "VP8 " || name === "VP8L") return at + 8;
    const size = view.getUint32(at + 4, true);
    at += 8 + size + (size % 2);
  }
  return null;
};

/**
 * Damage near the end sends the decoder past the end of the picture, which it refuses.
 * Zeros after it give it something to read. Also makes up for dropped data.
 */
export const padWebp = (bytes: Uint8Array, picture: number, original: number) => {
  const data = Math.max(bytes.length, original) - picture;
  const size = data + Math.max(1000, data >> 2);
  const padded = new Uint8Array(picture + size + (size % 2));
  padded.set(bytes);
  const view = new DataView(padded.buffer);
  view.setUint32(4, padded.length - 8, true);
  view.setUint32(picture - 4, size, true);
  return padded;
};

const glitchblob = async (
  input: HTMLCanvasElement | OffscreenCanvas,
  options: GlitchblobOptions = defaults,
): Promise<HTMLCanvasElement | OffscreenCanvas> => {
  const { errRepeat, errSubstitute, errTranspose, errDrop } = options;
  const area = options.area ?? defaults.area;
  const hitSize = options.hitSize ?? defaults.hitSize;
  const patterns = damagePatterns(options);
  // Chains saved with a format that never worked get a real one.
  const format = options.format in formatMap ? options.format : IMAGE_BMP;
  const quality = options.jpegQuality ?? defaults.jpegQuality;
  const output = cloneCanvas(input, false);
  const outputCtx = output.getContext("2d");
  if (!outputCtx) return output;

  // A 24-bit BMP is already raw data. Restore the edited BGR rows directly
  // instead of creating two blobs and decoding a new bitmap for every frame.
  // sourcePixels also handles a bitmap or WebGL canvas from an earlier step.
  if (format === IMAGE_BMP) {
    const { width, height } = input;
    const pixels = sourcePixels(input, output);
    if (!pixels) return input;
    const body = encodeBmp(pixels, width, height).subarray(BMP_HEADER_SIZE);
    for (const run of bmpRuns(body.length, options, patterns)) applyDamage(body, run);
    const stride = body.length / height;
    let to = 0;
    for (let y = height - 1; y >= 0; y--) {
      let from = y * stride;
      for (let x = 0; x < width; x++) {
        pixels[to++] = body[from + 2];
        pixels[to++] = body[from + 1];
        pixels[to++] = body[from];
        pixels[to++] = 255;
        from += 3;
      }
    }
    outputCtx.putImageData(new ImageData(pixels, width, height), 0, 0);
    return output;
  }

  const corruptor = (corruptedArg: Uint8Array, fmt: string): Uint8Array => {
    let corrupted = corruptedArg;
    let context: PngContext | undefined;
    const webp = fmt === IMAGE_WEBP ? findWebpPicture(corrupted) : null;
    let header =
      (webp ? webp + WEBP_FRAME_HEADER : null) ??
      (fmt === IMAGE_JPEG ? findJpegPicture(corrupted) : null) ??
      Math.round(Math.min(100, 0.9 * corrupted.length));

    if (fmt === IMAGE_PNG) {
      context = preprocessPNG(corrupted);
      corrupted = context.filter;
      header = 0;
    }

    const corruptors: Array<(from: number, data: Uint8Array, random: Random) => Uint8Array> = [];
    if (errTranspose) corruptors.push(transformTranspose);
    if (errSubstitute) corruptors.push(transformSubstitute);
    if (errRepeat) corruptors.push(transformRepeat);
    if (errDrop)
      corruptors.push((from, data, random) => transformDrop(from, data, random, hitSize));

    for (const random of patterns.randoms) {
      const [start, end] = hitArea(area, random);
      for (let i = 0; corruptors.length > 0 && i < patterns.errors; i += 1) {
        const body = corrupted.length - header;
        const from = header + Math.floor(body * start);
        const to = header + Math.ceil(body * end);
        if (to - from < 2) break;
        // The functions hit anywhere after `from`, so they get the data up to `to`.
        const hit = corruptors[Math.floor(random() * corruptors.length)];
        const target = corrupted.subarray(0, to);
        const damaged = hit(from, target, random);
        if (damaged === target) continue;
        const joined = new Uint8Array(damaged.length + corrupted.length - to);
        joined.set(damaged);
        joined.set(corrupted.subarray(to), damaged.length);
        corrupted = joined;
      }
    }

    if (webp) corrupted = padWebp(corrupted, webp, corruptedArg.length);
    if (fmt === IMAGE_PNG && context != null) {
      // The decoder needs the amount of data that the header promises.
      const filter = new Uint8Array(context.filter.length);
      filter.set(corrupted.subarray(0, filter.length));
      repairPngRows(filter, context.skippedBeforeIdat[0]);
      context.filter = filter;
      corrupted = postprocessPNG(context);
    }
    return corrupted;
  };

  // Random corruption can produce an unrecoverable byte stream; decoders
  // then throw. Retry up to ten times before giving up (identical policy
  // to the prior dispatch-based implementation).
  const MAX_RETRIES = 10;
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt += 1) {
    try {
      const blob = await canvasToBlob(input, format, quality);
      const bytes = await blobToUint8Array(blob);
      const corrupted = corruptor(bytes, format);
      const bitmap = await blobToImage(
        new Blob([Uint8Array.from(corrupted)], { type: formatMap[format] }),
      );
      try {
        outputCtx.drawImage(bitmap, 0, 0);
      } finally {
        bitmap.close?.();
      }
      return output;
    } catch (error) {
      if (attempt === MAX_RETRIES) {
        if (!isExpectedGlitchFailure(error)) {
          console.warn("[glitchblob] async corruption failed", error);
        }
        // Nothing readable came out, so show the picture undamaged.
        outputCtx.drawImage(input, 0, 0);
        return output;
      }
      // otherwise: loop and retry with a fresh round of corruption
    }
  }
  return output;
};

export default defineFilter({
  name: "Glitch",
  func: glitchblob,
  options: defaults,
  optionTypes,
  defaults,
  temporal: true,
  cacheTick: damageTick,
  noGL: "WebGPU can handle BMP edits while other formats need browser codecs",
  noWASM: "The browser handles compressed images and BMP uses direct byte edits",
});
