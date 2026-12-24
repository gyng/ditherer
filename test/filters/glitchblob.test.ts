// @vitest-environment node
import { unzlibSync, zlibSync } from "fflate";
import { describe, expect, it, vi } from "vitest";

import {
  findJpegPicture,
  findWebpPicture,
  padWebp,
  computeCrc,
  damageRun,
  transformDrop,
  encodeBmp,
  postprocessPNG,
  preprocessPNG,
  repairPngRows,
  getU32,
  setU32,
  transformRepeat,
  transformSubstitute,
  transformTranspose,
} from "filters/glitchblob";

// glitchblob corrupts an encoded image's bitstream — 475 lines, noGL + noWASM,
// covered only by the smoke sweep's "doesn't throw / alpha > 100".
//
// Randomness is the whole point of a glitch filter, so there's no output to pin.
// What IS a contract:
//
//  - The PNG CRC it recomputes must be a real CRC-32. If it isn't, the browser
//    rejects the image, `isExpectedGlitchFailure` swallows the error (it matches
//    on "crc"/"decode"/"image"), and the filter silently does nothing — while
//    every existing test still passes. CRC-32 has published check values, so
//    this is an oracle rather than a guess.
//  - The transforms must never corrupt the header. Everything below `header`
//    is the part that keeps the file decodable at all; corrupt it and you get
//    the same silent no-op.
//  - The transforms must stay inside the buffer.
//
// The full filter needs a real browser (canvas.toBlob + createImageBitmap), so
// the byte-level core is what's reachable here.

const bytes = (s: string) => new Uint8Array([...s].map((c) => c.charCodeAt(0)));

const crcOf = (data: Uint8Array) => {
  const out = new Uint8Array(4);
  computeCrc(data, out);
  return getU32(out) >>> 0;
};

describe("CRC-32 matches the published check values", () => {
  // Standard CRC-32 (poly 0xedb88320, init 0xffffffff, final xor) — the one PNG
  // uses. These constants are from the spec, not from this implementation.
  it("the classic check value: CRC32('123456789') === 0xcbf43926", () => {
    expect(crcOf(bytes("123456789"))).toBe(0xcbf43926);
  });

  it("CRC32('') === 0", () => {
    expect(crcOf(new Uint8Array(0))).toBe(0);
  });

  it("CRC32('a') === 0xe8b7be43", () => {
    expect(crcOf(bytes("a"))).toBe(0xe8b7be43);
  });

  it("CRC32('IEND') === 0xae426082 — the constant every PNG ends with", () => {
    // If this is wrong, every PNG the filter emits is rejected by the decoder
    // and the glitch silently degrades to a no-op.
    expect(crcOf(bytes("IEND"))).toBe(0xae426082);
  });

  it("is sensitive to a single flipped bit", () => {
    const a = bytes("123456789");
    const b = bytes("123456789");
    b[0] ^= 0x01;
    expect(crcOf(a)).not.toBe(crcOf(b));
  });
});

describe("u32 round-trip", () => {
  it.each([0, 1, 255, 256, 0x12345678, 0xffffffff])("survives %i", (value) => {
    const buf = new Uint8Array(4);
    setU32(buf, value);
    expect(getU32(buf) >>> 0).toBe(value >>> 0);
  });

  it("is big-endian, as PNG requires", () => {
    const buf = new Uint8Array(4);
    setU32(buf, 0x01020304);
    expect(Array.from(buf)).toEqual([1, 2, 3, 4]);
  });
});

