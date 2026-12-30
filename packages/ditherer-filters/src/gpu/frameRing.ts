import type { Stage, RenderPass } from "./device";
import { roundedMean } from "./roundedMean";
import { mosaicDelays } from "../filters/timeMosaic";
import { frameTurn, frameDepth, type RingEffect } from "../filters/frameRing";
import type { FilterOptionValues } from "../filters/types";
import type { WorkerFilterRequest } from "../workers/types";
import { afterDraw } from "./pending";

export const ringEffects = new Set<string>([
  "Slit Scan",
  "Time-warp Displacement",
  "POV Bands",
  "Time Median",
  "Time Mosaic",
  "Chronophotography",
] satisfies RingEffect[]);

const shader = `
@group(0) @binding(0) var<storage,read> src:array<u32>;
@group(0) @binding(1) var<storage,read_write> dst:array<u32>;
@group(0) @binding(2) var<storage,read> params:array<f32>;
@group(0) @binding(3) var<storage,read> past:array<u32>;
@group(0) @binding(4) var<storage,read> mean:array<f32>;
${roundedMean}
@compute @workgroup_size(256)
fn process(@builtin(global_invocation_id) global:vec3u){
 let i=global.x;
 let w=u32(params[0]);
 let h=u32(params[1]);
 if(i>=w*h){return;}
 let count=u32(params[4]);
 let depth=u32(params[5]);
 let newest=u32(params[6]);
 let mode=u32(params[7]);
 var distance=0u;
 if(mode==0u){
   let horizontal=params[8]>0.0;
   let slice=select(h-1u-i/w,i%w,horizontal);
   let length=select(h,w,horizontal);
   var along=f32(slice)/max(1.0,f32(length)-1.0);
   if(!horizontal){along=1.0-along;}
   var age=abs(along*2.0-1.0);
   if(params[10]==0.0){age=along;}
   if(params[10]==2.0){age=1.0-along;}
   if(params[9]>0.0){age=1.0-age;}
   distance=u32(floor(age*f32(count-1u)+0.5));
 } else if(mode==1u){
   let c=unpack4x8unorm(src[i]);
   var age=0.2126*c.r+0.7152*c.g+0.0722*c.b;
   if(params[8]==1.0){age=f32(i%w)/max(1.0,f32(w)-1.0);}
   if(params[8]==2.0){age=f32(i/w)/max(1.0,f32(h)-1.0);}
   if(params[9]>0.0){age=1.0-age;}
   distance=u32(floor(age*f32(count-1u)+0.5));
 } else if(mode==2u){
   let band=i/w/u32(params[8]);
   distance=min(count-1u,band*u32(params[9]));
 } else if(mode==3u){
   let size=u32(params[8]);
   let tile=i/w/size*u32(params[9])+(i%w)/size;
   distance=min(count-1u,u32(params[10u+tile]));
 } else if(mode==5u){
   let blend=u32(params[8]);
   let fade=u32(params[9]);
   let capture=params[10]>0.0;
   let isolate=params[11]>0.0;
   var bg=vec3f(0);
   if(isolate){
     // The reference uploads its floating point average to RGBA8.
     let value=vec3f(mean[4u*i],mean[4u*i+1u],mean[4u*i+2u]);
     bg=roundedMean(value);
   }
   var result=select(vec3f(0),vec3f(1),blend==2u);
   var total=0.0;
   for(var j=0u;j<count;j++){
     let slot=(newest+1u+depth-count+j)%depth;
     var value=src[i];
     if(slot!=newest||!capture){value=past[slot*w*h+i];}
     let c=unpack4x8unorm(value).rgb;
     let delta=abs(c-bg);
     if(isolate&&(delta.r+delta.g+delta.b)/3.0<15.0/255.0){continue;}
     if(blend==0u){result=max(result,c);}
     if(blend==2u){result=min(result,c);}
     if(blend==1u){
       let weight=select(select(1.0,f32(count-j),fade==2u),f32(j+1u),fade==1u);
       result+=weight*c;
       total+=weight;
     }
   }
   if(total>0.0){result/=total;}
   dst[i]=pack4x8unorm(vec4f(result,1));
   return;
 } else {
   // Independent channel medians. Insert into the active prefix until
   // all samples are sorted. Before the ring fills, slots are 0..count-1.
   var values:array<vec4f,9>;
   for(var n=0u;n<count;n++){
     var pixel=src[i];
     if(n!=newest){pixel=past[n*w*h+i];}
     var c=unpack4x8unorm(pixel);
     for(var j=0u;j<n;j++){
       let old=values[j];
       values[j]=min(c,old);
       c=max(c,old);
     }
     values[n]=c;
   }
   dst[i]=pack4x8unorm(values[count/2u]);
   return;
 }
 if(distance==0u){dst[i]=src[i];return;}
 let slot=(newest+depth-distance)%depth;
 dst[i]=past[slot*w*h+i];
}`;

type Turn = ReturnType<typeof frameTurn>;
type Cache = { device: GPUDevice; buffer: GPUBuffer; slots: WeakMap<ArrayBuffer, number> };
const programs = new WeakMap<GPUDevice, Promise<GPUComputePipeline>>();
const available = new WeakMap<Turn["ring"], Cache>();

