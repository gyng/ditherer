export type Point = [number, number];
export type Size = { width: number; height: number };
export type Surface = {
  on: boolean;
  source: "program" | "A" | "B";
  corners: Point[];
  crop: number[];
  edges: number[];
  mask: Point[];
};
export type Layout = Size & { display: string; surfaces: Surface[] };
export const unit: Point[] = [
  [0, 0],
  [1, 0],
  [1, 1],
  [0, 1],
];
export const surface = (): Surface => ({
  on: true,
  source: "program",
  corners: unit.slice(),
  crop: [0, 0, 1, 1],
  edges: [0, 0, 0, 0],
  mask: [],
});
const range = (a: number[], n: number, max = 1) =>
  Array.isArray(a) && a.length === n && a.every((x) => Number.isFinite(x) && x >= 0 && x <= max);
const point = (p: Point) => range(p, 2);
function cross(a: Point, b: Point, c: Point) {
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
}
export function convex(points: Point[]) {
  const turns = points.map((p, i) => cross(p, points[(i + 1) % 4], points[(i + 2) % 4]));
  return turns.every((x) => x > 1e-5) || turns.every((x) => x < -1e-5);
}
export function readSurfaces(raw: unknown) {
  if (!Array.isArray(raw) || raw.length > 6) throw new Error("Use up to six surfaces");
  return raw.map((s: Surface) => {
    if (
      !s ||
      typeof s.on !== "boolean" ||
      !["A", "B", "program"].includes(s.source) ||
      Object.keys(s).some((k) => !Object.prototype.hasOwnProperty.call(surface(), k))
    )
      throw new Error("Invalid surface");
    if (
      !Array.isArray(s.corners) ||
      s.corners.length !== 4 ||
      !s.corners.every(point) ||
      !convex(s.corners)
    )
      throw new Error("Keep all four corners inside the picture without folding or crossing.");
    if (
      !range(s.crop, 4) ||
      s.crop[2] < 0.001 ||
      s.crop[3] < 0.001 ||
      s.crop[0] + s.crop[2] > 1 ||
      s.crop[1] + s.crop[3] > 1
    )
      throw new Error("Keep the crop inside the source");
    if (!range(s.edges, 4, 0.5)) throw new Error("Use edge widths from 0 to 0.5");
    if (
      !Array.isArray(s.mask) ||
      s.mask.length > 12 ||
      (s.mask.length > 0 && s.mask.length < 3) ||
      !s.mask.every(point)
    )
      throw new Error("Use 3–12 mask points inside the surface");
    return s;
  });
}
export function readLayout(raw: unknown): Layout {
  const l = raw as Layout;
  if (
    !l ||
    Object.keys(l).some((k) => !["width", "height", "display", "surfaces"].includes(k)) ||
    typeof l.display !== "string" ||
    !l.display ||
    l.display.length > 256 ||
    ![l.width, l.height].every((n) => Number.isInteger(n) && n > 0 && n <= 32768)
  )
    throw new Error("Invalid output size or display");
  return { ...l, surfaces: readSurfaces(l.surfaces) };
}
export function project(m: number[], [x, y]: Point): Point {
  const d = m[6] * x + m[7] * y + m[8];
  return [(m[0] * x + m[1] * y + m[2]) / d, (m[3] * x + m[4] * y + m[5]) / d];
}
// Least squares on normalized coordinates, with h33 fixed to one.
export function homography(src: Point[], dest: Point[]) {
  const rows = Array.from({ length: 8 }, () => Array(9).fill(0) as number[]);
  function add(r: number[]) {
    for (let i = 0; i < 8; i++) for (let j = 0; j < 9; j++) rows[i][j] += r[i] * r[j];
  }
  src.forEach(([x, y], i) => {
    const [a, b] = dest[i];
    add([x, y, 1, 0, 0, 0, -a * x, -a * y, a]);
    add([0, 0, 0, x, y, 1, -b * x, -b * y, b]);
  });
  for (let i = 0; i < 8; i++) {
    let p = i;
    for (let j = i + 1; j < 8; j++) if (Math.abs(rows[j][i]) > Math.abs(rows[p][i])) p = j;
    [rows[i], rows[p]] = [rows[p], rows[i]];
    const v = rows[i][i];
    if (Math.abs(v) < 1e-13) throw new Error("Spread the corners apart");
    for (let k = i; k <= 8; k++) rows[i][k] /= v;
    for (let j = 0; j < 8; j++)
      if (j !== i) {
        const scale = rows[j][i];
        for (let k = i; k <= 8; k++) rows[j][k] -= scale * rows[i][k];
      }
  }
  return [...rows.map((r) => r[8]), 1];
}
// Use the adjugate since a projective transform is scale invariant.
// Unlike a second fit with h33=1, this also works when the inverse
// vanishing line crosses the output origin.
export function toSurface(corners: Point[]) {
  const [a, b, c, d, e, f, g, h, i] = homography(unit, corners);
  return [
    e * i - f * h,
    c * h - b * i,
    b * f - c * e,
    f * g - d * i,
    a * i - c * g,
    c * d - a * f,
    d * h - e * g,
    b * g - a * h,
    a * e - b * d,
  ];
}
// Resolve a mirrored or rotated camera by choosing the corner order
// closest to upright in projector coordinates.
export function upright(corners: Point[]) {
  let best = corners,
    score = Infinity;
  for (const order of [corners, corners.slice().reverse()]) {
    for (let i = 0; i < 4; i++) {
      const candidate = order.slice(i).concat(order.slice(0, i));
      const loss = candidate.reduce(
        (total, [x, y], j) => total + (x - unit[j][0]) ** 2 + (y - unit[j][1]) ** 2,
        0,
      );
      if (loss < score) {
        score = loss;
        best = candidate;
      }
    }
  }
  return best;
}
export type Pair = { camera: Point; output: Point };
export function fitPlane(all: Pair[], size: Size, region?: Point[]) {
  const pairs = region
    ? all.filter(({ camera }) => {
        const sides = region.map((p, i) => cross(p, region[(i + 1) % 4], camera));
        return sides.every((v) => v >= 0) || sides.every((v) => v <= 0);
      })
    : all;
  const reject =
    "Too few consistent dots. Keep the camera still, dim the room and frame one flat surface.";
  if (pairs.length < 10) throw new Error(reject);
  const solve = (a: Pair[]) =>
    homography(
      a.map((p) => p.camera),
      a.map((p) => p.output),
    );
  function error(m: number[], p: Pair) {
    const [x, y] = project(m, p.camera);
    return Math.hypot((x - p.output[0]) * size.width, (y - p.output[1]) * size.height);
  }
  const tolerance = Math.max(3, Math.min(12, size.width * 0.004));
  let best: Pair[] = [];
  let seed = 12345;
  for (let i = 0; i < 180; i++) {
    const sample = Array.from(
      { length: 4 },
      () => pairs[Math.floor(((seed = (seed * 16807) % 2147483647) / 2147483647) * pairs.length)],
    );
    try {
      const m = solve(sample);
      const hits = pairs.filter((p) => error(m, p) <= tolerance);
      if (hits.length > best.length) best = hits;
      if (best.length === pairs.length) break;
    } catch {
      continue;
    }
  }
  if (best.length < Math.max(10, pairs.length * 0.65)) throw new Error(reject);
  const initial = solve(best);
  const good = pairs.filter((p) => error(initial, p) <= tolerance);
  if (good.length < Math.max(10, pairs.length * 0.65)) throw new Error(reject);
  // A tight cluster can have a tiny residual yet extrapolate badly across
  // the selected plane. Require support on both axes of the selection.
  if (region) {
    const local = toSurface(region);
    const points = good.map((p) => project(local, p.camera));
    for (const axis of [0, 1]) {
      const values = points.map((p) => p[axis]);
      if (Math.min(...values) > 0.32 || Math.max(...values) < 0.68)
        throw new Error(
          "Dots cover too little of this plane. Move closer or select a smaller area.",
        );
    }
  }
  const matrix = solve(good);
  const rms = Math.sqrt(good.reduce((sum, p) => sum + error(matrix, p) ** 2, 0) / good.length);
  if (!(rms < tolerance * 0.65))
    throw new Error("Poor fit (" + rms.toFixed(1) + " px). Move closer or use manual corners.");
  return { matrix, rms, count: good.length };
}
