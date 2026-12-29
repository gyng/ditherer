import { chunk } from "components/SaveAs/export/pngChunk";
import { packRows } from "components/SaveAs/export/animatedPng";

type Node = { color: number[]; axis: number; left?: Node | undefined; right?: Node | undefined };
function tree(colors: number[][], axis = 0): Node | undefined {
  if (!colors.length) return;
  colors.sort((a, b) => a[axis] - b[axis]);
  const mid = colors.length >> 1,
    next = (axis + 1) % 3;
  return {
    color: colors[mid],
    axis,
    left: tree(colors.slice(0, mid), next),
    right: tree(colors.slice(mid + 1), next),
  };
}
export function proofPixels(data: Uint8ClampedArray, inks?: number[][], gain = 0) {
  if (inks && !inks.length) throw new Error("Choose a non-empty palette.");
  const root = inks && tree(inks.slice());
  const cache = new Map<number, number[]>();
  let at = 0,
    best = Infinity,
    match: number[] = [];
  function visit(node: Node) {
    const { color, axis, left, right } = node;
    const d =
      (data[at] - color[0]) ** 2 + (data[at + 1] - color[1]) ** 2 + (data[at + 2] - color[2]) ** 2;
    if (d < best) {
      best = d;
      match = color;
    }
    const gap = data[at + axis] - color[axis];
    const first = gap < 0 ? left : right,
      second = gap < 0 ? right : left;
    if (first) visit(first);
    if (second && gap * gap < best) visit(second);
  }
  const paper = [248, 244, 232],
    black = [22, 21, 24];
  for (at = 0; at < data.length; at += 4) {
    if (!data[at + 3] && !gain) continue;
    if (root) {
      const key = (data[at] << 16) | (data[at + 1] << 8) | data[at + 2];
      let c = cache.get(key);
      if (!c) {
        best = Infinity;
        visit(root);
        c = match;
        if (cache.size < 65536) cache.set(key, c);
      }
      data[at] = c[0];
      data[at + 1] = c[1];
      data[at + 2] = c[2];
    }
    if (gain > 0)
      for (let k = 0; k < 3; k++) {
        const ink = 1 - data[at + k] / 255;
        const coverage = (Math.min(1, ink + gain * 0.04 * ink * (1 - ink)) * data[at + 3]) / 255;
        data[at + k] = paper[k] + (black[k] - paper[k]) * coverage;
      }
    if (gain > 0) data[at + 3] = 255;
  }
}
// Sending the bytes back through Canvas would premultiply translucent inks.
export function exactPng(pixels: Uint8ClampedArray, width: number, height: number) {
  const header = new Uint8Array(13),
    v = new DataView(header.buffer);
  v.setUint32(0, width);
  v.setUint32(4, height);
  header.set([8, 6], 8);
  return new Blob(
    [
      Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10),
      chunk("IHDR", header),
      chunk("sRGB", Uint8Array.of(0)),
      chunk("IDAT", packRows(pixels, width, height)),
      chunk("IEND", new Uint8Array()),
    ],
    { type: "image/png" },
  );
}
export function palettePng(canvas: HTMLCanvasElement, inks: number[][]) {
  const { width, height } = canvas;
  const { data } = canvas.getContext("2d")!.getImageData(0, 0, width, height);
  proofPixels(data, inks);
  return exactPng(data, width, height);
}
