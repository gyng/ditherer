import { RANGE, BOOL, PALETTE } from "../constants/controlTypes";
import { nearest } from "../palettes/index";
import {
  cloneCanvas,
  getBufferIndex,
  rgba,
  paletteGetColor,
  logFilterBackend,
} from "../utils/index";
import { defineFilter } from "./types";

// Upper bound that the audio-modulation path can't push past. Bowyer-Watson
// is O(n²), as each point is tested against every triangle so far.
const POINT_COUNT_CAP = 800;

export const optionTypes = {
  pointCount: {
    type: RANGE,
    range: [50, POINT_COUNT_CAP],
    step: 10,
    default: 300,
    desc: "Number of triangulation vertices",
  },
  edgeWeight: {
    type: RANGE,
    range: [0, 1],
    step: 0.05,
    default: 0.5,
    desc: "Bias points toward image edges vs random",
  },
  showEdges: { type: BOOL, default: false, desc: "Draw triangle outlines" },
  seed: {
    type: RANGE,
    range: [0, 999],
    step: 1,
    default: 42,
    desc: "Random seed for point placement",
  },
  palette: { type: PALETTE, default: nearest, desc: "Optional output palette and quantization" },
};

export const defaults = {
  pointCount: optionTypes.pointCount.default,
  edgeWeight: optionTypes.edgeWeight.default,
  showEdges: optionTypes.showEdges.default,
  seed: optionTypes.seed.default,
  palette: { ...optionTypes.palette.default, options: { levels: 256 } },
};

const mulberry32 = (seed: number) => {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

type Point = { x: number; y: number };
type Triangle = {
  a: number;
  b: number;
  c: number;
  /** The circle through the corners. `reach` is its radius squared. */
  centerX: number;
  centerY: number;
  reach: number;
};

const createTriangle = (points: Point[], a: number, b: number, c: number): Triangle => {
  const { x: ax, y: ay } = points[a];
  const { x: bx, y: by } = points[b];
  const { x: cx, y: cy } = points[c];
  const D = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by));
  // Corners on a line have no circle, and no point lies inside of it.
  if (Math.abs(D) < 1e-10) return { a, b, c, centerX: 0, centerY: 0, reach: -1 };
  const centerX =
    ((ax * ax + ay * ay) * (by - cy) +
      (bx * bx + by * by) * (cy - ay) +
      (cx * cx + cy * cy) * (ay - by)) /
    D;
  const centerY =
    ((ax * ax + ay * ay) * (cx - bx) +
      (bx * bx + by * by) * (ax - cx) +
      (cx * cx + cy * cy) * (bx - ax)) /
    D;
  const reach = (ax - centerX) * (ax - centerX) + (ay - centerY) * (ay - centerY);
  return { a, b, c, centerX, centerY, reach };
};

const hasCorner = ({ a, b, c }: Triangle, point: number) =>
  a === point || b === point || c === point;

// Simple Bowyer-Watson Delaunay triangulation
const triangulate = (points: Point[], W: number, H: number) => {
  // Super-triangle encompassing all points
  const margin = Math.max(W, H) * 2;
  const allPts = [
    { x: -margin, y: -margin },
    { x: W + margin * 2, y: -margin },
    { x: W / 2, y: H + margin * 2 },
    ...points,
  ];
  let triangles = [createTriangle(allPts, 0, 1, 2)];

  for (let i = 3; i < allPts.length; i++) {
    const { x, y } = allPts[i];
    const bad: Triangle[] = [];
    const kept: Triangle[] = [];
    for (const triangle of triangles) {
      const dx = x - triangle.centerX;
      const dy = y - triangle.centerY;
      (dx * dx + dy * dy < triangle.reach ? bad : kept).push(triangle);
    }

    // The edges of the hole that the bad triangles leave get a triangle to the new point.
    for (const triangle of bad) {
      const { a, b, c } = triangle;
      for (const [from, to] of [
        [a, b],
        [b, c],
        [c, a],
      ]) {
        const isShared = bad.some(
          (other) => other !== triangle && hasCorner(other, from) && hasCorner(other, to),
        );
        if (!isShared) kept.push(createTriangle(allPts, from, to, i));
      }
    }
    triangles = kept;
  }

  // Remove triangles that share vertices with super-triangle
  return { triangles: triangles.filter((t) => t.a > 2 && t.b > 2 && t.c > 2), points: allPts };
};

