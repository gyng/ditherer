import {
  deviceGeneration,
  fallbackAdapter,
  gpuDeadline,
  gpuDevice,
  mapResult,
  type Pass,
} from "./device";
import { stableSearch, type StableSearch } from "../filters/stableDither";
import { getExistingGLCtx } from "../gl/index";
import { checkGraphics, graphicsFrame } from "../gl/lifetime";
import { ensureWholeTexture, readMotion } from "../gl/motionSearch";
import { motionFieldTexture, type MotionFieldRequest } from "../utils/motionField";
import type { WorkerFilterRequest, WorkerFilterResult } from "../workers/types";

// One workgroup owns a 16x16 block. Cache its pixels and the 12-pixel
// search margin once for all 625 displacements. Match motionField's luma
// and sums exactly, including the clipped last row and column of blocks.
export const blockSearch = `
var<workgroup> now:array<i32,256>;
var<workgroup> before:array<i32,1600>;
var<workgroup> tiles:array<i32,16>;
var<workgroup> windows:array<i32,1369>;
var<workgroup> lower:array<u32,625>;
var<workgroup> hint:atomic<u32>;
var<workgroup> upper:atomic<u32>;
var<workgroup> still:atomic<u32>;
var<workgroup> centerCost:u32;
var<workgroup> least:atomic<u32>;
var<workgroup> first:atomic<u32>;
fn luma(v:u32)->i32 {
  return i32((v&255u)*2126u+((v>>8u)&255u)*7152u+((v>>16u)&255u)*722u);
}
fn findMotion(block:vec2u,lane:u32,size:vec2u,cell:u32,radius:u32){
  let origin=block*cell;
  let span=min(size-origin,vec2u(cell));
  let own=vec2u(lane%16u,lane/16u);
  if(all(own<span)){
    let i=dot(origin+own,vec2u(1u,size.x));
    let v=luma(readCurrent(i));
    now[lane]=v;
    atomicAdd(&still,u32(abs(v-luma(readPrevious(i)))));
  }
  workgroupBarrier();
  if(lane==0u){
    centerCost=atomicLoad(&still);
    atomicStore(&hint,0xffffffffu);
    atomicStore(&least,0xffffffffu);
    atomicStore(&first,626u);
  }
  let center=workgroupUniformLoad(&centerCost);
  let output=block.x+block.y*((size.x+cell-1u)/cell);
  if(center==0u){
    if(lane==0u){saveField(output,vec4i(0));}
    return;
  }
  for(var j=lane;j<1600u;j+=256u){
    let p=vec2i(origin+vec2u(j%40u,j/40u))-12;
    let q=vec2u(clamp(p,vec2i(0),vec2i(size)-1));
    before[j]=luma(readPrevious(q.x+q.y*size.x));
  }
  workgroupBarrier();
  // The absolute difference of two tile sums cannot exceed the sum
  // of per-pixel absolute differences. Share the 37x37 possible 4x4
  // windows between candidates. Ignore partial tiles in this bound.
  for(var j=lane;j<1369u;j+=256u){
    let start=j%37u+(j/37u)*40u;
    var sum=0;
    for(var y=0u;y<4u;y++){
      let x=start+y*40u;
      sum+=before[x]+before[x+1u]+before[x+2u]+before[x+3u];
    }
    windows[j]=sum;
  }
  if(lane<16u){
    let start=(lane%4u)*4u+(lane/4u)*64u;
    var sum=0;
    for(var y=0u;y<4u;y++){
      let x=start+y*16u;
      sum+=now[x]+now[x+1u]+now[x+2u]+now[x+3u];
    }
    tiles[lane]=sum;
  }
  workgroupBarrier();
  // The average error fits in 22 bits. The other ten bits hold a
  // promising step to try first. This never decides the winner.
  for(var k=lane;k<625u;k+=256u){
    if(radius<12u && any(abs(vec2i(i32(k%25u),i32(k/25u))-12)>vec2i(i32(radius)))){
      lower[k]=0xffffffffu;
      continue;
    }
    let start=k%25u+(k/25u)*37u;
    var sum=0u;
    for(var y=0u;y+4u<=span.y;y+=4u){
      for(var x=0u;x+4u<=span.x;x+=4u){
        sum+=u32(abs(tiles[y+x/4u]-windows[start+y*37u+x]));
      }
    }
    lower[k]=sum;
    atomicMin(&hint,((sum>>8u)<<10u)|k);
  }
  workgroupBarrier();
  let trial=atomicLoad(&hint)&1023u;
  if(all(own<span)){
    let j=trial%25u+own.x+(trial/25u+own.y)*40u;
    atomicAdd(&upper,u32(abs(now[lane]-before[j])));
  }
  workgroupBarrier();
  var best=min(center,atomicLoad(&upper));
  // Standing still wins a tie, then the first vector in reading order.
  var pick=select(trial+1u,0u,center==best);
  for(var k=lane;k<625u;k+=256u){
    if(lower[k]>best || (lower[k]==best && k+1u>=pick)){continue;}
    let start=k%25u+(k/25u)*40u;
    var sum=0u;
    for(var y=0u;y<span.y;y++){
      for(var x=0u;x<span.x;x++){
        sum+=u32(abs(now[y*16u+x]-before[start+y*40u+x]));
      }
      if(sum>best || (sum==best && k+1u>=pick)){break;}
    }
    if(sum<best || (sum==best && k+1u<pick)){best=sum;pick=k+1u;}
  }
  atomicMin(&least,best);
  workgroupBarrier();
  let cost=atomicLoad(&least);
  if(cost==best){atomicMin(&first,pick);}
  workgroupBarrier();
  if(lane==0u){
    let hit=atomicLoad(&first);
    let k=select(hit-1u,312u,hit==0u);
    let offset=vec2i(i32(k%25u),i32(k/25u))-12;
    saveField(output,vec4i(offset,i32(cost),0));
  }
}`;

