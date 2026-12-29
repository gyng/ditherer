import { zlibSync } from "fflate";
import { chunk } from "./pngChunk";

const linear = (x: number) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4);
// ST 2084. SDR diffuse white is mapped to 203 cd/m².
function pq(x: number) {
  const y = (Math.max(0, x) * 0.0203) ** (2610 / 16384);
  return ((3424 / 4096 + (2413 / 128) * y) / (1 + (2392 / 128) * y)) ** (2523 / 32);
}
export function deepPng(
  pixels: ArrayLike<number>,
  width: number,
  height: number,
  hdr: boolean,
  scale = 1,
) {
  const header = new Uint8Array(13),
    v = new DataView(header.buffer);
  v.setUint32(0, width);
  v.setUint32(4, height);
  header.set([16, 6], 8);
  const rows = new Uint8Array(height * (1 + width * 8));
  const view = new DataView(rows.buffer);
  let at = 0;
  function write(value: number) {
    view.setUint16(at, Math.round(65535 * Math.min(1, Math.max(0, value))));
    at += 2;
  }
  for (let i = 0; i < width * height * 4; i += 4) {
    if (i % (4 * width) === 0) at++;
    const r = pixels[i] * scale,
      g = pixels[i + 1] * scale,
      b = pixels[i + 2] * scale;
    if (hdr) {
      const x = linear(r),
        y = linear(g),
        z = linear(b);
      write(pq(0.627404 * x + 0.329283 * y + 0.043313 * z));
      write(pq(0.069097 * x + 0.91954 * y + 0.011363 * z));
      write(pq(0.016391 * x + 0.088013 * y + 0.895596 * z));
    } else {
      write(r);
      write(g);
      write(b);
    }
    write(pixels[i + 3] * scale);
  }
  return new Blob(
    [
      Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10),
      chunk("IHDR", header),
      hdr ? chunk("cICP", Uint8Array.of(9, 16, 0, 1)) : chunk("sRGB", Uint8Array.of(0)),
      chunk("IDAT", zlibSync(rows)),
      chunk("IEND", new Uint8Array()),
    ],
    { type: "image/png" },
  );
}
export function deepCanvas(source: HTMLCanvasElement, hdr: boolean) {
  const { width, height } = source;
  const ctx = source.getContext("2d");
  if (!ctx) throw Error("Cannot read the image.");
  const high =
    (ctx.getContextAttributes?.() as { colorType?: string } | undefined)?.colorType === "float16";
  const pixels = ctx.getImageData(0, 0, width, height, {
    colorSpace: "srgb",
    pixelFormat: high ? "rgba-float16" : "rgba-unorm8",
  }).data;
  return deepPng(pixels, width, height, hdr, pixels.BYTES_PER_ELEMENT === 1 ? 1 / 255 : 1);
}