describe("transforms never touch the header", () => {
  // The header is what keeps the file decodable. Corrupting it doesn't produce a
  // glitchier image — it produces no image, which this filter swallows into a
  // silent no-op.
  const HEADER = 16;
  const makeInput = () => {
    const buf = new Uint8Array(128);
    for (let i = 0; i < buf.length; i++) buf[i] = (i * 7) & 0xff;
    return buf;
  };

  const TRANSFORMS: [string, (h: number, i: Uint8Array) => Uint8Array][] = [
    ["transpose", transformTranspose],
    ["substitute", transformSubstitute],
    ["repeat", transformRepeat],
    ["drop", (header, input) => transformDrop(header, input, Math.random, 20)],
  ];

  it.each(TRANSFORMS)("%s leaves the first `header` bytes alone", (_name, fn) => {
    // Random placement, so hammer it rather than trusting one roll.
    for (let trial = 0; trial < 300; trial++) {
      const input = makeInput();
      const before = input.slice(0, HEADER);
      const out = fn(HEADER, input);
      expect(Array.from(out.slice(0, HEADER))).toEqual(Array.from(before));
    }
  });

  it.each(TRANSFORMS)("%s stays inside the buffer", (_name, fn) => {
    // A Uint8Array write past the end is silently dropped rather than throwing,
    // so an out-of-range index would corrupt nothing and look fine — assert the
    // output length instead, which is the observable consequence.
    for (let trial = 0; trial < 300; trial++) {
      const input = makeInput();
      const out = fn(HEADER, input);
      expect(out.length).toBeGreaterThan(HEADER);
      expect(out.length).toBeLessThanOrEqual(input.length + 9);
    }
  });

  it("transpose swaps a pair and preserves the multiset", () => {
    // A swap moves bytes; it must not create or destroy any.
    const input = makeInput();
    const before = Array.from(input).sort((a, b) => a - b);
    const out = transformTranspose(HEADER, input);
    expect(Array.from(out).sort((a, b) => a - b)).toEqual(before);
    expect(out.length).toBe(128);
  });

  it("substitute changes exactly one byte, or none if it rolls the same value", () => {
    const input = makeInput();
    const before = Array.from(input);
    const out = transformSubstitute(HEADER, input);
    const diffs = Array.from(out).filter((v, i) => v !== before[i]).length;
    expect(diffs).toBeLessThanOrEqual(1);
    expect(out.length).toBe(128);
  });
});

describe("transformRepeat length behaviour", () => {
  it("can shrink the buffer by one when it rolls a zero-length run", () => {
    // Documenting real behaviour rather than asserting it's right: the run
    // length is `floor(random() * 10)`, so ~10% of the time it's 0 and the
    // "repeat" deletes the byte instead of duplicating it — output is
    // input.length - 1. Harmless for a glitch filter, surprising if you're
    // reading the name. Any length in [len-1, len+8] is reachable.
    const lengths = new Set<number>();
    for (let trial = 0; trial < 500; trial++) {
      const input = new Uint8Array(64);
      lengths.add(transformRepeat(8, input).length);
    }
    for (const l of lengths) {
      expect(l).toBeGreaterThanOrEqual(63);
      expect(l).toBeLessThanOrEqual(72);
    }
  });

  it("repeats the byte it landed on", () => {
    // With the RNG pinned, the run is a known length of a known byte.
    const input = new Uint8Array(32);
    for (let i = 0; i < input.length; i++) input[i] = i;
    // idx = 8 + floor(0.5 * 24) = 20 -> byte 20; run length = floor(0.5*10) = 5
    vi.spyOn(Math, "random").mockReturnValue(0.5);
    try {
      const out = transformRepeat(8, input);
      expect(out.length).toBe(32 + 5 - 1);
      expect(Array.from(out.slice(20, 25))).toEqual([20, 20, 20, 20, 20]);
      // Everything before the splice is untouched...
      expect(Array.from(out.slice(0, 20))).toEqual(Array.from({ length: 20 }, (_, i) => i));
      // ...and the tail after the replaced byte follows the run.
      expect(Array.from(out.slice(25, 30))).toEqual([21, 22, 23, 24, 25]);
    } finally {
      vi.restoreAllMocks();
    }
  });
});