const search = `
@group(0) @binding(0) var<storage,read> current:array<u32>;
@group(0) @binding(1) var<storage,read> previous:array<u32>;
@group(0) @binding(2) var<storage,read_write> field:array<vec4i>;
@group(0) @binding(3) var<uniform> extent:vec2u;
fn readCurrent(i:u32)->u32{return current[i];}
fn readPrevious(i:u32)->u32{return previous[i];}
fn saveField(i:u32,v:vec4i){field[i]=v;}
${blockSearch}
@compute @workgroup_size(256)
fn process(@builtin(workgroup_id) block:vec3u,@builtin(local_invocation_index) lane:u32){
  findMotion(block.xy,lane,extent,16u,12u);
}`;

// A full-chain pass needs only the winning displacement, packed into one
// word immediately after the pair of carried-offset and calm-color planes.
export function stableSearchPass(cells: number): Pass {
  return {
    group: true,
    count: cells * 256,
    args: [],
    extra: `
fn readCurrent(i:u32)->u32{return src[i];}
fn readPrevious(i:u32)->u32{return tmp[i];}
fn saveField(i:u32,v:vec4i){
  let start=5u*u32(dims().x*dims().y)+4u*(u32(params[3])/256u);
  tmp[start+i]=u32(v.x+12)+25u*u32(v.y+12);
}
${blockSearch}`,
    body: `
 let col=(u32(size.x)+15u)/16u;
 let k=i/256u;
 findMotion(vec2u(k%col,k/col),i%256u,vec2u(size),16u,12u);`,
  };
}

// A stalled search may finish after the GL fallback has committed the frame.
// Keep GL uploads outside the deadline so only the winning call can draw.
export async function stableVectors(request: MotionFieldRequest, deadline = 5000) {
  const generation = deviceGeneration;
  const result = await gpuDeadline(() => findVectors(request, generation), deadline);
  return generation === deviceGeneration ? result : null;
}

