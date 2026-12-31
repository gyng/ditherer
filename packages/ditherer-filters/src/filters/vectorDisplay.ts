import { ENUM, RANGE } from "../constants/controlTypes";
import { type Polyline, straighten, traceContours } from "../utils/contours";
import {
  cloneCanvas,
  logFilterBackend,
  releasePooledCanvas,
  takePooledCanvas,
} from "../utils/index";
import { defineFilter, type FilterCanvas } from "./types";

type Context = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

const BEAM = { WHITE: "WHITE", GREEN: "GREEN", AMBER: "AMBER", IMAGE: "IMAGE" };
const BEAM_COLORS: Record<string, number[]> = {
  [BEAM.WHITE]: [205, 225, 255],
  [BEAM.GREEN]: [80, 255, 140],
  [BEAM.AMBER]: [255, 176, 60],
};

export const optionTypes = {
  beam: {
    type: ENUM,
    options: [
      { name: "White", value: BEAM.WHITE, desc: "Blue-white, like Asteroids and the Vectrex." },
      { name: "Green", value: BEAM.GREEN, desc: "Like an oscilloscope or radar screen." },
      { name: "Amber", value: BEAM.AMBER, desc: "Like an old computer terminal." },
      { name: "Image colors", value: BEAM.IMAGE, desc: "A color display, like Tempest." },
    ],
    default: BEAM.WHITE,
    desc: "Color of the lines",
  },
  levels: {
    type: RANGE,
    range: [1, 10],
    step: 1,
    default: 4,
    desc: "How many shades of the image get an outline",
  },
  detail: {
    type: RANGE,
    range: [60, 400],
    step: 10,
    default: 200,
    desc: "How finely the image is traced",
  },
  straightness: {
    type: RANGE,
    range: [0, 5],
    step: 0.1,
    default: 0.8,
    desc: "Higher draws fewer, longer strokes, for a more angular look",
  },
  shortest: {
    type: RANGE,
    range: [0, 60],
    step: 1,
    default: 14,
    desc: "Leaves out outlines shorter than this, such as specks and noise",
  },
  contrast: {
    type: RANGE,
    range: [0, 1],
    step: 0.05,
    default: 0.7,
    desc: "Higher dims the outlines of soft edges, and keeps hard ones bright",
  },
  width: {
    type: RANGE,
    range: [0.5, 4],
    step: 0.1,
    default: 1.2,
    desc: "Thickness of the beam",
  },
  glow: {
    type: RANGE,
    range: [0, 2],
    step: 0.05,
    default: 0.8,
    desc: "Light that spreads around the lines",
  },
  corners: {
    type: RANGE,
    label: "Corner dots",
    range: [0, 1],
    step: 0.05,
    default: 0.5,
    desc: "Bright dots where the beam slows down to turn",
  },
  wobble: {
    type: RANGE,
    range: [0, 1],
    step: 0.05,
    default: 0.1,
    desc: "How much the corners tremble from frame to frame",
  },
  trail: {
    type: RANGE,
    range: [0, 0.95],
    step: 0.05,
    default: 0.6,
    desc: "How long moving lines linger on the screen",
  },
};

export const defaults = {
  beam: optionTypes.beam.default,
  levels: optionTypes.levels.default,
  detail: optionTypes.detail.default,
  straightness: optionTypes.straightness.default,
  shortest: optionTypes.shortest.default,
  contrast: optionTypes.contrast.default,
  width: optionTypes.width.default,
  glow: optionTypes.glow.default,
  corners: optionTypes.corners.default,
  wobble: optionTypes.wobble.default,
  trail: optionTypes.trail.default,
};

// Worker-local only. The compute trial must see the very same strokes
// and downsampled glow as the reference draw. Rasterizing them twice is
// expensive and the two canvas backing stores can antialias differently.
export const vectorCapture = Symbol("vectorCapture");
export type VectorRaster = {
  beam: ArrayBuffer;
  glow: { pixels: ArrayBuffer; width: number; height: number; amount: number }[];
};

type VectorDisplayOptions = Partial<typeof defaults> & {
  [vectorCapture]?: { read: (layers: VectorRaster) => void; only?: boolean };
  _frameIndex?: number;
  _isAnimating?: boolean;
  _prevOutput?: Uint8ClampedArray | null;
};

const mulberry32 = (seed: number) => {
  let state = seed | 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
};

