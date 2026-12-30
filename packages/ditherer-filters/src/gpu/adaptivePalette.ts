import { clusterArgs } from "./kmeans";
import { medianGrid, medianCutPasses } from "./medianCut";
import { paletteIsIdentity } from "../palettes/backend";
import { match } from "./palette";
import { sampleMedianCutPalette } from "../filters/medianCut";
import { trialOf } from "../utils/pictureColors";
import { buildOctreePalette } from "../filters/octreeQuantize";
import type { FilterOptionValues } from "../filters/types";
import type { Pass } from "./device";

const adapt = ["MID", "AVERAGE", "FIRST"];
const reduce = ["MERGE", "POPULARITY"];

// These filters choose colors from the frame itself. Keep their original
// first-appearance tie breaking and double-precision Lab calculation.
function palette(colors: number[][]) {
  if (!colors.length) return null;
  return [colors.length, ...colors.flatMap((c) => c.slice(0, 3))];
}
type InputArgs = NonNullable<Pass["inputArgs"]>;
const octree: InputArgs = (image, w, h, [levels, step, mode]) =>
  palette(buildOctreePalette(new Uint8Array(image), w, h, levels, step, reduce[mode]));
const medianCut: InputArgs = (image, w, h, [levels, step, mode, lab]) =>
  palette(
    sampleMedianCutPalette(
      new Uint8Array(image),
      w,
      h,
      levels,
      step,
      adapt[mode],
      lab ? "LAB" : "RGB",
    ),
  );

export function adaptivePalette(
  name: string,
  o: FilterOptionValues,
  width: number,
  height: number,
): Pass[] | null {
  if (name === "K-means") {
    if (
      (o.colorSpace !== "LAB" && o.colorSpace !== "RGB") ||
      !paletteIsIdentity(o.palette as Parameters<typeof paletteIsIdentity>[0])
    )
      return null;
    return [
      {
        args: [
          Number(o.k),
          Number(o.iterations),
          Number(o.sampleRate),
          Number(o.seed),
          +(o.colorSpace === "LAB"),
        ],
        inputArgs: clusterArgs,
        extra: match,
        body: "c=nearestColor(c,0u);",
      },
    ];
  }
  const median = name === "Median Cut";
  const selection = median ? o.adaptMode : o.reduceMode;
  if (typeof selection !== "string") return null;
  const mode = (median ? adapt : reduce).indexOf(selection);
  const levels = Math.round(Number(o.levels));
  const step = Math.round(Number(o.sampleRate));
  if (
    (!median && name !== "Octree Quantize") ||
    !Number.isFinite(levels + step) ||
    mode < 0 ||
    levels < 2 ||
    levels > (median ? 32 : 64) ||
    step < 1 ||
    step > 16 ||
    (median && o.colorMode !== "RGB" && o.colorMode !== "LAB")
  )
    return null;
  const grid = median && medianGrid(width, height, o);
  if (grid) return medianCutPasses(grid, levels, mode);
  const shared = trialOf(o)?.colors;
  return [
    {
      args: median ? [levels, step, mode, +(o.colorMode === "LAB")] : [levels, step, mode],
      inputArgs: shared ? () => palette(shared) : median ? medianCut : octree,
      // A normalized byte times 255 can land just above the integer.
      // Restore exact byte coordinates so the first swatch wins ties.
      body: `
      let pixel=round(c*255.0);
      var best=vec3f(0);
      var least=1e20;
      for(var j=0u;j<u32(arg(0));j++){
        let color=triple(1u+3u*j);
        let d=pixel-color;
        let score=dot(d,d);
        if(score<least){best=color;least=score;}
      }
      c=best/255.0;`,
    },
  ];
}
