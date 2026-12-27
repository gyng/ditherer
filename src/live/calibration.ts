import type { Point, Pair } from "./projection";
export const dots: Point[] = Array.from({ length: 192 }, (_, i) => [
  ((i % 16) + 0.5) / 16,
  (Math.floor(i / 16) + 0.5) / 12,
]);
// Scramble spatial neighbours so even a small patch has a mix of on and off.
const code = (id: number) => (id * 157 + 73) & 255;
export const lit = (id: number, bit: number) =>
  bit === -1 || (bit >= 0 && !!(code(id) & (1 << bit)));
export function pattern(canvas: HTMLCanvasElement, bit: number) {
  const c = canvas.getContext("2d")!;
  c.fillStyle = "black";
  c.fillRect(0, 0, canvas.width, canvas.height);
  c.fillStyle = "white";
  dots.forEach(([x, y], i) => {
    if (!lit(i, bit)) return;
    c.beginPath();
    c.arc(
      x * canvas.width,
      y * canvas.height,
      Math.min(canvas.width / 16, canvas.height / 12) * 0.18,
      0,
      Math.PI * 2,
    );
    c.fill();
  });
}
type Spot = { camera: Point; contrast: number };
// Local contrast cancels additive ambient light. Re-evaluate the surround
// for every frame to tolerate exposure and white balance adjustments.
function contrast(frame: Uint8Array, x: number, y: number, w: number, h: number) {
  const r = Math.max(4, Math.round(Math.min(w, h) / 53));
  let base = 0;
  for (const [a, b] of [
    [-r, 0],
    [r, 0],
    [0, -r],
    [0, r],
  ])
    base += frame[Math.max(0, Math.min(h - 1, y + b)) * w + Math.max(0, Math.min(w - 1, x + a))];
  return frame[y * w + x] - base / 4;
}
export function detect(dark: Uint8Array, img: Uint8Array, w: number, h: number) {
  const visible = new Uint8Array(img.length);
  // Estimate the shift of the background from the dark reference.
  const shifts = [];
  for (let i = 0; i < img.length; i += 103) shifts.push(img[i] - dark[i]);
  shifts.sort((a, b) => a - b);
  const threshold = shifts[Math.floor(shifts.length * 0.5)] + 15;
  for (let i = 0; i < img.length; i++) if (img[i] - dark[i] > threshold) visible[i] = 1;
  const spots: Spot[] = [];
  const queue = new Int32Array(img.length);
  for (let start = 0; start < img.length; start++) {
    if (!visible[start]) continue;
    visible[start] = 0;
    queue[0] = start;
    let n = 1,
      x = 0,
      y = 0,
      sum = 0;
    for (let i = 0; i < n; i++) {
      const j = queue[i],
        v = img[j] - dark[j] - threshold + 1;
      x += (j % w) * v;
      y += Math.floor(j / w) * v;
      sum += v;
      for (const k of [j - 1, j + 1, j - w, j + w])
        if (visible[k]) {
          visible[k] = 0;
          queue[n++] = k;
        }
    }
    if (n < 4 || n > img.length / 250) continue;
    x /= sum;
    y /= sum;
    const level = contrast(img, Math.round(x), Math.round(y), w, h);
    if (level > 12) spots.push({ camera: [(x + 0.5) / w, (y + 0.5) / h], contrast: level });
  }
  return spots.sort((a, b) => b.contrast - a.contrast).slice(0, 300);
}
export const strengths = (spots: Spot[], img: Uint8Array, w: number, h: number) =>
  spots.map(
    (s) =>
      contrast(img, Math.floor(s.camera[0] * w), Math.floor(s.camera[1] * h), w, h) / s.contrast,
  );
export function decode(spots: Spot[], bits: number[][]) {
  const found = new Map<number, Pair | null>();
  spots.forEach(({ camera }, i) => {
    const id = dots.findIndex((_, id) =>
      bits.every((values, b) => lit(id, b) === values[i] > 0.48),
    );
    if (id >= 0) found.set(id, found.has(id) ? null : { camera, output: dots[id] });
  });
  return Array.from(found.values()).filter((p): p is Pair => !!p);
}
