import { BOOL, COLOR, RANGE } from "../constants/controlTypes";
import { takeReadbackContext } from "../utils/readbackContext";
import { defineFilter, type FilterCanvas, type FilterOptionValues } from "./types";

export const optionTypes = {
  x: {
    type: RANGE,
    range: [0, 1],
    step: 0.01,
    default: 0.76,
    label: "Place across",
    desc: "Where its middle is across",
  },
  y: {
    type: RANGE,
    range: [0, 1],
    step: 0.01,
    default: 0.74,
    label: "Place down",
    desc: "Where its middle is down",
  },
  size: {
    type: RANGE,
    range: [0.05, 1.5],
    step: 0.01,
    default: 0.4,
    desc: "How large it is, as a part of the picture",
  },
  angle: { type: RANGE, range: [-180, 180], step: 1, default: 0, desc: "How far it is turned" },
  corners: {
    type: RANGE,
    range: [0, 1],
    step: 0.05,
    default: 0.1,
    desc: "How round its corners are. At 1 its short sides are half circles",
  },
  border: {
    type: RANGE,
    range: [0, 0.1],
    step: 0.005,
    default: 0.01,
    desc: "How wide its border is",
  },
  color: { type: COLOR, default: [255, 255, 255], label: "Border color", desc: "Its border" },
  behind: {
    type: BOOL,
    default: true,
    label: "Picture behind",
    desc: "Keeps the picture behind it. Turn it off on a branch, to see the chain there",
  },
};

export const defaults = {
  x: optionTypes.x.default,
  y: optionTypes.y.default,
  size: optionTypes.size.default,
  angle: optionTypes.angle.default,
  corners: optionTypes.corners.default,
  border: optionTypes.border.default,
  color: optionTypes.color.default,
  behind: optionTypes.behind.default,
};

type Options = FilterOptionValues & typeof defaults;

// The WebGPU pass uses the same clipped drawing for a reusable coverage mask.
export function drawInset(
  context: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  input: FilterCanvas,
  options: FilterOptionValues,
  borderColor: string,
) {
  const { width, height } = context.canvas;
  const number = (name: "x" | "y" | "size" | "angle" | "corners" | "border") => {
    const value = Number(options[name] ?? defaults[name]);
    return Number.isFinite(value) ? value : defaults[name];
  };
  const [across, down] = [width * number("size"), height * number("size")];
  const short = Math.min(across, down);
  context.save();
  context.translate(width * number("x"), height * number("y"));
  context.rotate((number("angle") * Math.PI) / 180);
  context.beginPath();
  context.roundRect(-across / 2, -down / 2, across, down, (short / 2) * number("corners"));
  context.save();
  context.clip();
  context.imageSmoothingQuality = "high";
  context.drawImage(input as CanvasImageSource, -across / 2, -down / 2, across, down);
  context.restore();
  const line = Math.min(width, height) * number("border");
  if (line > 0) {
    context.lineWidth = line;
    context.strokeStyle = borderColor;
    context.stroke();
  }
  context.restore();
}

const pictureInPicture = (input: FilterCanvas, options: Options = defaults) => {
  const { behind, color } = { ...defaults, ...options };
  const context = takeReadbackContext(input.width, input.height);
  if (!context) return input;
  if (behind) context.drawImage(input, 0, 0);
  drawInset(context, input, options, `rgb(${color.map(Number).join()})`);
  return context.canvas;
};

export default defineFilter<Options>({
  name: "Picture in Picture",
  func: pictureInPicture as never,
  options: defaults,
  optionTypes,
  defaults,
  description: "Lays a small copy over the picture. On a branch it is a window onto other filters",
  noGL: "it is one drawing of the picture, which the canvas already does on the GPU",
  noWASM: "it is one drawing of the picture, which the canvas already does on the GPU",
});
