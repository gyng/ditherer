import { defaults, prepareIndexDrift } from "../filters/paletteIndexDrift";
import { MAX_PALETTE } from "../filters/paletteIndexDriftGL";
import { deserializeOptions } from "../workers/options";
import type { WorkerFilterRequest } from "../workers/types";
import type { Stage } from "./device";
import { afterDraw } from "./pending";
import { mulberryWord } from "./random";

// The indexed palette depends on the source. Leave the histogram on the
// worker and match all pixels in parallel with integer distance comparisons.
export function driftStage(size: number): Stage | null {
  if (!(size >= 2 && size <= MAX_PALETTE)) return null;
  return {
    index: 0,
    passes: [
      {
        args: [],
        native: true,
        extra: mulberryWord,
        body: `
  let seed=u32(arg(0))|(u32(arg(1))<<16u);
  let random=randomWord(seed+(i+1u)*0x6d2b79f5u);
  let n=select(0,(i32(random>>20u)-2048)*7,arg(2)>0.0);
  let source=round(c*255.0);
  let q=clamp(vec3i(source)*2048+n,vec3i(0),vec3i(255*2048));
  var best=2147483647;
  var index=0u;
  for(var j=0u;j<u32(arg(4));j++){
    let at=5u+j*4u;
    let ink=vec3i(triple(at));
    let term=ink*(ink*2048-2*q);
    let distance=term.r+term.g+term.b;
    if(distance<best){best=distance;index=u32(arg(at+3u));}
  }
  c=triple(5u+index*4u);
  if(arg(3)>0.0){
    let srcLum=lum(source);
    let dstLum=lum(c);
    let peak=max(max(c.r,c.g),c.b);
    if(peak==min(min(c.r,c.g),c.b)){c=vec3f(srcLum);}
    else if(srcLum*peak<=255.0*dstLum){c*=srcLum/dstLum;}
    else{c=vec3f(255.0)-(vec3f(peak)-c)*((255.0-srcLum)/(peak-dstLum));}
  }
  c/=255.0;`,
      },
    ],
  };
}

export function bindIndexDrift(req: WorkerFilterRequest, stage: Stage) {
  const entry = req.chain[stage.index];
  const { indexPalette, driftMap, lockLuma, ditherBeforeIndex, ditherSeed, commit } =
    prepareIndexDrift(new Uint8ClampedArray(req.imageData), {
      ...defaults,
      ...deserializeOptions(entry.options),
      _chainIndex: entry.place ?? stage.index,
      _chainEntryId: entry.id,
      _frameIndex: req.frameIndex,
      _isAnimating: req.isAnimating,
    });
  const args = [
    ditherSeed & 65535,
    ditherSeed >>> 16,
    +ditherBeforeIndex,
    +lockLuma,
    indexPalette.length,
  ];
  for (const [i, color] of indexPalette.entries()) {
    if (color.length !== 3 || color.some((c) => !Number.isInteger(c) || c < 0 || c > 255))
      return false;
    args.push(...color, driftMap[i]);
  }
  stage.passes[0].args = args;
  afterDraw(stage, commit);
  return true;
}
