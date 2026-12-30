import { paintVectorscope } from "../filters/vectorscope";
import { paintBlackGlassVectorscope } from "../filters/blackGlassVectorscope";
import { releasePooledCanvas } from "../utils/index";
import { takeReadbackContext } from "../utils/readbackContext";
import {
  beamBounds,
  HALO,
  haloSize,
  MIN_GPU_RADIUS,
  sampleImage,
  scopeLayout,
  scopeSampleCount,
  scopeTint,
  traceCell,
  traceSize,
} from "../utils/vectorscope";
import type { WorkerFilterRequest } from "../workers/types";
import { execute, type Stage, type Pass } from "./device";

// Draw just the dense trace on the GPU. The shared Canvas paths still own
// all readings, text, clips and overlays. Keep the transfer scope-sized.
export function scopePlan(req: WorkerFilterRequest, o: Record<string, unknown>) {
  const { layout, size, trace, zoom, intensity } = o;
  if (
    typeof layout !== "string" ||
    typeof trace !== "string" ||
    typeof zoom !== "number" ||
    typeof intensity !== "number" ||
    typeof size !== "number" ||
    ![zoom, intensity, size].every(Number.isFinite) ||
    size <= 0 ||
    size > 1 ||
    zoom < 1 ||
    zoom > 5 ||
    intensity <= 0 ||
    intensity > 5
  )
    return null;
  const glass = req.chain[0].filterName === "Black Glass Vectorscope";
  const position = scopeLayout(req.width, req.height, layout, size, glass);
  const { cx, cy, radius } = position;
  const side = traceSize(radius);
  const halo = haloSize(radius);
  const full = radius >= MIN_GPU_RADIUS;
  const bounds = beamBounds(position, halo);
  const { left, top } = bounds;
  const width = full ? bounds.width : side;
  const height = full ? bounds.height : side;
  const count = scopeSampleCount(req.width, req.height);
  const tint = scopeTint(glass, trace);
  const args = [
    count,
    side,
    (intensity * side * side * 0.02) / count,
    tint ? 1 : 0,
    ...(tint ?? [0, 0, 0]),
    full ? 1 : 0,
  ];
  const passes: Pass[] = [
    { args, count: 4 * side * side, prepare: true, body: "tmp[2u*u32(arg(0))+i]=0u;" },
    {
      args,
      atomicScratch: true,
      prepare: true,
      count,
      body: `
 let n=u32(arg(0));
 let cell=atomicLoad(&tmp[i]);
 if(cell==0xffffffffu){return;}
 let place=2u*n+cell*4u;
 let v=atomicLoad(&tmp[n+i]);
 atomicAdd(&tmp[place],v&255u);atomicAdd(&tmp[place+1u],(v>>8u)&255u);atomicAdd(&tmp[place+2u],(v>>16u)&255u);atomicAdd(&tmp[place+3u],1u);
`,
    },
    {
      args,
      count: side * side,
      prepare: true,
      body: `
 let place=2u*u32(arg(0))+4u*i;
 let w=f32(tmp[place+3u]);
 var color=0u;
 if(w>0.0){
   let hit=vec3f(f32(tmp[place]),f32(tmp[place+1u]),f32(tmp[place+2u]));
   let rgb=select(round(60.0+195.0*hit/max(1.0,max(hit.r,max(hit.g,hit.b)))),triple(4),arg(3)>0.0);
   let a=round(255.0*(1.0-exp(-w*arg(2)-0.12)));
   color=pack4x8unorm(vec4f(select(rgb,round(rgb*a/255.0),arg(7)>0.0),a)/255.0);
 }
 if(arg(7)>0.0){tmp[place]=color;}else{dst[i]=color;}`,
    },
  ];
  if (full)
    passes.push({
      args: [...args, cx - radius - left, cy - radius - top, radius * 2, halo],
      extra: `
 fn fetchTrace(q:vec2i)->vec4f{
   let s=i32(arg(1));
   let xy=clamp(q,vec2i(0),vec2i(s-1));
   return unpack4x8unorm(tmp[u32(arg(0))*2u+4u*u32(xy.y*s+xy.x)]);
 }
 fn beam(q:vec2f)->vec4f{
   let uv=(q-vec2f(arg(8),arg(9)))/arg(10);
   if(any(uv<vec2f(0))||any(uv>vec2f(1))){return vec4f(0);}
   let at=uv*arg(1)-0.5;
   let b=vec2i(floor(at));
   let f=round(fract(at)*256.0)/256.0;
   return filtered(mix(mix(fetchTrace(b),fetchTrace(b+vec2i(1,0)),f.x),mix(fetchTrace(b+vec2i(0,1)),fetchTrace(b+1),f.x),f.y));
 }`,
      prepare: true,
      body: `
 let x=vec2f(arg(11),0);let y=x.yx;
 let lit=min(vec4f(1),beam(pos)+${HALO}*(beam(pos+x)+beam(pos-x)+beam(pos+y)+beam(pos-y)));
 if(lit.a==0.0){dst[i]=0u;}else{dst[i]=pack4x8unorm(vec4f(lit.rgb/lit.a,lit.a));}`,
    });

  const stage: Stage = { index: 0, passes, feedbackScratch: side * side * 16 };
  return { stage, width, height, side, zoom, left, top, full, glass };
}

export async function renderScope(
  req: WorkerFilterRequest,
  plan: NonNullable<ReturnType<typeof scopePlan>>,
) {
  const { width, height, side, zoom, left, top, full, stage, glass } = plan;
  const input = takeReadbackContext(req.width, req.height);
  if (!input) return null;
  try {
    input.putImageData(
      new ImageData(new Uint8ClampedArray(req.imageData), req.width, req.height),
      0,
      0,
    );
    const pixels = sampleImage(input.canvas);
    const pos = new Uint32Array(pixels.length / 4);
    for (let j = 0; j < pos.length; j++) pos[j] = traceCell(pixels, j * 4, side, zoom);
    // Every pass reads the sampled trace in scratch. No full-frame upload.
    const { preview, ...pass } = stage;
    const trace = { ...pass, uploads: [pos.buffer, pixels.buffer as ArrayBuffer] };
    const result = await execute([trace], new ArrayBuffer(0), width, height, false, false);
    if (!result) return null;
    const image = new ImageData(new Uint8ClampedArray(result.frames[0]), width, height);
    const paint = glass ? paintBlackGlassVectorscope : paintVectorscope;
    const output = paint(input.canvas, req.chain[0].options, {
      pixels,
      beam: { image, left, top, full },
    });
    if (output === input.canvas) return null;
    try {
      const ctx = output.getContext("2d");
      if (!ctx) return null;
      if (preview) {
        const { width: w, height: h } = preview;
        const small = takeReadbackContext(w, h);
        if (!small) return null;
        try {
          small.drawImage(output, 0, 0, w, h);
          result.previews.set(0, small.getImageData(0, 0, w, h).data.buffer as ArrayBuffer);
        } finally {
          releasePooledCanvas(small.canvas);
        }
      }
      result.frames[0] = ctx.getImageData(0, 0, req.width, req.height).data.buffer as ArrayBuffer;
      return result;
    } finally {
      releasePooledCanvas(output);
    }
  } finally {
    releasePooledCanvas(input.canvas);
  }
}