/** Averages each value with its neighbours, so noise does not turn into lines. */
const soften = (values: Float32Array, width: number, height: number) => {
  const pass = (
    from: Float32Array,
    step: number,
    size: number,
    position: (i: number) => number,
  ) => {
    const to = new Float32Array(from.length);
    for (let i = 0; i < from.length; i += 1) {
      const at = position(i);
      const before = at > 0 ? from[i - step] : from[i];
      const after = at < size - 1 ? from[i + step] : from[i];
      to[i] = (before + from[i] * 2 + after) / 4;
    }
    return to;
  };
  let result = values;
  for (let round = 0; round < 2; round += 1) {
    result = pass(result, 1, width, (i) => i % width);
    result = pass(result, width, height, (i) => Math.floor(i / width));
  }
  return result;
};

const lengthOf = (line: Polyline) => {
  let length = 0;
  for (let i = 2; i < line.length; i += 2)
    length += Math.hypot(line[i] - line[i - 2], line[i + 1] - line[i - 1]);
  return length;
};

// Both reduced images are made from the original beam. Keep each
// additive draw separate so the renderer rounds to bytes between them.
export function applyVectorGlow(
  context: Context,
  layers: { canvas: FilterCanvas; amount: number }[],
) {
  context.imageSmoothingQuality = "high";
  context.globalCompositeOperation = "lighter";
  for (const { canvas, amount } of layers) {
    for (let left = amount; left > 0; left -= 1) {
      context.globalAlpha = Math.min(1, left);
      context.drawImage(canvas, 0, 0, context.canvas.width, context.canvas.height);
    }
  }
  context.globalAlpha = 1;
  context.globalCompositeOperation = "source-over";
}

