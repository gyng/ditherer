import {
  captureMotionVectors,
  paintMotionVectors,
  type MotionVectorsOptions,
} from "../filters/motionVectors";
import { getFilterHistory, filterIndex } from "../filters/index";
import { opaqueRGBA } from "../utils/opaque";
import { takeReadbackContext } from "../utils/readbackContext";
import { releasePooledCanvas } from "../utils/index";
import { canvasPreview } from "../workers/preview";
import type { WorkerFilterRequest } from "../workers/types";
import { execute, type Pass, type Stage } from "./device";

// The standard 12px block has 169 candidates. Assign each displacement
// a lane and cache both luma planes for the entire workgroup. All costs
// are integer sums. A tie keeps the center, then the first in scan order.
function search(count: number): Pass {
  return {
    group: true,
    count: count * 256,
    args: [],
    extra: `
var<workgroup> last:array<i32,576>;
var<workgroup> now:array<i32,144>;
var<workgroup> least:atomic<u32>;
var<workgroup> first:atomic<u32>;
fn luma(v:u32)->i32 {
  return i32((v&255u)*2126u+((v>>8u)&255u)*7152u+((v>>16u)&255u)*722u);
}`,
    body: `
  let lane=i%256u;
  let place=i/256u;
  let cols=(u32(size.x)+11u)/12u;
  let origin=vec2u(place%cols,place/cols)*12u;
  let span=min(vec2u(size)-origin,vec2u(12));
  if(lane==0u){atomicStore(&least,0xffffffffu);atomicStore(&first,170u);}
  if(lane<144u){
    let p=origin+vec2u(lane%12u,lane/12u);
    now[lane]=luma(src[indexAt(vec2i(p))]);
  }
  for(var j=lane;j<576u;j+=256u){
    let p=vec2i(origin+vec2u(j%24u,j/24u))-6;
    last[j]=luma(tmp[indexAt(p)]);
  }
  workgroupBarrier();
  var cost=0xffffffffu;
  if(lane<169u) {
    let off=lane%13u+lane/13u*24u;
    var s=0u;
    if(all(span==vec2u(12))){
      for(var y=0u;y<12u;y++){
        let n=12u*y;
        let p=off+24u*y;
        s+=u32(${Array.from({ length: 12 }, (_, x) => `abs(now[n+${x}u]-last[p+${x}u])`).join("+")});
      }
    } else {
      for(var y=0u;y<span.y;y++){
        for(var x=0u;x<span.x;x++){s+=u32(abs(now[y*12u+x]-last[off+y*24u+x]));}
      }
    }
    cost=s;
    atomicMin(&least,cost);
  }
  workgroupBarrier();
  let win=atomicLoad(&least);
  if(cost==win){atomicMin(&first,select(lane+1u,0u,lane==84u));}
  workgroupBarrier();
  if(lane==0u){
    let idx=atomicLoad(&first);
    let k=select(idx-1u,84u,idx==0u);
    dst[4u*place]=k%13u-6u;
    dst[4u*place+1u]=k/13u-6u;
    dst[4u*place+2u]=win;
    dst[4u*place+3u]=0u;
  }`,
  };
}

const before = Symbol("motion before reference");
type Request = WorkerFilterRequest & { [before]?: Float32Array | undefined };

function options(req: Request): MotionVectorsOptions {
  const e = req.chain[0];
  return { ...e.options, _chainEntryId: e.id, _chainIndex: e.place ?? 0 };
}

// A deferred calibration needs the cache from before the matching
// reference frame, even if more pictures have arrived since.
export function captureMotion(req: Request): Request {
  return { ...req, [before]: captureMotionVectors(options(req), req.width, req.height) };
}

type MotionPlan = { stage: Stage; bytes: number; commit?: () => void };
export function motionPlan(req: Request, o: Record<string, unknown>): MotionPlan | null {
  const { width, height, chain } = req;
  const cells = Math.ceil(width / 12) * Math.ceil(height / 12);
  if (
    !req.isAnimating ||
    !req.hasVideoInput ||
    req.inputBitmap ||
    chain.length !== 1 ||
    o.sourceMode !== "LUMA" ||
    o.cellSize !== 12 ||
    o.searchRadius !== 6 ||
    !["OVERLAY", "ARROWS", "HEAT", "HEAT_ARROWS", "TRAILS"].includes(String(o.display)) ||
    cells > 65535 ||
    cells * 4 > width * height
  )
    return null;
  const { id } = chain[0];
  const input = req.prevInputs[id];
  const trails = !!getFilterHistory(filterIndex["Motion Vectors"], o).prevOutput;
  const output = trails ? req.prevOutputs[id] : undefined;
  const stage: Stage = {
    index: 0,
    passes: [search(cells)],
    history: { id, needsInput: true, inputOnly: !trails, input, output },
  };
  return { stage, bytes: cells * 16 };
}

export async function renderMotion(req: Request, plan: MotionPlan) {
  const { width, height, imageData } = req;
  const { preview, history, ...base } = plan.stage;
  const input = history?.input,
    output = history?.output;
  if (
    !input ||
    input.byteLength !== imageData.byteLength ||
    (output && output.byteLength !== input.byteLength)
  )
    return null;
  const opts = options(req);
  const previous = before in req ? req[before] : captureMotionVectors(opts, width, height);
  // Transfer only the winning displacements and errors. The shared glyph
  // rasterizer applies smoothing, trails and clipping in the original order.
  const field = { ...base, history: { ...history, inputOnly: true, output: undefined } };
  const result = await execute(
    [field],
    imageData,
    width,
    height,
    false,
    false,
    undefined,
    plan.bytes,
  );
  if (!result) return null;
  const { pixels, commit } = paintMotionVectors(
    new Uint8ClampedArray(imageData),
    width,
    height,
    { ...opts, _prevOutput: output ? new Uint8ClampedArray(output) : null },
    { vectors: new Int32Array(result.frames[0]), previous },
  );
  result.frames[0] = pixels.buffer as ArrayBuffer;
  // Semi-transparent arrow colors round through the reference canvas. Feed
  // those exact values back to Trails so small errors cannot accumulate.
  const round = !opaqueRGBA(result.frames[0]);
  if (preview || round) {
    const ctx = takeReadbackContext(width, height);
    if (!ctx) return null;
    try {
      ctx.putImageData(new ImageData(new Uint8ClampedArray(result.frames[0]), width, height), 0, 0);
      if (round)
        result.frames[0] = ctx.getImageData(0, 0, width, height).data.buffer as ArrayBuffer;
      if (preview) {
        const frame = canvasPreview(ctx.canvas, req.chain[0].previewSize);
        if (!frame) return null;
        result.previews.set(0, frame.imageData);
      }
    } finally {
      releasePooledCanvas(ctx.canvas);
    }
  }
  plan.commit = commit;
  return result;
}