// Only immutable snapshots from successful draws can be reused. The GPU
// buffer itself may disappear on a failed submission or adapter change.
function slices(turn: Turn, bytes: number): RenderPass {
  const { ring } = turn;
  return {
    bytes,
    async prepare(device, w, h) {
      const past = turn.read(true);
      if (!past) throw Error("Frame history unavailable");
      let program = programs.get(device);
      if (!program) {
        program = device.createComputePipelineAsync({
          layout: "auto",
          compute: { module: device.createShaderModule({ code: shader }), entryPoint: "process" },
        });
        programs.set(device, program);
      }
      const pipeline = await program;
      return (encoder, input, output, params, feedback) => {
        const reuse = available.get(ring);
        available.delete(ring);
        if (reuse && reuse.device !== device) reuse.buffer.destroy();
        const cache: Cache =
          reuse?.device === device
            ? reuse
            : {
                device,
                buffer: device.createBuffer({
                  size: bytes,
                  usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
                }),
                slots: new WeakMap(),
              };
        const release = (ok: boolean) => {
          if (!ok || !turn.active()) {
            cache.buffer.destroy();
            return;
          }
          available.get(ring)?.buffer.destroy();
          available.set(ring, cache);
          ring.glFrames = 0;
          ring.releaseGPU = () => {
            available.get(ring)?.buffer.destroy();
            available.delete(ring);
          };
        };
        try {
          // The old layer at this index is outside the current window.
          // Only upload layers which entered the window since the last draw.
          for (const { slot, pixels } of past) {
            if (cache.slots.get(pixels) === slot) continue;
            device.queue.writeBuffer(cache.buffer, slot * w * h * 4, pixels);
            cache.slots.set(pixels, slot);
          }
          const job = encoder.beginComputePass();
          job.setPipeline(pipeline);
          job.setBindGroup(
            0,
            device.createBindGroup({
              layout: pipeline.getBindGroupLayout(0),
              entries: [input, output, params, cache.buffer, feedback].map((buffer, binding) => ({
                binding,
                resource: { buffer },
              })),
            }),
          );
          job.dispatchWorkgroups(Math.ceil((w * h) / 256));
          job.end();
          return release;
        } catch (error) {
          release(false);
          throw error;
        }
      };
    },
  };
}

export function ringPass(
  req: WorkerFilterRequest,
  index: number,
  o: FilterOptionValues,
): Stage | null {
  const entry = req.chain[index];
  const { width: w, height: h } = req;
  const kind = entry.filterName as RingEffect;
  let depth = 0,
    interval = 1;
  let mean: ArrayBuffer | undefined;
  const params: number[] = [];
  if (kind === "Slit Scan") {
    depth = frameDepth(kind, w, h, Number(o.depth));
    params.push(
      0,
      +(o.direction === "HORIZONTAL"),
      +!!o.reverse,
      o.scanLine === "LEFT" ? 0 : o.scanLine === "RIGHT" ? 2 : 1,
    );
  } else if (kind === "Time-warp Displacement") {
    depth = frameDepth(kind, w, h, Number(o.depth));
    params.push(
      1,
      o.source === "X" ? 1 : o.source === "Y" ? 2 : 0,
      +(o.direction === "BRIGHT_OLDEST"),
    );
  } else if (kind === "POV Bands") {
    const bands = Math.max(2, Math.round(Number(o.bands)));
    const perBand = Math.max(1, Math.round(Number(o.framesPerBand)));
    if (!(bands <= 20 && perBand <= 10)) return null;
    depth = frameDepth(kind, w, h, bands * perBand);
    params.push(2, Math.ceil(h / bands), perBand);
  } else if (kind === "Time Mosaic") {
    depth = Number(o.maxDelay);
    const size = Number(o.tileSize);
    if (
      o.behavior !== "DELAY_MAP" ||
      !Number.isInteger(size) ||
      size < 8 ||
      size > 64 ||
      depth > 30
    )
      return null;
    const cols = Math.ceil(w / size),
      rows = Math.ceil(h / size);
    if (cols * rows > 262144) return null;
    params.push(3, size, cols);
    for (const age of mosaicDelays(cols, rows, String(o.pattern), depth)) params.push(age);
  } else if (kind === "Time Median") {
    depth = Math.min(9, Math.max(3, Math.round(Number(o.windowSize))));
    params.push(4);
  } else if (kind === "Chronophotography") {
    depth = Math.min(16, Math.max(2, Math.round(Number(o.exposures))));
    interval = Math.max(1, Math.round(Number(o.interval)));
    if (!(interval <= 10)) return null;
    const ema = req.emaMaps[entry.id];
    if (o.isolateSubject && ema?.byteLength === w * h * 16) mean = ema;
    params.push(
      5,
      o.blendMode === "AVERAGE" ? 1 : o.blendMode === "DARKEN" ? 2 : 0,
      o.fadeMode === "TAIL" ? 1 : o.fadeMode === "HEAD" ? 2 : 0,
    );
  }
  const bytes = 4 * w * h * depth;
  if (!Number.isInteger(depth) || depth < 2 || depth > 200 || bytes > 128 * 1024 * 1024)
    return null;
  const turn = frameTurn(
    kind,
    w,
    h,
    depth,
    req.frameIndex,
    entry.place ?? index,
    interval,
    entry.id,
  );
  if (kind === "Chronophotography") params.push(+turn.capture, +!!mean);
  const args = [turn.count, depth, turn.newest, ...params];
  const pass =
    turn.count === 1 && turn.capture && !mean
      ? { args: [], prepare: true, body: "dst[i]=src[i];" }
      : { args, body: "", render: slices(turn, bytes) };
  const stage: Stage = { index, captureInput: true, passes: [pass] };
  if (kind === "Time Mosaic") {
    // The alternative motion-based mode consumes this previous input.
    stage.history = {
      id: entry.id,
      needsInput: true,
      inputOnly: true,
      input: undefined,
      output: undefined,
    };
  }
  if (kind === "Chronophotography") {
    stage.average = true;
    if (mean) stage.uploads = [mean];
  }
  return afterDraw(stage, (frames) => {
    const source = index ? frames[index - 1] : req.imageData;
    turn.commit(turn.capture ? source.slice(0) : source);
  });
}