export const vectorDisplay = (input: FilterCanvas, options: VectorDisplayOptions = defaults) => {
  const o = { ...defaults, ...options };
  const { width, height } = input;
  const output = cloneCanvas(input, false);
  const context = output.getContext("2d", { willReadFrequently: true }) as Context | null;
  if (!context) return input;

  const scale = Math.min(1, o.detail / Math.max(width, height));
  const gridWidth = Math.max(2, Math.round(width * scale));
  const gridHeight = Math.max(2, Math.round(height * scale));
  const small = takePooledCanvas(gridWidth, gridHeight);
  const smallContext = small.getContext("2d", { willReadFrequently: true }) as Context;
  smallContext.fillStyle = "#000";
  smallContext.fillRect(0, 0, gridWidth, gridHeight);
  smallContext.imageSmoothingQuality = "medium";
  smallContext.drawImage(input, 0, 0, gridWidth, gridHeight);
  const pixels = smallContext.getImageData(0, 0, gridWidth, gridHeight).data;
  releasePooledCanvas(small);

  const raw = new Float32Array(gridWidth * gridHeight);
  for (let i = 0; i < raw.length; i += 1)
    raw[i] =
      (pixels[i * 4] * 0.2126 + pixels[i * 4 + 1] * 0.7152 + pixels[i * 4 + 2] * 0.0722) / 255;
  const values = soften(raw, gridWidth, gridHeight);
  // Shades are spread over what the image uses, without its extremes.
  const sorted = Float32Array.from(values).sort();
  let low = sorted[Math.floor(sorted.length * 0.02)];
  let high = sorted[Math.floor((sorted.length - 1) * 0.98)];
  if (high - low < 0.01) {
    // All but a small subject has one shade, and the extremes are that subject.
    low = sorted[0];
    high = sorted[sorted.length - 1];
  }

  const line = Math.max(0.5, (o.width * Math.max(width, height)) / 900);
  const random = mulberry32((o._frameIndex ?? 0) * 7919 + 17);
  // A shade belongs to the middle of its cell. What leaves the grid goes on to the border.
  const place = (at: number, cells: number, size: number) =>
    at <= 0 ? 0 : at >= cells - 1 ? size : ((at + 0.5) * size) / cells;
  const beam = BEAM_COLORS[o.beam];
  let strokes = 0;

  context.fillStyle = "#000";
  context.fillRect(0, 0, width, height);
  context.globalCompositeOperation = "lighter";
  context.lineWidth = line;
  context.lineCap = "round";
  context.lineJoin = "round";
  const levels = high - low < 0.01 ? 0 : Math.round(o.levels);
  for (let index = 0; index < levels; index += 1) {
    const level = low + ((high - low) * (index + 0.5)) / levels;
    for (const traced of traceContours(values, gridWidth, gridHeight, level)) {
      if (lengthOf(traced) < o.shortest) continue;

      // How hard the edge is, and the colour on its bright side.
      let steepness = 0;
      const color = [0, 0, 0];
      let samples = 0;
      for (let i = 0; i < traced.length; i += 6) {
        const x = Math.min(gridWidth - 2, Math.max(1, Math.round(traced[i])));
        const y = Math.min(gridHeight - 2, Math.max(1, Math.round(traced[i + 1])));
        const at = Math.max(0, y) * gridWidth + Math.max(0, x);
        const dx = (values[at + 1] ?? 0) - (values[at - 1] ?? 0);
        const dy = (values[at + gridWidth] ?? 0) - (values[at - gridWidth] ?? 0);
        steepness += Math.hypot(dx, dy);
        const bright =
          Math.min(gridHeight - 1, Math.max(0, y + Math.sign(dy) * 2)) * gridWidth +
          Math.min(gridWidth - 1, Math.max(0, x + Math.sign(dx) * 2));
        for (let c = 0; c < 3; c += 1) color[c] += pixels[bright * 4 + c];
        samples += 1;
      }
      const hardness = Math.min(1, steepness / samples / 0.16);
      const strength = 1 - o.contrast * (1 - hardness);
      if (strength < 0.04) continue;
      const brightest = Math.max(1, ...color);
      const [r, g, b] = beam ?? color.map((value) => 35 + (220 * value) / brightest);
      const ink = `rgb(${r * strength}, ${g * strength}, ${b * strength})`;

      const points = straighten(traced, o.straightness);
      const tremble = o.wobble * line * 1.5;
      for (let i = 0; i < points.length; i += 2) {
        points[i] = place(points[i], gridWidth, width) + (random() - 0.5) * tremble;
        points[i + 1] = place(points[i + 1], gridHeight, height) + (random() - 0.5) * tremble;
      }
      context.strokeStyle = ink;
      context.beginPath();
      context.moveTo(points[0], points[1]);
      for (let i = 2; i < points.length; i += 2) context.lineTo(points[i], points[i + 1]);
      context.stroke();
      if (o.corners > 0) {
        context.globalAlpha = o.corners;
        context.fillStyle = ink;
        context.beginPath();
        const radius = line * (0.6 + 0.5 * o.corners);
        for (let i = 0; i < points.length; i += 2) {
          context.moveTo(points[i] + radius, points[i + 1]);
          context.arc(points[i], points[i + 1], radius, 0, Math.PI * 2);
        }
        context.fill();
        context.globalAlpha = 1;
      }
      strokes += 1;
    }
  }

  if (o.glow > 0) {
    // Shrinking and enlarging blurs, once near the line and once far around it.
    // Finish both reductions before compositing, so the sharp beam
    // itself is the source and needs no full-size duplicate.
    const layers: { canvas: FilterCanvas; amount: number }[] = [];
    const capture = o[vectorCapture];
    try {
      context.imageSmoothingQuality = "high";
      for (const [shrink, share] of [
        [3, 0.75],
        [12, 0.6],
      ]) {
        const by = Math.max(1, line * shrink);
        const blurred = takePooledCanvas(
          Math.max(1, Math.round(width / by)),
          Math.max(1, Math.round(height / by)),
        );
        layers.push({ canvas: blurred, amount: o.glow * share * 2 });
        // Avoid a change of sampler after the browser notices readback.
        const target = blurred.getContext("2d", { willReadFrequently: true }) as Context;
        target.imageSmoothingQuality = "high";
        target.drawImage(output, 0, 0, blurred.width, blurred.height);
      }
      if (capture) {
        const pixels = (canvas: FilterCanvas) =>
          (canvas.getContext("2d") as Context).getImageData(0, 0, canvas.width, canvas.height).data
            .buffer as ArrayBuffer;
        capture.read({
          beam: pixels(output),
          glow: layers.map(({ canvas, amount }) => ({
            pixels: pixels(canvas),
            width: canvas.width,
            height: canvas.height,
            amount,
          })),
        });
        if (capture.only) return output;
      }
      applyVectorGlow(context, layers);
    } finally {
      for (const { canvas } of layers) releasePooledCanvas(canvas);
    }
  }

  // A still has no motion, so its last picture only holds settings since changed.
  const previous = o._isAnimating ? o._prevOutput : null;
  if (o.trail > 0 && previous?.length === width * height * 4) {
    const frame = context.getImageData(0, 0, width, height);
    const data = frame.data;
    for (let i = 0; i < data.length; i += 4) {
      for (let c = 0; c < 3; c += 1) {
        // Rounded down, so a trail goes out completely.
        const left = (previous[i + c] * o.trail) | 0;
        if (left > data[i + c]) data[i + c] = left;
      }
    }
    context.putImageData(frame, 0, 0);
  }
  context.globalCompositeOperation = "source-over";

  logFilterBackend("Vector Display", "JS", `strokes=${strokes}`);
  return output;
};

export default defineFilter({
  name: "Vector Display",
  func: vectorDisplay,
  optionTypes,
  options: defaults,
  defaults,
  description: "Redraws the image with glowing beam strokes, like a Vectrex or Asteroids screen",
  temporal: true,
  history: { prevOutput: true },
  noGL: "Joining outlines into strokes follows each line from point to point, which a fragment shader can't do",
  noWASM: "Most of the time goes to Canvas2D strokes",
});
