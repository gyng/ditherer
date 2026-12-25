import { BOOL, ENUM, RANGE } from "../constants/controlTypes";
import { cloneCanvas, logFilterBackend } from "../utils/index";
import { drawTrace, sampleImage, scopePoint, SCOPE_TARGETS } from "../utils/vectorscope";
import { defineFilter, type FilterCanvas } from "./types";

const LAYOUT = { FULL: "FULL", CORNER: "CORNER" };
const TRACE = { IMAGE: "IMAGE", GREEN: "GREEN" };
const GREEN = [70, 255, 130];

export const optionTypes = {
  layout: {
    type: ENUM,
    options: [
      { name: "Full frame", value: LAYOUT.FULL, desc: "The scope replaces the image." },
      { name: "Corner", value: LAYOUT.CORNER, desc: "A small scope on top of the image." },
    ],
    default: LAYOUT.FULL,
    desc: "Where the scope is drawn",
  },
  size: {
    type: RANGE,
    range: [0.2, 0.8],
    step: 0.05,
    default: 0.4,
    desc: "Scope size, as a share of the image's shorter side",
    visibleWhen: (options: { layout?: string }) => options.layout === LAYOUT.CORNER,
  },
  trace: {
    type: ENUM,
    options: [
      { name: "Image colors", value: TRACE.IMAGE, desc: "Each point glows in its own color." },
      { name: "Green", value: TRACE.GREEN, desc: "A single green beam, as on a CRT scope." },
    ],
    default: TRACE.IMAGE,
    desc: "Color of the trace",
  },
  zoom: {
    type: RANGE,
    range: [1, 5],
    step: 0.1,
    default: 1,
    desc: "Magnifies the center, to read images with little color",
  },
  intensity: {
    type: RANGE,
    range: [0.1, 5],
    step: 0.1,
    default: 1,
    desc: "Brightness of the trace",
  },
  skinLine: {
    type: BOOL,
    default: true,
    desc: "Shows the line that skin tones of every shade fall close to",
  },
};

export const defaults = {
  layout: optionTypes.layout.default,
  size: optionTypes.size.default,
  trace: optionTypes.trace.default,
  zoom: optionTypes.zoom.default,
  intensity: optionTypes.intensity.default,
  skinLine: optionTypes.skinLine.default,
};

type ScopeOptions = Partial<typeof defaults> & { _webglAcceleration?: boolean };

const vectorscope = (input: FilterCanvas, options: ScopeOptions = defaults) => {
  const { layout, size, trace, zoom, intensity, skinLine } = { ...defaults, ...options };
  const corner = layout === LAYOUT.CORNER;
  const output = cloneCanvas(input, corner);
  const context = output.getContext("2d");
  if (!context) return input;
  const { width, height } = input;
  const short = Math.min(width, height);
  const side = corner ? short * size : short;
  const margin = corner ? short * 0.03 : 0;
  const left = corner ? width - side - margin : 0;
  const top = corner ? height - side - margin : 0;
  const panelWidth = corner ? side : width;
  const panelHeight = corner ? side : height;
  const cx = left + panelWidth / 2;
  const cy = top + panelHeight / 2;
  const radius = side * 0.44;
  const line = Math.max(1, side / 480);

  context.fillStyle = corner ? "rgba(6, 8, 7, 0.88)" : "#060807";
  context.fillRect(left, top, panelWidth, panelHeight);
  drawTrace(
    context,
    sampleImage(input),
    { cx, cy, radius },
    {
      zoom,
      intensity,
      tint: trace === TRACE.GREEN ? GREEN : null,
      useGL: options._webglAcceleration !== false,
    },
  );

  const ink = (alpha: number) => `rgba(196, 214, 200, ${alpha})`;
  context.lineWidth = line;
  context.strokeStyle = ink(0.55);
  context.beginPath();
  context.arc(cx, cy, radius, 0, Math.PI * 2);
  for (let degree = 0; degree < 360; degree += 10) {
    const angle = (degree * Math.PI) / 180;
    const inner = radius * (degree % 30 === 0 ? 0.95 : 0.975);
    context.moveTo(cx + Math.cos(angle) * inner, cy + Math.sin(angle) * inner);
    context.lineTo(cx + Math.cos(angle) * radius, cy + Math.sin(angle) * radius);
  }
  context.stroke();
  context.strokeStyle = ink(0.25);
  context.beginPath();
  context.moveTo(cx - radius, cy);
  context.lineTo(cx + radius, cy);
  context.moveTo(cx, cy - radius);
  context.lineTo(cx, cy + radius);
  context.stroke();

  if (skinLine) {
    const angle = Math.atan2(-Math.sin((123 * Math.PI) / 180), Math.cos((123 * Math.PI) / 180));
    context.strokeStyle = "rgba(255, 190, 140, 0.7)";
    context.beginPath();
    context.moveTo(cx, cy);
    context.lineTo(cx + Math.cos(angle) * radius, cy + Math.sin(angle) * radius);
    context.stroke();
  }

  const fontSize = side * 0.028;
  context.font = `500 ${fontSize}px ui-monospace, Menlo, Consolas, monospace`;
  context.textBaseline = "middle";
  context.textAlign = "center";
  for (const { label, rgb } of SCOPE_TARGETS) {
    // Colour bars are at 75%, so a chart fills these boxes.
    const point = scopePoint(rgb[0] * 0.75, rgb[1] * 0.75, rgb[2] * 0.75);
    const x = point.x * zoom;
    const y = point.y * zoom;
    if (Math.hypot(x, y) > 0.92) continue;
    const box = side * 0.018;
    context.strokeStyle = ink(0.8);
    context.strokeRect(cx + x * radius - box, cy + y * radius - box, box * 2, box * 2);
    if (fontSize < 6) continue;
    const away = 1 + (box * 2.2 + fontSize * 0.6) / (Math.hypot(x, y) * radius);
    context.fillStyle = ink(0.9);
    context.fillText(label, cx + x * away * radius, cy + y * away * radius);
  }

  logFilterBackend("Vectorscope", "JS", `zoom=${zoom}`);
  return output;
};

export default defineFilter({
  name: "Vectorscope",
  func: vectorscope,
  optionTypes,
  options: defaults,
  defaults,
  description: "Plots the image's hues and color strength on a broadcast vectorscope",
});
