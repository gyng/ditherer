import { BOOL, ENUM, RANGE } from "../constants/controlTypes";
import { takeReadbackContext } from "../utils/readbackContext";
import { logFilterBackend, releasePooledCanvas } from "../utils/index";
import {
  bearing,
  drawTrace,
  scopeLayout,
  scopeTint,
  type PreparedScope,
  readScope,
  sampleImage,
  scopePoint,
  SCOPE_TARGETS,
} from "../utils/vectorscope";
import { defineFilter, type FilterCanvas } from "./types";

const LAYOUT = { FULL: "FULL", CORNER: "CORNER" };
const TRACE = { IMAGE: "IMAGE", CYAN: "CYAN" };

// Cockpit displays keep one colour per meaning: white for scales, cyan for
// selected values, magenta for the commanded heading, green for engaged.
const WHITE = "#f2f5f7";
const CYAN = "#35e0ff";
const MAGENTA = "#ff4df0";
const GREEN = "#3dff7a";
const AMBER = "#ffb52e";

export const optionTypes = {
  layout: {
    type: ENUM,
    options: [
      { name: "Full frame", value: LAYOUT.FULL, desc: "The display replaces the image." },
      { name: "Corner", value: LAYOUT.CORNER, desc: "A small display on top of the image." },
    ],
    default: LAYOUT.FULL,
    desc: "Where the display is drawn",
  },
  size: {
    type: RANGE,
    range: [0.3, 0.9],
    step: 0.05,
    default: 0.5,
    desc: "Display size, as a share of the image's shorter side",
    visibleWhen: (options: { layout?: string }) => options.layout === LAYOUT.CORNER,
  },
  trace: {
    type: ENUM,
    options: [
      { name: "Image colors", value: TRACE.IMAGE, desc: "Each point glows in its own color." },
      { name: "Cyan", value: TRACE.CYAN, desc: "One color, like a weather radar return." },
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
    default: 1.4,
    desc: "Brightness of the trace",
  },
  readouts: {
    type: BOOL,
    default: true,
    desc: "Shows hue, saturation, brightness and clipping as numbers",
  },
  reflection: {
    type: RANGE,
    range: [0, 1],
    step: 0.05,
    default: 0.35,
    desc: "How strongly the glass reflects light and the image itself",
  },
};

export const defaults = {
  layout: optionTypes.layout.default,
  size: optionTypes.size.default,
  trace: optionTypes.trace.default,
  zoom: optionTypes.zoom.default,
  intensity: optionTypes.intensity.default,
  readouts: optionTypes.readouts.default,
  reflection: optionTypes.reflection.default,
};

type ScopeOptions = Partial<typeof defaults> & { _webglAcceleration?: boolean };

type Layer = { key: string; canvas: FilterCanvas };
const layers = new Map<string, Layer>();

/**
 * Draws something that stays the same from frame to frame from a kept copy. Gradients over
 * the whole picture take longer to paint than the scope itself.
 */
const drawLayer = (
  context: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  name: string,
  look: string,
  paint: (layer: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D) => void,
) => {
  const { width, height } = context.canvas;
  const key = `${width}x${height}:${look}`;
  let layer = layers.get(name);
  if (layer?.key !== key) {
    if (layer) releasePooledCanvas(layer.canvas);
    layers.delete(name);
    const backing = takeReadbackContext(width, height);
    if (!backing) return;
    paint(backing);
    layer = { key, canvas: backing.canvas };
    layers.set(name, layer);
  }
  context.drawImage(layer.canvas, 0, 0);
};

export const paintBlackGlassVectorscope = (
  input: FilterCanvas,
  options: ScopeOptions = defaults,
  prepared?: PreparedScope,
) => {
  const { layout, size, trace, zoom, intensity, readouts, reflection } = {
    ...defaults,
    ...options,
  };
  const { corner, side, cx, cy, radius, left, top, w, h } = scopeLayout(
    input.width,
    input.height,
    layout,
    size,
    true,
  );
  const context = takeReadbackContext(input.width, input.height);
  if (!context) return input;
  if (corner) context.drawImage(input, 0, 0);
  const line = Math.max(1, side / 420);
  const pixels = prepared?.pixels ?? sampleImage(input);
  const reading = readScope(pixels);

  const glass = () => {
    context.beginPath();
    context.roundRect(left, top, w, h, corner ? side * 0.05 : 0);
  };
  context.save();
  glass();
  context.clip();
  const place = [left, top, w, h].join();
  drawLayer(context, "glass", place, (layer) => {
    const depth = layer.createRadialGradient(cx, cy, 0, cx, cy, Math.max(w, h) * 0.75);
    depth.addColorStop(0, "#0b0e12");
    depth.addColorStop(0.6, "#050608");
    depth.addColorStop(1, "#000000");
    layer.fillStyle = depth;
    layer.fillRect(left, top, w, h);
  });

  drawTrace(
    context,
    pixels,
    { cx, cy, radius },
    {
      zoom,
      intensity,
      tint: scopeTint(true, trace),
      useGL: options._webglAcceleration !== false,
    },
    prepared?.beam,
  );

  const font = (scale: number) =>
    `600 ${side * scale}px "Helvetica Neue", "Segoe UI", Arial, sans-serif`;
  /** A point on the rose: degrees clockwise from the top, and a share of the radius. */
  const at = (degrees: number, reach: number): [number, number] => {
    const angle = (degrees * Math.PI) / 180;
    return [cx + Math.sin(angle) * radius * reach, cy - Math.cos(angle) * radius * reach];
  };
  const legible = side >= 200;
  context.textBaseline = "middle";
  context.textAlign = "center";
  context.lineCap = "round";
  context.lineWidth = line;

  // Range rings.
  context.strokeStyle = "rgba(242, 245, 247, 0.28)";
  context.setLineDash([line * 3, line * 4]);
  for (const ring of [1 / 3, 2 / 3]) {
    context.beginPath();
    context.arc(cx, cy, radius * ring, 0, Math.PI * 2);
    context.stroke();
  }
  context.setLineDash([]);

  // Compass rose.
  context.strokeStyle = WHITE;
  context.fillStyle = WHITE;
  context.beginPath();
  context.arc(cx, cy, radius, 0, Math.PI * 2);
  for (let degree = 0; degree < 360; degree += 5) {
    context.moveTo(...at(degree, 1));
    context.lineTo(...at(degree, degree % 10 === 0 ? 1.06 : 1.03));
  }
  context.stroke();
  if (legible) {
    context.font = font(0.028);
    for (let degree = 0; degree < 360; degree += 30) {
      const [x, y] = at(degree, 1.13);
      context.fillText(String(degree / 10), x, y);
    }
  }

  // Colour targets, drawn as waypoints.
  for (const { label, rgb } of SCOPE_TARGETS) {
    const target = scopePoint(rgb[0] * 0.75, rgb[1] * 0.75, rgb[2] * 0.75);
    const reach = Math.hypot(target.x, target.y) * zoom;
    if (reach > 0.95) continue;
    const course = bearing(target.x, target.y);
    const [x, y] = at(course, reach);
    const arm = side * 0.013;
    context.strokeStyle = CYAN;
    context.beginPath();
    context.moveTo(x, y - arm);
    context.lineTo(x + arm, y);
    context.lineTo(x, y + arm);
    context.lineTo(x - arm, y);
    context.closePath();
    context.stroke();
    if (!legible) continue;
    context.font = font(0.022);
    context.fillStyle = CYAN;
    context.textAlign = "left";
    context.fillText(label.toUpperCase(), x + arm * 1.5, y - arm * 1.2);
    context.textAlign = "center";
  }

  // The average colour is the heading: a magenta course line and bug.
  if (reading.hue !== null) {
    context.strokeStyle = MAGENTA;
    context.fillStyle = MAGENTA;
    context.lineWidth = line * 1.6;
    context.beginPath();
    context.moveTo(cx, cy);
    context.lineTo(...at(reading.hue, 0.97));
    context.stroke();
    context.beginPath();
    context.moveTo(...at(reading.hue, 1));
    context.lineTo(...at(reading.hue - 3.5, 1.08));
    context.lineTo(...at(reading.hue + 3.5, 1.08));
    context.closePath();
    context.fill();
    context.lineWidth = line;
  }

  // Aircraft symbol at the neutral point.
  context.strokeStyle = WHITE;
  context.lineWidth = line * 1.8;
  const wing = side * 0.022;
  context.beginPath();
  context.moveTo(cx - wing, cy);
  context.lineTo(cx + wing, cy);
  context.moveTo(cx, cy - wing * 0.7);
  context.lineTo(cx, cy + wing);
  context.moveTo(cx - wing * 0.45, cy + wing);
  context.lineTo(cx + wing * 0.45, cy + wing);
  context.stroke();
  context.lineWidth = line;

  if (readouts && legible) {
    const heading =
      reading.hue === null ? "---" : String(Math.round(reading.hue) % 360).padStart(3, "0");
    const boxWidth = side * 0.13;
    const boxHeight = side * 0.05;
    const boxTop = cy - radius * 1.2 - boxHeight;
    context.strokeStyle = WHITE;
    context.fillStyle = "#000";
    context.beginPath();
    context.rect(cx - boxWidth / 2, boxTop, boxWidth, boxHeight);
    context.fill();
    context.stroke();
    context.fillStyle = WHITE;
    context.font = font(0.036);
    context.fillText(heading, cx, boxTop + boxHeight * 0.54);
    context.font = font(0.022);
    context.fillStyle = GREEN;
    context.textAlign = "right";
    context.fillText("HUE", cx - boxWidth * 0.62, boxTop + boxHeight * 0.54);

    const inset = side * 0.045;
    const row = (label: string, value: string, x: number, y: number, tone: string) => {
      context.textAlign = x < cx ? "left" : "right";
      context.font = font(0.02);
      context.fillStyle = "rgba(242, 245, 247, 0.72)";
      context.fillText(label, x, y);
      context.font = font(0.034);
      context.fillStyle = tone;
      context.fillText(value, x, y + side * 0.034);
    };
    const percent = (value: number) => `${Math.round(value * 100)}%`;
    const bottom = top + h - inset - side * 0.045;
    row("SAT", percent(reading.saturation), left + inset, top + inset, GREEN);
    row("LUM", percent(reading.luminance), left + w - inset, top + inset, GREEN);
    row("RNG", `${zoom.toFixed(1)}×`, left + inset, bottom, CYAN);
    row(
      "CLIP",
      percent(reading.clipped),
      left + w - inset,
      bottom,
      reading.clipped > 0.05 ? AMBER : GREEN,
    );
  }

  if (reflection > 0) {
    // The scene in front of the glass, faint and mirrored.
    context.save();
    context.globalCompositeOperation = "screen";
    context.globalAlpha = reflection * 0.12;
    context.translate(left + w, top);
    context.scale(-1, 1);
    context.drawImage(input, 0, 0, w, h);
    context.restore();
    // One soft sheet of light across the top corner.
    drawLayer(context, "sheen", `${place}:${reflection}`, (layer) => {
      const sheen = layer.createLinearGradient(left, top, left + w * 0.62, top + h);
      sheen.addColorStop(0, `rgba(210, 226, 255, ${0.2 * reflection})`);
      sheen.addColorStop(0.42, `rgba(210, 226, 255, ${0.05 * reflection})`);
      sheen.addColorStop(0.425, "rgba(210, 226, 255, 0)");
      layer.fillStyle = sheen;
      layer.fillRect(left, top, w, h);
    });
  }
  context.restore();
  if (corner) {
    glass();
    context.strokeStyle = "rgba(255, 255, 255, 0.22)";
    context.stroke();
  }

  logFilterBackend("Black Glass Vectorscope", "JS", `zoom=${zoom}`);
  return context.canvas;
};

export default defineFilter({
  name: "Black Glass Vectorscope",
  func: (input: FilterCanvas, options: ScopeOptions = defaults) =>
    paintBlackGlassVectorscope(input, options),
  optionTypes,
  options: defaults,
  defaults,
  description: "Plots the image's colors on a black-glass cockpit display with live readouts",
});