async function findVectors(
  request: MotionFieldRequest,
  generation: number,
): Promise<Int32Array | null> {
  const { width, height, current, previous, cellSize, searchRadius, mode, stride } = request;
  const length = width * height * 4;
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width <= 0 ||
    height <= 0 ||
    length > 32 * 1024 * 1024 ||
    current.byteLength !== length ||
    previous.byteLength !== length ||
    cellSize !== 16 ||
    (stride ?? cellSize) !== cellSize ||
    searchRadius !== 12 ||
    mode !== "LUMA"
  )
    return null;
  const ctx = await gpuDevice();
  if (!ctx || generation !== deviceGeneration) return null;
  const { device } = ctx;
  const across = Math.ceil(width / 16),
    down = Math.ceil(height / 16);
  if (Math.max(across, down) > device.limits.maxComputeWorkgroupsPerDimension) return null;
  const pipeline = await ctx.pipeline(search);
  if (generation !== deviceGeneration) return null;
  const bytes = across * down * 16;
  const buffers: GPUBuffer[] = [];
  function take(n: number, usage: number) {
    const buffer = ctx!.take(n, usage);
    buffers.push(buffer);
    return buffer;
  }
  let open = true,
    ok = false;
  device.pushErrorScope("validation");
  device.pushErrorScope("out-of-memory");
  try {
    const frames = [current, previous].map((pixels) => {
      const buffer = take(length, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST);
      device.queue.writeBuffer(buffer, 0, pixels.buffer as ArrayBuffer, pixels.byteOffset, length);
      return buffer;
    });
    const result = take(bytes, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC);
    const dimensions = take(8, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST);
    device.queue.writeBuffer(dimensions, 0, new Uint32Array([width, height]));
    const read = take(bytes, GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST);
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginComputePass();
    pass.setPipeline(pipeline);
    pass.setBindGroup(
      0,
      device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: [...frames, result, dimensions].map((buffer, binding) => ({
          binding,
          resource: { buffer },
        })),
      }),
    );
    pass.dispatchWorkgroups(across, down);
    pass.end();
    encoder.copyBufferToBuffer(result, 0, read, 0, bytes);
    device.queue.submit([encoder.finish()]);
    const memory = device.popErrorScope(),
      validation = device.popErrorScope();
    open = false;
    const [oom, invalid] = await Promise.all([memory, validation, mapResult(device, read)]);
    if (oom || invalid || generation !== deviceGeneration) return null;
    const vectors = new Int32Array(read.getMappedRange().slice(0));
    ok = true;
    return vectors;
  } finally {
    if (open) {
      void device.popErrorScope();
      void device.popErrorScope();
    }
    for (const b of buffers)
      if (ok) ctx.release(b);
      else b.destroy();
  }
}

function upload(request: MotionFieldRequest, vectors: Int32Array) {
  const context = getExistingGLCtx();
  if (!context) return;
  const { gl } = context;
  const cols = Math.ceil(request.width / 16),
    rows = Math.ceil(request.height / 16);
  const texture = ensureWholeTexture(gl, "motionSearch:field", cols, rows, "ivec4");
  gl.bindTexture(gl.TEXTURE_2D, texture.tex);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  try {
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, cols, rows, gl.RGBA_INTEGER, gl.INT, vectors);
  } finally {
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
  }
  return texture;
}

// Check the fixed integer kernel once per device. Exercise stationary,
// translated and clipped blocks without stalling a video frame for a
// second full-size search and field readback.
let verified: { generation: number; ticket: number; maxWidth: number } | undefined;
async function verify() {
  const context = await gpuDeadline(gpuDevice, 5000);
  if (!context || fallbackAdapter) return 0;
  const width = 53,
    height = 35;
  let seed = 42719;
  const previous = Uint8ClampedArray.from({ length: width * height * 4 }, (_, i) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return i % 4 === 3 ? 255 : seed >>> 24;
  });
  const current = previous.map((v, i) =>
    (i >> 2) % width < 16 ? v : previous[(i + 4 * (width * 2 + 3)) % previous.length],
  );
  const sample: MotionFieldRequest = {
    current,
    previous,
    width,
    height,
    cellSize: 16,
    searchRadius: 12,
    mode: "LUMA",
  };
  const actual = await stableVectors(sample);
  const gl = getExistingGLCtx()?.gl;
  if (!actual || !gl || gl.isContextLost()) return 0;
  const field = motionFieldTexture(sample);
  const expected = field && readMotion(field);
  if (!expected || expected.length !== actual.length || expected.some((v, i) => actual[i] !== v))
    return 0;
  // motionSearch repeats 32 columns at each end of the source texture.
  return gl.getParameter(gl.MAX_TEXTURE_SIZE) - 64;
}

