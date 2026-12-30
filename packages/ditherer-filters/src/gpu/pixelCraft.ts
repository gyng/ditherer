import {
  clusterQuantize,
  craftOptions,
  framePalette,
  optimizerInks,
  paletteOptimizer,
} from "../filters/pixelCraft";
import type { FilterOptionValues } from "../filters/types";
import type { Pass } from "./device";

// Keep every distance, penalty and tie comparison in integer space.
// Colors in the parameter buffer fit exactly in a float's 24-bit mantissa.
const distance = `
fn rgb(v:u32)->vec3i{
  return vec3i(vec3u(v,v>>8u,v>>16u)&vec3u(255u));
}
fn cost(pixel:vec3i, ink:u32)->i32{
  let d=pixel-rgb(ink);
  return dot(d*d,vec3i(2,4,1));
}`;

const match = `
  let pixel=src[i];
  let n=u32(arg(0));
  let start=2u+u32(arg(1));
  for(var j=2u;j<start;j++){
    if(u32(arg(j))==(pixel&0xffffffu)){
      dst[i]=pixel;
      return;
    }
  }
  let v=rgb(pixel);
  var best=pixel;
  var least=2147483647;
  for(var k=0u;k<n;k++){
    let ink=u32(arg(start+k));
    let score=cost(v,ink)+i32(arg(start+n+k));
    if(score<least){least=score;best=ink;}
  }
  dst[i]=best|0xff000000u;`;

// All pixels of x+y=d read only neighbors on the previous diagonal, so
// a single workgroup can commit them in parallel with the same left-first
// tie breaking as the row-major CPU loop. Zero denotes a missing neighbor.
const cohesive = `
  let bias=i32(arg(0));
  for(var d=0;d<size.x+size.y-1;d++){
    for(var y=max(0,d+1-size.x)+i32(i);y<=min(d,size.y-1);y+=256){
      let x=d-y;
      let k=u32(y*size.x+x);
      let v=rgb(src[k]);
      var best=dst[k];
      var left=0u;
      var above=0u;
      if(x>0){left=dst[k-1u];}
      if(y>0){above=dst[k-u32(size.x)];}
      var least=cost(v,best)-bias*(i32(best==left)+i32(best==above));
      let reward=bias*(1+i32(left==above));
      if(left!=0u){
        let score=cost(v,left)-reward;
        if(score<least){least=score;best=left;}
      }
      if(above!=0u && cost(v,above)-reward<least){best=above;}
      dst[k]=best;
    }
    storageBarrier();
  }`;

const packed = (v: number) => ((v & 255) << 16) | (v & 0xff00) | (v >> 16);

export function pixelCraft(
  name: string,
  given: FilterOptionValues,
  w: number,
  h: number,
): Pass[] | null {
  const cluster = name === "Cluster Quantize";
  if (!cluster && name !== "Palette Optimizer") return null;
  const o = craftOptions((cluster ? clusterQuantize : paletteOptimizer).optionTypes!, given);
  if (o.perceptual || (cluster && o.scope !== "image")) return null;
  if (
    !cluster &&
    (o.minimum !== 1 ||
      o.budget !== 100 ||
      !["image", "free", "economy", "custom"].includes(String(o.mode)) ||
      (o.mode === "image" && Number(given.stability) > 0))
  )
    return null;
  const cohesion = cluster ? Number(o.cohesion) : 0;
  // Bound both barrier count and work on one GPU group, including wide strips.
  if (cohesion && (w + h > 4096 || w * h > 2 ** 21)) return null;
  const limit = Number(o.colors);
  const inks = cluster ? null : optimizerInks(o);
  const locked = inks ? [...inks.locked] : [];
  if (locked.some((c) => c < 0 || c > 0xffffff)) return null;
  const penalty = (ink: number) => (inks ? (inks.costs.get(ink) ?? 1) * inks.penalty : 0);
  // A fractional cost can choose a different winner when rounded to f32.
  if (inks && [...inks.costs.keys()].some((c) => !Number.isInteger(penalty(c)))) return null;
  const params = (colors: number[]) => [
    colors.length,
    locked.length,
    ...locked.map(packed),
    ...colors.map(packed),
    ...colors.map(penalty),
  ];
  const first: Pass = { extra: distance, body: match, prepare: true, args: [] };
  if (inks?.target.length) {
    // When every possible mapped ink fits, the second match is an identity.
    if ((inks.costs.size && inks.penalty) || new Set([...locked, ...inks.target]).size > limit)
      return null;
    first.args = params(inks.target);
  } else {
    first.inputArgs = (data) => params(framePalette(new Uint8Array(data), limit, locked));
  }
  if (!cohesion) return [first];
  return [first, { extra: distance, body: cohesive, group: true, args: [2 * cohesion * cohesion] }];
}
