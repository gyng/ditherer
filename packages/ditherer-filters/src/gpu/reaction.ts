import { MODE_ID, PRESET_FK } from "../filters/reactionDiffusion";
import type { FilterOptionValues } from "../filters/types";
import type { WorkerFilterRequest } from "../workers/types";
import type { Pass, Stage } from "./device";

// Keep field order, five-point stencil and multiplication grouping aligned
// with STEP_FS. Even replacing the inline A update with a temporary can
// change Metal's contraction and diverge long before a byte changes.
const iteration = {
  extra: `
  fn rg(p:vec2i)->vec2f{
    let k=(u32(arg(0))*u32(params[3])+indexAt(p))*2u;
    return bitcast<vec2f>(vec2u(tmp[k],tmp[k+1u]));
  }`,
  prepare: true,
  body: `
  let now=rg(p);
  let left=rg(p-vec2i(1,0));
  let right=rg(p+vec2i(1,0));
  let down=rg(p-vec2i(0,1));
  let top=rg(p+vec2i(0,1));
  let lap=(left + right + down + top) - 4.0 * now;
  let A=now.x;let B=now.y;
  let reaction=A*B*B;
  let dB=arg(2)*lap.g+reaction-(arg(3)+arg(4))*B;
  let k=(u32(1.0-arg(0))*u32(params[3])+i)*2u;
  tmp[k]=bitcast<u32>(A+(arg(1)*lap.r-reaction+arg(3)*(1.0-A)));
  tmp[k+1u]=bitcast<u32>(B+dB);`,
};

export function reactionStage(
  req: WorkerFilterRequest,
  index: number,
  o: FilterOptionValues,
): Stage | null {
  // An upstream interpolation tie can seed a different pattern. Also
  // compare still-image signatures on exactly the bytes used for seeding.
  if (index || req.width * req.height > 4096 * 2160) return null;
  const { steps, reseed, lo, hi } = o;
  if (
    !Number.isInteger(steps) ||
    Number(steps) < 1 ||
    Number(steps) > 40 ||
    !Number.isInteger(reseed) ||
    Number(reseed) < 0 ||
    Number(reseed) > 240 ||
    !Array.isArray(lo) ||
    lo.length < 3 ||
    !Array.isArray(hi) ||
    hi.length < 3
  )
    return null;
  const pair = PRESET_FK[String(o.preset)];
  if (!Array.isArray(pair)) return null;
  const mode = MODE_ID[String(o.mode)];
  const passes: Pass[] = [
    {
      args: [],
      prepare: true,
      body: `
      let k=2u*indexAt(vec2i(p.x,size.y-1-p.y));
      let lum0=0.2126*c.r + 0.7152*c.g + 0.0722*c.b;
      let B=smoothstep(0.35,0.85,lum0)*0.25;
      let A=1.0-B*2.0;
      tmp[k]=bitcast<u32>(A);tmp[k+1u]=bitcast<u32>(B);`,
    },
  ];
  for (let i = 0; i < Number(steps); i++)
    passes.push({ ...iteration, args: [i % 2, 0.2, 0.1, ...pair] });
  passes.push({
    args: [Number(steps) % 2, mode, ...lo.slice(0, 3), ...hi.slice(0, 3)],
    native: true,
    body: `
    let pixels=u32(params[3]);
    let k=indexAt(vec2i(p.x,size.y-1-p.y))*2u;
    let j=k+u32(arg(0))*2u*pixels;
    let A=bitcast<f32>(tmp[j]);
    let B=bitcast<f32>(tmp[j+1u]);
    let low=triple(2u)/255.0;
    let high=triple(5u)/255.0;
    if(arg(1)==1.0){c=mix(c,high,clamp(B*3.0,0.0,1.0));}
    else{c=mix(low,high,clamp(select(B*2.0,A-B,arg(1)==2.0),0.0,1.0));}
    c=floor(c*255.0+0.5)/255.0;
    // The device always snapshots the second plane.
    if(arg(0)==0.0){tmp[k+2u*pixels]=tmp[j];tmp[k+2u*pixels+1u]=tmp[j+1u];}`,
  });
  return { index, passes, snapshot: { bytes: req.width * req.height * 8, scratch: 0 } };
}
