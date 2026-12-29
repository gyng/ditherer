import { zlibSync } from "fflate";
import { chunk } from "./pngChunk";
export type Profile = "srgb" | "display-p3";
const encoder = new TextEncoder();
// ICC.1 matrix/TRC display profile with a D50 profile connection space.
// Both spaces use the sRGB transfer curve and the same D65 adaptation.
export function rgbProfile(space: Profile) {
  const bytes = new Uint8Array(1024),
    v = new DataView(bytes.buffer);
  const text = (at: number, s: string) => bytes.set(encoder.encode(s), at);
  const word = (at: number, n: number) => v.setUint32(at, n);
  const fixed = (at: number, numbers: number[]) =>
    numbers.forEach((n, i) => v.setInt32(at + 4 * i, Math.round(n * 65536)));
  const white = [0.9642, 1, 0.8249];
  word(8, 0x04300000);
  text(12, "mntrRGB XYZ ");
  [2026, 1, 1, 0, 0, 0].forEach((n, i) => v.setUint16(24 + 2 * i, n));
  text(36, "acsp");
  word(64, 1);
  fixed(68, white);
  const count = 10;
  word(128, count);
  let at = 132 + 12 * count,
    entry = 132;
  function tag(name: string, type: string, size: number) {
    text(entry, name);
    word(entry + 4, at);
    word(entry + 8, size);
    entry += 12;
    text(at, type);
    const start = at;
    at += (size + 3) & ~3;
    return start;
  }
  function label(name: string, s: string) {
    const i = tag(name, "mluc", 28 + s.length * 2);
    word(i + 8, 1);
    word(i + 12, 12);
    text(i + 16, "enUS");
    word(i + 20, s.length * 2);
    word(i + 24, 28);
    for (let k = 0; k < s.length; k++) v.setUint16(i + 28 + 2 * k, s.charCodeAt(k));
  }
  label("desc", space === "srgb" ? "Ditherer sRGB" : "Ditherer Display P3");
  label("cprt", "Public domain");
  fixed(tag("wtpt", "XYZ ", 20) + 8, white);
  fixed(
    tag("chad", "sf32", 44) + 8,
    [1.047886, 0.022919, -0.050216, 0.029582, 0.990484, -0.017079, -0.009252, 0.015073, 0.751678],
  );
  const columns =
    space === "srgb"
      ? [
          [0.436075, 0.222505, 0.013932],
          [0.385065, 0.716879, 0.097105],
          [0.14306, 0.060616, 0.713863],
        ]
      : [
          [0.515102, 0.241182, -0.001049],
          [0.291965, 0.692236, 0.041881],
          [0.157133, 0.066582, 0.784068],
        ];
  for (const [i, key] of ["r", "g", "b"].entries()) {
    fixed(tag(key + "XYZ", "XYZ ", 20) + 8, columns[i]);
    const curve = tag(key + "TRC", "para", 32);
    v.setUint16(curve + 8, 3);
    fixed(curve + 12, [2.4, 1 / 1.055, 0.055 / 1.055, 1 / 12.92, 0.04045]);
  }
  word(0, at);
  return bytes.slice(0, at);
}
export async function profilePng(
  source: HTMLCanvasElement,
  space: Profile,
  original?: CanvasImageSource | null,
) {
  const target = document.createElement("canvas");
  target.width = source.width;
  target.height = source.height;
  const ctx = target.getContext("2d", { colorSpace: space });
  if (!ctx || ctx.getContextAttributes?.().colorSpace !== space)
    throw new Error("This browser cannot export that color space.");
  ctx.drawImage(
    space === "display-p3" && original ? original : source,
    0,
    0,
    target.width,
    target.height,
  );
  const png = await new Promise<Blob>((resolve, reject) =>
    target.toBlob((b) => (b ? resolve(b) : reject(new Error("PNG encoding failed"))), "image/png"),
  );
  const data = new Uint8Array(await png.arrayBuffer()),
    view = new DataView(data.buffer);
  const parts: BlobPart[] = [
    data.subarray(0, 33),
    chunk("iCCP", Uint8Array.of(...encoder.encode(space), 0, 0, ...zlibSync(rgbProfile(space)))),
  ];
  for (let i = 33; i < data.length;) {
    const end = i + view.getUint32(i) + 12;
    const name = String.fromCharCode(...data.subarray(i + 4, i + 8));
    if (!["sRGB", "iCCP", "gAMA", "cHRM", "cICP"].includes(name)) parts.push(data.subarray(i, end));
    i = end;
  }
  return new Blob(parts, { type: "image/png" });
}
