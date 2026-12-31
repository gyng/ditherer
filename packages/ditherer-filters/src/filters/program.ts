import { allowCode, codeAllowed } from "../utils/codePolicy";
import { TEXT, PALETTE } from "../constants/controlTypes";
import * as palettes from "../palettes/index";
import { cloneCanvas, fillBufferPixel, getBufferIndex, srgbPaletteGetColor } from "../utils/index";
import { defineFilter } from "./types";

export const optionTypes = {
  program: {
    type: TEXT,
    label: "Program code",
    desc: "Custom JavaScript code run per pixel",
    default: `// Eval'd JS
// Errors in console
// Variables:
// r, g, b, a
// w, h, x, y
// const p ([r, g, b, a]),
// const i (index),
// buf (pixel array)
// palette

r = buf[i + 17];
g = b;
b = i % 255;
a = 255;`,
  },
  palette: {
    type: PALETTE,
    default: palettes.nearest,
    desc: "Optional output palette and quantization",
  },
};

export const defaults = {
  program: optionTypes.program.default,
  palette: optionTypes.palette.default,
};

allowCode({ kind: "Program", text: defaults.program });

type ProgramPalette = typeof defaults.palette;
type ProgramPixel = [number, number, number, number];
type ProgramPixelFn = (
  r: number,
  g: number,
  b: number,
  a: number,
  i: number,
  p: ProgramPixel,
  w: number,
  h: number,
  x: number,
  y: number,
  buf: Uint8ClampedArray,
  palette: ProgramPalette,
) => ProgramPixel;

const programFilter = (input: any, options = defaults) => {
  const { program, palette } = options;
  if (!codeAllowed({ kind: "Program", text: program })) return input;
  const output = cloneCanvas(input, false);

  const inputCtx = input.getContext("2d");
  const outputCtx = output.getContext("2d");

  if (!inputCtx || !outputCtx) {
    return input;
  }

  const buf = inputCtx.getImageData(0, 0, input.width, input.height).data;

  const w = input.width;
  const h = input.height;

  let pixelFn: ProgramPixelFn;
  try {
    // Compile the user program once. It reads/writes r,g,b,a and reads
    // i,p,w,h,x,y,buf,palette; we return the (possibly mutated) channels.
    pixelFn = new Function(
      "r",
      "g",
      "b",
      "a",
      "i",
      "p",
      "w",
      "h",
      "x",
      "y",
      "buf",
      "palette",
      `${program}\nreturn [r, g, b, a];`,
    ) as ProgramPixelFn;
  } catch (e) {
    console.error(e);
    return input;
  }

  outside: for (let x = 0; x < w; x += 1) {
    for (let y = 0; y < h; y += 1) {
      const i = getBufferIndex(x, y, w);
      const p: ProgramPixel = [buf[i], buf[i + 1], buf[i + 2], buf[i + 3]];

      let r = p[0];
      let g = p[1];
      let b = p[2];
      let a = p[3];

      try {
        [r, g, b, a] = pixelFn(r, g, b, a, i, p, w, h, x, y, buf, palette);
      } catch (e) {
        console.error(e);
        break outside;
      }

      const col = srgbPaletteGetColor(palette, [r, g, b, a], palette.options);
      fillBufferPixel(buf, i, col[0], col[1], col[2], col[3]);
    }
  }

  outputCtx.putImageData(new ImageData(buf, output.width, output.height), 0, 0);
  return output;
};

export default defineFilter({
  name: "Program",
  func: programFilter,
  optionTypes,
  options: defaults,
  defaults,
  noGL: "Runs arbitrary user-typed JavaScript per pixel via eval — can't lower to GLSL.",
  noWASM: "Arbitrary user-typed JavaScript per pixel — stays on the JS engine.",
});
