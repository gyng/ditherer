import { DECODE_FS, BLUR_H_FS, DISPLAY_FS } from "../filters/vintageTVGL";
import { vintageSettings } from "../filters/vintageTV";
import { ATTRIBUTE_FS, OUTPUT_FS, defaults as zxDefaults } from "../filters/zxSpectrum";
import { spectrumFlashPhase } from "../filters/retroHardwareCodecs";
import { CELL_FS, RENDER_FS } from "../filters/teletextGL";
import { resolveTeletextGeometry, teletextSettings } from "../filters/teletext";
import type { FilterOptionValues } from "../filters/types";
import { emitFragment } from "./emitShade";
import { textureShader } from "./texturePass";

type Program = ReturnType<typeof textureShader>;
const res = { text: "vec2f(dims())", width: 2 };
const src = { text: "source", width: 4 };
const field = { text: "state", width: 4 };
const number = (i: number) => ({ text: `arg(${i})`, width: 1 });
const int = (i: number) => ({ text: `i32(arg(${i}))`, width: 1 });

function crtProgram() {
  const inputs = new Map([
    ["u_res", res],
    ["u_source", src],
    ["u_colorFringe", number(0)],
    ["u_chromaRadius", int(1)],
    ["u_tuningRadians", number(2)],
    ["u_rollOffset", number(3)],
    ["u_banding", number(4)],
    ["u_rfNoise", number(5)],
    ["u_frame", number(6)],
    ["u_fieldRate", number(7)],
    ["u_glow", number(8)],
    ["u_fieldLines", number(9)],
    ["u_scanlineStrength", number(10)],
  ]);
  const source = emitFragment(DECODE_FS, inputs);
  inputs.set("u_decoded", field);
  const horizontal = emitFragment(BLUR_H_FS, inputs);
  inputs.set("u_decoded", { text: "guide", width: 4 });
  inputs.set("u_blurH", field);
  const draw = emitFragment(DISPLAY_FS, inputs);
  return source && horizontal && draw
    ? textureShader(draw, {
        smooth: false,
        field: { source, format: "rgba8unorm", blur: [horizontal] },
      })
    : null;
}
let crt: Program | null | undefined;
function vintage(o: FilterOptionValues, w: number, h: number, frame: number) {
  if (crt === undefined) crt = crtProgram();
  if (!crt) return null;
  const p = vintageSettings({ ...o, _frameIndex: frame });
  const args = [
    p.colorFringe,
    p.chromaBandwidth,
    (p.tuningError * Math.PI) / 180,
    p.rollOffset,
    p.banding,
    p.rfNoise,
    p.frameIndex,
    p.fieldRate,
    p.glow,
    p.fieldLines,
    p.scanlineStrength,
  ];
  return [{ args, body: "", render: crt(w, h, false) }];
}

// Choose attributes once per cell, then draw pixels from the attribute
// table. Keep only the last geometry, even when the grid is animated.
function cells(
  select: string,
  display: string,
  inputs: Map<string, { text: string; width: number }>,
) {
  let grid: { w: number; h: number; shader: Program } | undefined;
  let source: string | null | undefined, draw: string | null | undefined;
  return (w: number, h: number) => {
    if (!grid || grid.w !== w || grid.h !== h) {
      if (source === undefined) source = emitFragment(select, inputs);
      if (draw === undefined) draw = emitFragment(display, inputs);
      if (!source || !draw) return null;
      grid = {
        w,
        h,
        shader: textureShader(draw, { smooth: false, field: { source, size: [w, h] } }),
      };
    }
    return grid.shader;
  };
}

const attributes = cells(
  ATTRIBUTE_FS,
  OUTPUT_FS,
  new Map([
    ["u_source", src],
    ["u_attributes", field],
    ["u_res", res],
    ["u_flashProbability", number(0)],
    ["u_flashPhase", int(1)],
    ["u_flashEnabled", int(2)],
    ["u_pixelGrid", int(3)],
  ]),
);
function spectrum(o: FilterOptionValues, w: number, h: number, frame: number) {
  const program = attributes(32, 24);
  if (!program) return null;
  const speed = Math.max(1, Math.min(50, Number(o.animSpeed) || zxDefaults.animSpeed));
  const args = [
    Math.max(0, Math.min(1, Number(o.flashProbability) || 0)),
    spectrumFlashPhase(Math.max(0, Math.floor(frame)), speed),
    +(o.flashEnabled !== false),
    +(o.pixelGrid === true),
  ];
  return [{ args, body: "", render: program(w, h, false) }];
}

const cellSize = { text: "vec2f(arg(0)*2.0,arg(1))", width: 2 };
const mosaic = cells(
  CELL_FS,
  RENDER_FS,
  new Map([
    ["u_source", src],
    ["u_cellMap", field],
    ["u_srcRes", res],
    ["u_cellRes", cellSize],
    ["u_cellMapRes", cellSize],
    ["u_columns", int(0)],
    ["u_rows", int(1)],
    ["u_cellW", number(2)],
    ["u_cellH", number(3)],
    ["u_blockW", number(4)],
    ["u_blockH", number(5)],
    ["u_blockGap", number(6)],
    ["u_threshold", number(7)],
    ["u_bitErrorRate", number(8)],
    ["u_burstErrors", number(9)],
    ["u_concealment", int(10)],
    ["u_seed", number(11)],
  ]),
);
function teletext(o: FilterOptionValues, w: number, h: number) {
  const { columns, rows, cellW, cellH, blockW, blockH } = resolveTeletextGeometry(w, h, o);
  const program = mosaic(columns * 2, rows);
  if (!program) return null;
  const p = teletextSettings(o);
  const args = [
    columns,
    rows,
    cellW,
    cellH,
    blockW,
    blockH,
    p.blockGap,
    p.threshold,
    p.bitErrorRate,
    p.burstErrors,
    p.concealment,
    p.seed,
  ];
  return [{ args, body: "", render: program(w, h, false) }];
}

export const retroDisplays = {
  "Vintage TV": vintage,
  "ZX Spectrum": spectrum,
  Teletext: teletext,
};