describe("BMP", () => {
  const pixels = Uint8ClampedArray.from({ length: 5 * 3 * 4 }, (_, i) => i);
  const HEADER = 54;

  it("writes bottom-up rows of blue, green, red, padded to four bytes", () => {
    const bmp = encodeBmp(pixels, 5, 3);
    expect(bmp.length).toBe(HEADER + 16 * 3);
    expect(String.fromCharCode(bmp[0], bmp[1])).toBe("BM");
    // The last row of the image comes first: its first pixel is 40, 41, 42.
    expect([...bmp.slice(HEADER, HEADER + 3)]).toEqual([42, 41, 40]);
    expect([...bmp.slice(HEADER + 32, HEADER + 35)]).toEqual([2, 1, 0]);
  });

  it.each(["move", "mask", "stick", "drop", "shift", "swap"] as const)(
    "%s keeps the header and the size",
    (kind) => {
      const original = encodeBmp(pixels, 5, 3);
      for (let trial = 0; trial < 200; trial += 1) {
        const damaged = damageRun(HEADER, original.slice(), kind, Math.random, 20);
        expect(damaged.length).toBe(original.length);
        expect([...damaged.slice(0, HEADER)]).toEqual([...original.slice(0, HEADER)]);
      }
    },
  );
});

it("gives every PNG row a filter that exists, and leaves the pixels alone", () => {
  // Two pixels wide, 8-bit RGBA: a length, "IHDR", width, height, depth, type.
  const header = new Uint8Array([0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 2, 0, 0, 0, 3, 8, 6]);
  const rows = new Uint8Array(27).fill(200);
  repairPngRows(rows, header);
  rows.forEach((value, i) =>
    i % 9 === 0 ? expect(value).toBeLessThan(5) : expect(value).toBe(200),
  );
});

it("opens a PNG and writes one back that a decoder can read", () => {
  const rows = Uint8Array.from({ length: 27 }, (_, i) => (i % 9 === 0 ? 0 : i));
  const chunk = (type: string, data: Uint8Array) => {
    const out = new Uint8Array(data.length + 12);
    setU32(out.subarray(0, 4), data.length);
    out.set(bytes(type), 4);
    out.set(data, 8);
    return out;
  };
  const png = new Uint8Array([
    ...[0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
    ...chunk("IHDR", new Uint8Array([0, 0, 0, 2, 0, 0, 0, 3, 8, 6, 0, 0, 0])),
    ...chunk("IDAT", zlibSync(rows)),
    ...chunk("IEND", new Uint8Array()),
  ]);
  const opened = preprocessPNG(png);
  expect([...opened.filter]).toEqual([...rows]);
  const written = postprocessPNG(opened);
  const start = 8 + 25;
  const size = getU32(written.subarray(start, start + 4));
  expect([...unzlibSync(written.slice(start + 8, start + 8 + size))]).toEqual([...rows]);
});

describe("finding the picture inside a file", () => {
  it("skips a JPEG's tables, however long they are", () => {
    const table = [0xff, 0xdb, 0x00, 0x05, 1, 2, 3];
    const scan = [0xff, 0xda, 0x00, 0x04, 9, 9];
    const file = new Uint8Array([0xff, 0xd8, ...table, ...table, ...scan, 42, 43]);
    expect(file[findJpegPicture(file)!]).toBe(42);
    expect(findJpegPicture(file.subarray(0, 12))).toBeNull();
  });

  const webp = () => {
    const file = new Uint8Array(12 + 8 + 4 + 8 + 6);
    file.set(bytes("RIFF"), 0);
    file.set(bytes("WEBP"), 8);
    file.set(bytes("ICCP"), 12);
    file[16] = 3; // Odd, so one byte of padding follows.
    file.set(bytes("VP8 "), 24);
    file[28] = 6;
    file.set([1, 2, 3, 4, 5, 6], 32);
    return file;
  };

  it("finds a WebP's picture after its other chunks", () => {
    expect(findWebpPicture(webp())).toBe(32);
    expect(findWebpPicture(webp().subarray(0, 24))).toBeNull();
  });

  it("gives a WebP room to be read past its end, and says so in both sizes", () => {
    const shorter = webp().subarray(0, 36);
    const padded = padWebp(shorter, 32, webp().length);
    const view = new DataView(padded.buffer);
    expect([...padded.subarray(32, 37)]).toEqual([1, 2, 3, 4, 0]);
    expect(view.getUint32(4, true)).toBe(padded.length - 8);
    expect(view.getUint32(28, true)).toBeGreaterThan(1000);
    expect(32 + view.getUint32(28, true)).toBeLessThanOrEqual(padded.length);
  });
});
