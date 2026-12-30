import { numberOr } from "../utils/shaderFilter";
import type { FilterOptionValues } from "../filters/types";
import type { Pass } from "./device";

// The existing two-frame history layout has the input first, then the
// painted output. This is also the row order of kinetic.ts's trail table.
const difference = `
  let delta=length(c-unpack4x8unorm(tmp[i]).rgb);
  let low=0.002+(100.0-arg(1))*0.002;
  let motion=smoothstep(low,low+0.12,delta);
  let paint=u32(size.x*size.y);
`;
const brush = `
  let old=unpack4x8unorm(tmp[paint+i]).rgb;
  let next=mix(mix(c,old,arg(0)*0.01),c,motion*0.48);
`;
const flow = `
  // Solve the symmetric 2x2 brightness constraint in a 3x3 neighborhood.
  var xx=0.002;var xy=0.0;var yy=0.002;
  var rhs=vec2f(0);
  for(var y=-1;y<=1;y++){for(var x=-1;x<=1;x++){
    let q=p+vec2i(x,y)*2;
    let g=vec2f(
      lum(sampleAt(q+vec2i(1,0)).rgb)-lum(sampleAt(q-vec2i(1,0)).rgb),
      lum(sampleAt(q+vec2i(0,1)).rgb)-lum(sampleAt(q-vec2i(0,1)).rgb)
    )*0.5;
    xx+=g.x*g.x;
    xy+=g.x*g.y;
    yy+=g.y*g.y;
    rhs+=g*(lum(unpack4x8unorm(tmp[indexAt(q)]).rgb)-lum(sampleAt(q).rgb));
  }}
  let inv=mat2x2f(yy,-xy,-xy,xx)*(1.0/(xx*yy-xy*xy));
  let v=clamp(inv*rhs,vec2f(-5),vec2f(5));
  let at=indexAt(vec2i(pos-v*arg(2)*motion));
  let old=unpack4x8unorm(tmp[paint+at]).rgb;
  let next=mix(c,old,arg(0)*0.01*(1.0-0.3*motion));
`;
// Rounding to bytes would leave the last levels of a trail forever. Move those by one.
const fade = `
  let stuck=(abs(next-old)<=vec3f(0.5/255.0))&(abs(c-old)>=vec3f(0.75/255.0));
  c=select(next,old+sign(c-old)/255.0,stuck&vec3<bool>(arg(0)<100.0));
`;
export function opticalTrails(o: FilterOptionValues, archived: boolean, ready: boolean): Pass {
  if (!ready) return { args: [], native: true, body: "" };
  const args = [numberOr(o.retention, archived ? 98 : 88), numberOr(o.sensitivity, 55)];
  if (archived || o.mode === "brush")
    return { args, native: true, body: difference + brush + fade };
  args.push(numberOr(o.travel, 1.4));
  return { args, native: true, body: difference + flow + fade };
}