type Cost = {
  reference: number[];
  trial: number[];
  use?: boolean;
  slow?: number;
};
const costs = new Map<string, Cost>();
// Ignore texture and buffer allocation on each backend's first moving frame.
const warmMedian = (times: number[]) => times.slice(1).sort((a, b) => a - b)[1];

type Run = (
  req: WorkerFilterRequest,
  offset: number,
  silent?: boolean,
  trial?: boolean,
) => Promise<WorkerFilterResult>;

// Alternate moving frames and time each complete draw, including readback.
// Replaying the filter would update the carried dots and held color twice.
export function withStableMotion(run: Run): Run {
  return async (req, offset, silent, trial) => {
    const index = req.chain.findIndex((e) => e.filterName === "Stable Dither");
    const { width, height } = req;
    if (
      index < 0 ||
      silent ||
      trial ||
      fallbackAdapter ||
      !req.webglAcceleration ||
      !req.isAnimating ||
      (req.chain[index].resolution ?? 1) !== 1 ||
      width * height < 65536 ||
      width * height > 8388608
    )
      return run(req, offset, silent, trial);
    const ticket = graphicsFrame();
    if (!verified || verified.generation !== deviceGeneration || verified.ticket !== ticket) {
      const next = { generation: deviceGeneration, ticket, maxWidth: 0 };
      verified = next;
      void verify()
        .then((maxWidth) => {
          next.maxWidth = maxWidth;
        })
        .catch(() => {});
    }
    if (width > verified.maxWidth) return run(req, offset, silent, trial);
    const key = [
      deviceGeneration,
      ticket,
      width,
      height,
      req.linearize,
      req.stepOutputs !== false,
      !!req.chain[index].previewSize,
      !!req.chain[index].options?.opticalFlow,
      ...req.chain.map((e) => e.filterName),
    ].join(":");
    let cost = costs.get(key);
    if (!cost) {
      if (costs.size >= 16) costs.delete(costs.keys().next().value!);
      cost = { reference: [], trial: [] };
      costs.set(key, cost);
    }
    if (cost.use === false) return run(req, offset, silent, trial);
    let measured: number[] | undefined;
    const choose: StableSearch = async (motion, draw) => {
      if (motion.width !== width || motion.height !== height) return draw();
      if (!cost.use && cost.reference.length === cost.trial.length) {
        measured = cost.reference;
        return draw();
      }
      let field;
      try {
        const vectors = await stableVectors(motion, 500);
        if (vectors && graphicsFrame() === ticket) field = upload(motion, vectors);
      } catch {
        // The normal GL search still has this frame's input.
      }
      checkGraphics(ticket);
      if (!field) {
        cost.use = false;
        return draw();
      }
      measured = cost.trial;
      return draw(field, true);
    };
    const chain = req.chain.slice();
    const entry = chain[index];
    chain[index] = { ...entry, options: { ...entry.options, [stableSearch]: choose } };
    const start = performance.now();
    const result = await run({ ...req, chain }, offset, silent, trial);
    if (measured) {
      const elapsed = performance.now() - start;
      if (cost.use) {
        // A quiet opening can hide how expensive a noisy shot is to
        // search. Require a sustained slowdown before sampling again.
        cost.slow = elapsed > 1.15 * warmMedian(cost.reference) ? (cost.slow ?? 0) + 1 : 0;
        if (cost.slow >= 5) costs.delete(key);
      } else {
        measured.push(elapsed);
        if (cost.trial.length >= 4)
          cost.use = warmMedian(cost.trial) < 0.95 * warmMedian(cost.reference);
      }
    }
    return result;
  };
}
