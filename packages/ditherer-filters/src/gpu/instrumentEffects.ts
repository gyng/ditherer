import { US_FS, resolveUltrasound } from "../filters/ultrasound";
import type { FilterOptionValues } from "../filters/types";
import { emitFragment } from "./emitShade";
import { material } from "./fixedMaterials";
import { textureShader } from "./texturePass";

function ultrasoundProgram() {
  const source = emitFragment(
    US_FS,
    new Map([
      ["u_source", { text: "source", width: 4 }],
      ["u_res", { text: "vec2f(dims())", width: 2 }],
      ["u_halfAngleRad", { text: "arg(0)", width: 1 }],
      ["u_speckle", { text: "arg(1)", width: 1 }],
      ["u_brightness", { text: "arg(2)", width: 1 }],
      ["u_scanLines", { text: "i32(arg(3))", width: 1 }],
      ["u_numBeams", { text: "i32(arg(4))", width: 1 }],
      ["u_minRadius", { text: "arg(5)", width: 1 }],
      ["u_maxRadius", { text: "arg(6)", width: 1 }],
      ["u_seed", { text: "arg(7)", width: 1 }],
      ["u_apexY", { text: "arg(16)", width: 1 }],
      ["u_shadow", { text: "arg(17)", width: 1 }],
      ["u_amber", { text: "i32(arg(18))", width: 1 }],
      ["u_markerSize", { text: "arg(8)", width: 1 }],
      ["u_showMarkers", { text: "i32(arg(9))", width: 1 }],
      [
        "u_markers",
        {
          text: "array<vec2f,3>(vec2f(arg(10),arg(11)),vec2f(arg(12),arg(13)),vec2f(arg(14),arg(15)))",
          width: 2,
        },
      ],
    ]),
  );
  return source ? textureShader(source, { smooth: true }) : null;
}

let us: ReturnType<typeof ultrasoundProgram> | undefined;
function ultrasound(o: FilterOptionValues, w: number, h: number, frame: number) {
  if (us === undefined) us = ultrasoundProgram();
  if (!us) return null;
  const p = resolveUltrasound({ ...o, _frameIndex: frame }, w, h);
  const args = [
    p.halfAngleRad,
    p.speckle,
    p.brightness,
    +p.scanLines,
    p.numBeams,
    p.minRadius,
    p.maxRenderedRadius,
    ((p.frameIndex * 7919 + 31337) % 1e6) * 0.001,
    p.markerSize,
    +p.showMarkers,
    ...p.markers.flat(),
    p.apexY,
    p.shadow,
    +p.amber,
  ];
  return [{ args, body: "", render: us(w, h, false) }];
}

export const instrumentEffects = {
  "Radar PPI": material("Radar PPI"),
  "Scanning Electron Micrograph": material("Scanning Electron Micrograph"),
  Ultrasound: ultrasound,
};
