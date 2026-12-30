import { scanOffsets } from "../filters/scanLineShift";
import type { FilterOptionValues } from "../filters/types";
import type { WorkerFilterRequest } from "../workers/types";
import { bitplaneBurst } from "../filters/bitplaneDropout";
import { blockDamage, datamoshSettings, motionLimit } from "../filters/datamosh";
import { opaqueRGBA } from "../utils/opaque";
import { blockSearch } from "./stableDither";
import type { Stage, Pass } from "./device";

export const damageEffects = new Set(["Bitplane Dropout", "Datamosh"]);

// Keep the winning displacement within its workgroup. Once every lane
// knows it, each can copy one pixel from the previous *output* frame.
const mosh =
  `
fn readCurrent(i:u32)->u32{return src[i];}
fn readPrevious(i:u32)->u32{return tmp[i];}
var<workgroup> moveBy:vec2i;
fn saveField(i:u32,v:vec4i){
 let start=2u+5u*i;
 let limit=u32(arg(start+3u))+(u32(arg(start+4u))<<16u);
 let corruption=vec2i(i32(arg(start)),i32(arg(start+1u)));
 moveBy=corruption+select(vec2i(0),v.xy,u32(v.z)<=limit);
}
` + blockSearch;

function datamosh(req: WorkerFilterRequest, o: FilterOptionValues, have: boolean): Pass | null {
  const {
    blockSize: cell,
    displacement,
    channelShift,
    keyframeInterval,
    corruptChance,
    motionThreshold,
  } = datamoshSettings(o);
  const radius = Math.min(displacement, cell * 2);
  const { width, height, frameIndex } = req;
  const cols = Math.ceil(width / cell);
  const rows = Math.ceil(height / cell);
  if (cell > 16 || radius > 12 || cols * rows > 65535) return null;
  if (!have || (keyframeInterval > 0 && frameIndex % keyframeInterval === 0))
    return { prepare: true, args: [], body: "dst[i]=src[i];" };
  const damage = blockDamage(
    width,
    height,
    cell,
    displacement,
    corruptChance,
    channelShift,
    frameIndex,
  );
  const args = [cell, radius];
  for (const [j, { x, y, red }] of damage.entries()) {
    const across = Math.min(cell, width - (j % cols) * cell);
    const down = Math.min(cell, height - Math.floor(j / cols) * cell);
    const limit = motionLimit((motionThreshold / 100) * 255, across, down);
    // Preserve the exact integer threshold through float parameters.
    args.push(x, y, red, limit & 65535, limit >>> 16);
  }
  return {
    group: true,
    count: cols * rows * 256,
    extra: mosh,
    args,
    body: `
 let cell=u32(arg(0));
 let cols=(u32(size.x)+cell-1u)/cell;
 let k=i/256u;
 let block=vec2u(k%cols,k/cols);
 let lane=i%256u;
 findMotion(block,lane,vec2u(size),cell,u32(arg(1)));
 workgroupBarrier();
 let own=vec2u(lane%16u,lane/16u);
 let point=vec2i(block*cell+own);
 if(any(own>=vec2u(cell))||any(point>=size)){return;}
 let origin=clamp(point+moveBy,vec2i(0),size-1);
 let red=origin+vec2i(i32(arg(4u+5u*k)),0);
 let n=u32(size.x*size.y);
 let pixel=tmp[n+indexAt(origin)];
 let r=tmp[n+indexAt(red)]&255u;
 dst[indexAt(point)]=(pixel&0xffffff00u)|r;`,
  };
}

export function damagePass(
  req: WorkerFilterRequest,
  index: number,
  o: FilterOptionValues,
): Stage | null {
  const { id, filterName } = req.chain[index];
  const bytes = req.width * req.height * 4;
  const prev = req.prevInputs[id],
    last = req.prevOutputs[id];
  const input = prev?.byteLength === bytes ? prev : undefined;
  const output = last?.byteLength === bytes ? last : undefined;
  const needsInput = filterName === "Datamosh";
  if (output && !opaqueRGBA(output)) return null;
  const pass = needsInput
    ? datamosh(req, o, !!input && !!output)
    : {
        prepare: true,
        args: [0, o.mode === "FLIP" ? 2 : o.mode === "FREEZE" && output ? 1 : 0],
        body: `
    let mask=u32(arg(0));
    var bits=0u;
    if(arg(1)==1.0){bits=tmp[i];}
    if(arg(1)==2.0){bits=~src[i];}
    dst[i]=(src[i]&(~mask))|(bits&mask);`,
      };
  if (!pass) return null;
  return {
    index,
    history: { id, needsInput, input: needsInput ? input : undefined, output },
    passes: [pass],
  };
}

export function bindBurst(req: WorkerFilterRequest, stage: Stage, trial: boolean) {
  const entry = req.chain[stage.index];
  const { mask, commit } = bitplaneBurst(
    {
      ...entry.options,
      _frameIndex: req.frameIndex,
      _chainIndex: entry.place ?? stage.index,
      _chainEntryId: entry.id,
      _isAnimating: req.isAnimating,
    },
    trial,
  );
  stage.passes[0].args[0] = mask;
  return commit;
}

export function scanShift(
  o: FilterOptionValues,
  _width: number,
  height: number,
  frame: number,
): Pass[] {
  const { blockHeight, offsets } = scanOffsets(
    height,
    {
      maxShift: Number(o.maxShift),
      blockHeight: Number(o.blockHeight),
      chance: Number(o.chance),
      colorShift: !!o.colorShift,
    },
    frame,
  );
  return [
    {
      prepare: true,
      args: [blockHeight, +!!o.wrap, ...offsets],
      body: `
 let start=2u+4u*(u32(p.y)/u32(arg(0)));
 var x=p.x-i32(arg(start));
 var red=x-i32(arg(start+1u));
 if(arg(1)>0.0){
   x=(x%size.x+size.x)%size.x;
   red=(red%size.x+size.x)%size.x;
 }else if(x<0||x>=size.x){
   dst[i]=0xff000000u;
   return;
 }else if(red<0||red>=size.x){red=x;}
 let original=src[indexAt(vec2i(x,p.y))];
 let r=src[indexAt(vec2i(red,p.y))]&255u;
 dst[i]=(original&0xffffff00u)|r;`,
    },
  ];
}
