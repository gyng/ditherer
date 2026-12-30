import { FS as STIPPLE } from "../filters/stippleGL";
import { stippleDotRadiusPx } from "../filters/printmakingToneContracts";
import { waveletPasses } from "./wavelet";
import { rgb, screenMaterial } from "./fixedMaterials";

export const textureEffects = {
  Stipple: screenMaterial(STIPPLE, false, (o) => ({
    u_cell: Math.max(1, Number(o.density)),
    u_dotRadius: stippleDotRadiusPx(Number(o.maxDotSize)),
    u_inkColor: rgb(o.inkColor, 255),
    u_paperColor: rgb(o.paperColor, 255),
  })),
  "Wavelet Codec": waveletPasses,
};