// Rows are inclusive, so both triangles touching a shared edge use its
// pixels in their mean. The last triangle owns the final pixel. Consume
// the row bounds immediately as they are reused for the next triangle.
type TriangleRows = {
  minY: number;
  maxY: number;
  starts: Int32Array;
  ends: Int32Array;
  ax: number;
  ay: number;
  bx: number;
  by: number;
  cx: number;
  cy: number;
  area: number;
};
export function eachTriangle(
  buf: Uint8ClampedArray,
  W: number,
  H: number,
  options: Partial<typeof defaults>,
  visit: (rows: TriangleRows) => void,
  report = false,
) {
  const normalized = { ...defaults, ...options };
  const pointCount = Number(normalized.pointCount) || defaults.pointCount;
  const edgeWeight = Math.max(0, Math.min(1, Number(normalized.edgeWeight) || 0));
  const seed = Number(normalized.seed) || 0;
  const rng = mulberry32(seed);

  // Performance guard: cap points for large images, and clamp against the
  // module-level ceiling in case audio modulation pushed the raw pointCount
  // above the option range (modulation bypasses the slider bounds).
  const totalPixels = W * H;
  const cap = Math.min(POINT_COUNT_CAP, totalPixels > 500000 ? 500 : POINT_COUNT_CAP);
  const effectivePoints = Math.max(4, Math.min(pointCount | 0, cap));
  // The slider still reads 800 while we quietly render 500, so say so rather
  // than leaving the user to wonder why the control stopped doing anything.
  if (report && effectivePoints < (pointCount | 0)) {
    logFilterBackend(
      "Delaunay",
      "JS",
      `points=${effectivePoints}<-${pointCount | 0} (capped for ${W}x${H} image)`,
    );
  }

  // Generate points weighted toward edges
  const luminanceAt = (x: number, y: number) => {
    const i = getBufferIndex(x, y, W);
    return 0.2126 * buf[i] + 0.7152 * buf[i + 1] + 0.0722 * buf[i + 2];
  };
  /** The strength of the Sobel gradient. Few places are looked at, so there is no map of it. */
  const edgeAt = (x: number, y: number) => {
    if (x < 1 || y < 1 || x >= W - 1 || y >= H - 1) return 0;
    const topLeft = luminanceAt(x - 1, y - 1);
    const topRight = luminanceAt(x + 1, y - 1);
    const bottomLeft = luminanceAt(x - 1, y + 1);
    const bottomRight = luminanceAt(x + 1, y + 1);
    const across = 2 * (luminanceAt(x + 1, y) - luminanceAt(x - 1, y));
    const down = 2 * (luminanceAt(x, y + 1) - luminanceAt(x, y - 1));
    const gx = topRight - topLeft + across + bottomRight - bottomLeft;
    const gy = bottomLeft - topLeft + down + bottomRight - topRight;
    return Math.fround(Math.sqrt(gx * gx + gy * gy));
  };

  // A Delaunay triangulation covers the convex hull of its sites. Reserve the
  // four raster corners so that hull is the complete image rather than a
  // random inset polygon, then deduplicate stochastic sites.
  const points: { x: number; y: number }[] = [
    { x: 0, y: 0 },
    { x: W - 1, y: 0 },
    { x: W - 1, y: H - 1 },
    { x: 0, y: H - 1 },
  ];
  const occupied = new Set(points.map((point) => `${point.x},${point.y}`));
  const randomPointCount = Math.max(0, effectivePoints - points.length);
  let attempts = 0;
  while (points.length < effectivePoints && attempts < Math.max(32, randomPointCount * 8)) {
    attempts++;
    let candidate: { x: number; y: number };
    if (rng() < edgeWeight) {
      // Edge-biased: try several random positions, pick the one with highest edge magnitude
      let bestX = 0,
        bestY = 0,
        bestMag = -1;
      for (let attempt = 0; attempt < 5; attempt++) {
        const x = Math.floor(rng() * W);
        const y = Math.floor(rng() * H);
        const edge = edgeAt(x, y);
        if (edge > bestMag) {
          bestMag = edge;
          bestX = x;
          bestY = y;
        }
      }
      candidate = { x: bestX, y: bestY };
    } else {
      candidate = { x: Math.floor(rng() * W), y: Math.floor(rng() * H) };
    }
    const key = `${candidate.x},${candidate.y}`;
    if (occupied.has(key)) continue;
    occupied.add(key);
    points.push(candidate);
  }

  const { triangles, points: allPts } = triangulate(points, W, H);

  // Where each row of the triangle at hand starts and ends.
  const starts = new Int32Array(H);
  const ends = new Int32Array(H);

  for (const { a, b, c } of triangles) {
    const { x: ax, y: ay } = allPts[a];
    const { x: bx, y: by } = allPts[b];
    const { x: cx, y: cy } = allPts[c];
    const minX = Math.min(ax, bx, cx);
    const maxX = Math.max(ax, bx, cx);
    const minY = Math.min(ay, by, cy);
    const maxY = Math.max(ay, by, cy);

    // Barycentric coordinates times the area, by which a point is inside when none is negative.
    // Points lie on pixels, so these are whole numbers and pixels on an edge are found exactly.
    const area = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
    if (area === 0) continue;
    const sign = Math.sign(area);
    const slopes = [(by - cy) * sign, (cy - ay) * sign, (ay - by) * sign];

    for (let y = minY; y <= maxY; y++) {
      const u = ((cx - bx) * (y - cy) - (by - cy) * cx) * sign;
      const v = ((ax - cx) * (y - cy) - (cy - ay) * cx) * sign;
      const constants = [u, v, area * sign - u - v];
      let from = minX;
      let to = maxX;
      for (let side = 0; side < 3; side++) {
        const slope = slopes[side];
        const constant = constants[side];
        if (slope > 0) from = Math.max(from, Math.ceil(-constant / slope));
        else if (slope < 0) to = Math.min(to, Math.floor(constant / -slope));
        else if (constant < 0) to = -1;
      }
      starts[y] = from;
      ends[y] = to;
    }
    visit({ minY, maxY, starts, ends, ax, ay, bx, by, cx, cy, area });
  }
}

