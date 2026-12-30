import { ROW_ALT, rowBits } from "../utils/diffusionRows";
import { srgbToLinearF } from "../utils/index";
import type { DisplayEffect } from "./displayEffectsPrint";

const linear = Array.from({ length: 256 }, (_, i) => srgbToLinearF(i));

// The stripe kernels only scatter one and three positions along one axis.
// A whole line fits in three registers. Transposing the scan interchanges
// the two axes, and only taps along the scan take its row direction.
export const stripe =
  (alongScan: boolean): DisplayEffect =>
  (o, w, h) => {
    const turned = o.scanOrder === "VERTICAL";
    const vertical = turned === alongScan;
    const count = vertical ? w : h;
    const palette = o.palette as { name?: string; options?: { levels?: number; colors?: unknown } };
    if (
      Math.max(w, h) > 8192 ||
      (!turned && o.scanOrder !== "HORIZONTAL") ||
      !Object.prototype.hasOwnProperty.call(ROW_ALT, String(o.rowAlternation)) ||
      o.perceptual ||
      !(o.temporalMode === "OFF" || (o.temporalMode === "BLEED" && o.temporalBleed === 0)) ||
      palette?.name !== "nearest" ||
      palette.options?.levels !== 2 ||
      palette.options.colors
    )
      return null;
    const reverse = alongScan && o.serpentine;
    const turns = reverse ? rowBits(count, String(o.rowAlternation)) : [];
    return [
      {
        count,
        prepare: true,
        args: [srgbToLinearF(127.5), ...linear, ...turns],
        body: `
  let extent=size.${vertical ? "y" : "x"};
  let reverse=${reverse ? "((u32(arg(257u+(i>>4u)))>>(i&15u))&1u)==1u" : "false"};
  let lightMode=params[2]>0.0;
  let peak=select(255.0,1.0,lightMode);
  let threshold=select(127.49999237060547,arg(0),lightMode);
  var prev1=vec3f(0);var prev2=vec3f(0);var prev3=vec3f(0);
  for(var j=0;j<extent;j++){
    let k=select(j,extent-1-j,reverse);
    let at=${vertical ? "u32(k*size.x)+i" : "i*u32(size.x)+u32(k)"};
    let pixel=src[at];
    let bytes=vec3u(pixel,pixel>>8u,pixel>>16u)&vec3u(255);
    var v=vec3f(bytes);
    if(lightMode){v=vec3f(arg(1u+bytes.x),arg(1u+bytes.y),arg(1u+bytes.z));}
    v+=prev3*0.25;
    v+=prev1*0.25;
    let bright=v>=vec3f(threshold);
    prev3=prev2;prev2=prev1;
    prev1=v-select(vec3f(0),vec3f(peak),bright);
    dst[at]=pack4x8unorm(vec4f(select(vec3f(0),vec3f(1),bright),1));
  }`,
      },
    ];
  };