const delaunay = (input: any, options = defaults) => {
  const normalized = { ...defaults, ...options };
  const showEdges = Boolean(normalized.showEdges);
  const palette = normalized.palette ?? defaults.palette;
  const output = cloneCanvas(input, false);
  const inputCtx = input.getContext("2d");
  const outputCtx = output.getContext("2d");
  if (!inputCtx || !outputCtx) return input;

  const W = input.width,
    H = input.height;
  const buf = inputCtx.getImageData(0, 0, W, H).data;
  if (W <= 1 || H <= 1) {
    outputCtx.putImageData(new ImageData(new Uint8ClampedArray(buf), W, H), 0, 0);
    return output;
  }

  // Corner hull sites should cover every pixel. Starting from the source keeps a pixel that no
  // triangle reaches from turning into a transparent crack.
  const outBuf = new Uint8ClampedArray(buf);
  const outPixels = new Uint32Array(outBuf.buffer);
  const paint = new Uint8ClampedArray(4);
  const paintPixel = new Uint32Array(paint.buffer);
  const asPixel = (r: number, g: number, b: number) => {
    paint.set([r, g, b, 0]);
    return paintPixel[0];
  };
  const alphaBits = 0xff000000;
  const outline = asPixel(30, 30, 30);
  eachTriangle(
    buf,
    W,
    H,
    normalized,
    ({ minY, maxY, starts, ends, ax, ay, bx, by, cx, cy, area }) => {
      // Alpha-weighted visible mean: hidden RGB must not steer a pane color.
      let sr = 0,
        sg = 0,
        sb = 0,
        weight = 0;
      for (let y = minY; y <= maxY; y++) {
        const from = starts[y],
          to = ends[y];
        for (let i = getBufferIndex(from, y, W); i <= getBufferIndex(to, y, W); i += 4) {
          const alphaWeight = buf[i + 3] / 255;
          sr += buf[i] * alphaWeight;
          sg += buf[i + 1] * alphaWeight;
          sb += buf[i + 2] * alphaWeight;
          weight += alphaWeight;
        }
      }

      const avgR = weight > 0 ? Math.round(sr / weight) : 0;
      const avgG = weight > 0 ? Math.round(sg / weight) : 0;
      const avgB = weight > 0 ? Math.round(sb / weight) : 0;
      const mapped = paletteGetColor(palette, rgba(avgR, avgG, avgB, 255), palette.options, false);
      const fill = asPixel(mapped[0], mapped[1], mapped[2]);

      // Fill triangle
      for (let y = minY; y <= maxY; y++) {
        for (let x = starts[y]; x <= ends[y]; x++) {
          const pixel = y * W + x;
          let color = fill;
          if (showEdges) {
            // Edge detection: near triangle boundary
            const u = ((by - cy) / area) * (x - cx) + ((cx - bx) / area) * (y - cy);
            const v = ((cy - ay) / area) * (x - cx) + ((ax - cx) / area) * (y - cy);
            if (u < 0.02 || v < 0.02 || 1 - u - v < 0.02) color = outline;
          }
          outPixels[pixel] = (outPixels[pixel] & alphaBits) | color;
        }
      }
    },
    true,
  );

  outputCtx.putImageData(new ImageData(outBuf, W, H), 0, 0);
  return output;
};

export default defineFilter({
  name: "Delaunay",
  func: delaunay,
  optionTypes,
  options: defaults,
  defaults,
  noWASM:
    "Bowyer-Watson adds the points one at a time, each to the triangles that the last ones left. With its circles kept, it takes a millisecond or two.",
  noGL: "The triangles depend on each other, so the CPU finds them. It fills them row by row in less time than a readback takes, so there is little left for the GPU.",
});
