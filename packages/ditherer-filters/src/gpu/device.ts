import { halfShader } from "./half";
import type { GPUAttempt } from "../workers/timing";
import { FrameCache, type FrameHistory } from "./history";
import { borrowSurface, releaseSurface, surfaceShaders } from "./surface";
// Bounded per-worker cache. Checked-out buffers are never shared with another request.
export class ComputeDevice {
  private free: GPUBuffer[] = [];
  readonly history = new FrameCache();
  private retained = 0;
  private pipelines = new Map<string, Promise<GPUComputePipeline>>();
  constructor(readonly device: GPUDevice) {}
  pipeline(code: string) {
    let p = this.pipelines.get(code);
    if (!p) {
      if (this.pipelines.size >= 64) this.pipelines.delete(this.pipelines.keys().next().value!);
      p = this.device.createComputePipelineAsync({
        layout: "auto",
        compute: { module: this.device.createShaderModule({ code }), entryPoint: "process" },
      });
      this.pipelines.set(code, p);
    }
    return p;
  }
  take(size: number, usage: number) {
    const index = this.free.findIndex((b) => b.size === size && b.usage === usage);
    if (index < 0) return this.device.createBuffer({ size, usage });
    this.retained -= size;
    return this.free.splice(index, 1)[0];
  }
  release(buffer: GPUBuffer) {
    if (buffer.mapState !== "unmapped") buffer.unmap();
    if (buffer.size > 64 * 1024 * 1024) {
      buffer.destroy();
      return;
    }
    this.free.push(buffer);
    this.retained += buffer.size;
    while (this.retained > 96 * 1024 * 1024 || this.free.length > 48) {
      const first = this.free.shift()!;
      this.retained -= first.size;
      first.destroy();
    }
  }
}
// A replacement adapter must earn its own timing and pixel decisions.
export let deviceGeneration = 0;
export let fallbackAdapter = false;
export let gpuUnavailable: "adapter" | "device" | "timeout" | undefined;
let active: Promise<ComputeDevice | null> | undefined;
export function gpuDevice() {
  if (active) return active;
  const generation = deviceGeneration;
  let failure: "adapter" | "device" = "adapter";
  active = (async () => {
    const adapter = await navigator.gpu?.requestAdapter();
    if (!adapter || generation !== deviceGeneration) return null;
    failure = "device";
    const device = await adapter.requestDevice();
    if (generation !== deviceGeneration) {
      device.destroy();
      return null;
    }
    fallbackAdapter = adapter.info?.isFallbackAdapter === true;
    device.lost.then(() => {
      if (generation !== deviceGeneration) return;
      fallbackAdapter = false;
      deviceGeneration++;
      active = undefined;
    });
    return new ComputeDevice(device);
  })()
    .catch(() => null)
    .then((context) => {
      // A browser can expose navigator.gpu but refuse to grant an adapter.
      if (!context && generation === deviceGeneration) gpuUnavailable = failure;
      return context;
    });
  return active;
}

// A driver can stop answering without emitting a loss event. Retire only
// the stalled device in this worker. Stale requests cannot affect its successor.
export async function gpuDeadline<T>(run: () => Promise<T>, ms: number): Promise<T | null> {
  if (gpuUnavailable) return null;
  const generation = deviceGeneration;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<null>((resolve) => {
    timer = setTimeout(() => {
      if (generation === deviceGeneration) {
        gpuUnavailable = "timeout";
        fallbackAdapter = false;
        deviceGeneration++;
        void active?.then((ctx) => ctx?.device.destroy()).catch(() => {});
        active = Promise.resolve(null);
      }
      resolve(null);
    }, ms);
  });
  try {
    return await Promise.race([run(), limit]);
  } finally {
    clearTimeout(timer);
  }
}
/**
 * Map a readback buffer. Firefox only notices finished GPU work every 100 ms
 * or on the next submission, so even a 4-byte read waits that long. Empty
 * submissions make it look sooner. Other browsers report completion directly.
 */
export async function mapResult(device: GPUDevice, buffer: GPUBuffer) {
  const mapped = buffer.mapAsync(GPUMapMode.READ);
  // Chrome and Safari say "like Gecko", without a version.
  if (!/\bGecko\/\d/.test(navigator.userAgent)) return mapped;
  const timer = setInterval(() => device.queue.submit([]), 2);
  try {
    await mapped;
  } finally {
    clearInterval(timer);
  }
}
// Texture passes share the command buffer with the compute pipeline. Compile
// before encoding, then lease resources only until the submission completes.
type EncodeRender = (
  encoder: GPUCommandEncoder,
  input: GPUBuffer,
  output: GPUBuffer,
  params: GPUBuffer,
  feedback: GPUBuffer,
) => (ok: boolean) => void;
export type RenderPass = {
  bytes: number;
  prepare(device: GPUDevice, width: number, height: number, args: number[]): Promise<EncodeRender>;
};
export type Pass = {
  /** Resolve data-dependent uniforms from the completed stage input before dispatch. */
  inputArgs?(
    imageData: ArrayBuffer,
    width: number,
    height: number,
    args: number[],
  ): number[] | null;
  body: string;
  args: number[];
  scratch?: number;
  /** Back tmp with atomics for deterministic scatter writes. Initialize all cells before reuse. */
  atomicScratch?: boolean;
  count?: number;
  /** Synchronized 256-lane groups. count is total invocations, default one group. The body handles its bounds. */
  group?: boolean;
  prepare?: boolean;
  over?: "input" | "branch";
  /** May call uncertain() to reject ambiguous pixels at a hard boundary. */
  guard?: boolean | "drift";
  /** Match a floating-point shader writing directly to a normalized RGBA8 target. */
  native?: boolean;
  /** Provide asHalf() for passes using intermediate RGBA16F targets. */
  half?: boolean;
  extra?: string;
  render?: RenderPass;
};
export type Stage = {
  passes: Pass[];
  index: number;
  prefix?: boolean;
  history?: FrameHistory;
  /** Transient storage immediately after the committed frame in tmp. */
  feedbackScratch?: number;
  delay?: number;
  hold?: number;
  captureInput?: boolean;
  average?: boolean;
  frozen?: boolean;
  /** Contiguous read-only planes, such as a float motion average and a frozen frame. */
  uploads?: ArrayBuffer[];
  /** A pair of private state buffers follows any history and uploads. Only the
   * completed write buffer travels home, alongside any previews. */
  snapshot?: { bytes: number; scratch: number; previous?: ArrayBuffer; next?: ArrayBuffer };
  save?: boolean;
  from?: number;
  preview?: { width: number; height: number };
};
const header = `
@group(0) @binding(0) var<storage,read> src:array<u32>;
@group(0) @binding(1) var<storage,read_write> dst:array<u32>;
@group(0) @binding(2) var<storage,read> params:array<f32>;
fn arg(i:u32)->f32{return params[i+4u];}
fn triple(i:u32)->vec3f{return vec3f(arg(i),arg(i+1u),arg(i+2u));}
fn dims()->vec2i{return vec2i(i32(params[0]),i32(params[1]));}
fn indexAt(q:vec2i)->u32{let p=clamp(q,vec2i(0),dims()-1);return u32(p.y*dims().x+p.x);}
fn sampleAt(q:vec2i)->vec4f{return unpack4x8unorm(src[indexAt(q)]);}
fn interpolate(p:vec2i,f:vec2f)->vec4f{
 return mix(mix(sampleAt(p),sampleAt(p+vec2i(1,0)),f.x),mix(sampleAt(p+vec2i(0,1)),sampleAt(p+1),f.x),f.y);
}
fn interpolateAt(q:vec2f)->vec4f{
 return interpolate(vec2i(floor(q)),fract(q));
}
// Match normalized RGBA8 linear texture reads on ANGLE Metal. The weights
// carry eight fractional bits and each resulting byte carries four.
fn filtered(v:vec4f)->vec4f{return round(v*4080.0)/4080.0;}
fn bilinear(q:vec2f)->vec4f{
 return filtered(interpolate(vec2i(floor(q)),round(fract(q)*256.0)/256.0));
}
fn light(c:vec3f)->vec3f{return select(c/12.92,pow(max((c+0.055)/1.055,vec3f(0)),vec3f(2.4)),c>=vec3f(0.04045));}
fn screen(c:vec3f)->vec3f{return select(c*12.92,1.055*pow(max(c,vec3f(0)),vec3f(1.0/2.4))-0.055,c>=vec3f(0.0031308));}
fn working(c:vec3f)->vec3f{if(params[2]>0.0){return light(c);}return c;}
fn shown(c:vec3f)->vec3f{if(params[2]>0.0){return screen(c);}return c;}
fn lum(c:vec3f)->f32{return dot(c,vec3f(0.2126,0.7152,0.0722));}
fn rounded(c:vec3f)->vec3f{return floor(clamp(c,vec3f(0),vec3f(1))*255.0+0.5)/255.0;}
`;
const atomicScratch = `
@group(0) @binding(3) var<storage,read_write> tmp:array<atomic<u32>>;
`;
const scratchHeader = `
@group(0) @binding(3) var<storage,read_write> tmp:array<u32>;
fn storeFloat(i:u32,v:vec4f){tmp[2u*i]=pack2x16float(v.xy);tmp[2u*i+1u]=pack2x16float(v.zw);}
fn getFloat(i:u32)->vec4f{return vec4f(unpack2x16float(tmp[2u*i]),unpack2x16float(tmp[2u*i+1u]));}
`;
function shader(pass: Pass) {
  return (
    header +
    (pass.atomicScratch ? atomicScratch : scratchHeader) +
    (pass.guard
      ? `@group(0) @binding(4) var<storage, read_write> rejected: atomic<u32>;
fn uncertain() { atomicOr(&rejected, 1u); }
`
      : "") +
    (pass.half ? halfShader() : "") +
    (pass.extra ?? "") +
    `
 @compute @workgroup_size(256)
 fn process(@builtin(global_invocation_id) global:vec3u){
  let i=global.x;
  let size=dims();let res=vec2f(size);
  ${
    pass.group
      ? ""
      : `if(i>=u32(params[3])){return;}
  let p=vec2i(i32(i)%size.x,i32(i)/size.x);
  let pos=vec2f(p)+0.5;
  let input=unpack4x8unorm(src[i]);
  var c=input.rgb;var alpha=input.a;`
  }
  // All bindings are present even on kernels without scratch or output.
  if(params[3]<0.0){dst[i]=${pass.atomicScratch ? "atomicLoad(&tmp[i])" : "tmp[i]"}+src[i];}
  ${pass.body}
  ${pass.prepare || pass.group ? "" : pass.native ? "dst[i]=pack4x8unorm(vec4f(c,alpha));" : "dst[i]=pack4x8unorm(vec4f(rounded(c),alpha));"}
 }`
  );
}
// Read only a thumbnail back to the page. The source stays full size for
// later filters. Coordinates match drawImage at pixel centers.
const thumbnail = shader({
  args: [],
  prepare: true,
  body: `
  let extent=vec2i(i32(arg(0)),i32(arg(1)));
  let point=vec2i(i32(i)%extent.x,i32(i)/extent.x);
  // Match canvas four-bit weights. It steps across a scanline at high
  // precision but maps each row center through the float inverse scale.
  let x=((point.x*2+1)*size.x*8-i32(arg(2)))/extent.x;
  let y=i32((f32(point.y)+0.5)*16.0*arg(3));
  let q=vec2i(x,y)-8;
  let v=interpolate(q/16,vec2f(q%vec2i(16))/16.0);
  dst[i]=pack4x8unorm(v);`,
});
export async function execute(
  stages: Stage[],
  imageData: ArrayBuffer,
  width: number,
  height: number,
  linear: boolean,
  steps: boolean,
  bitmap?: ImageBitmap,
  // A stand-alone analysis pass can return a smaller field in place of RGBA.
  captureBytes = width * height * 4,
  attempt?: GPUAttempt,
) {
  const context = await gpuDevice();
  if (!context) {
    if (attempt) attempt.reason = gpuUnavailable ?? "device";
    return null;
  }
  const { device } = context;
  const passes = stages.flatMap((stage) => stage.passes);
  const textureBytes = passes.reduce((sum, p) => sum + (p.render?.bytes ?? 0), 0);
  const size = width * height * 4;
  if (
    captureBytes !== size &&
    (bitmap ||
      stages.length !== 1 ||
      steps ||
      stages[0].preview ||
      (stages[0].history && !stages[0].history.inputOnly) ||
      !Number.isSafeInteger(captureBytes) ||
      captureBytes <= 0 ||
      captureBytes % 4 ||
      captureBytes > size)
  )
    return null;
  const uploads = stages.map((s) => s.uploads?.reduce((sum, b) => sum + b.byteLength, 0) ?? 0);
  const historyBytes = stages.map(({ history }) =>
    history ? (history.needsInput && !history.inputOnly ? size * 2 : size) : 0,
  );
  const prefixBytes = historyBytes.map((bytes, i) => bytes + uploads[i]);
  const feedbackBytes = stages.map(
    ({ snapshot, feedbackScratch = 0 }, i) =>
      prefixBytes[i] + feedbackScratch + (snapshot ? 2 * snapshot.bytes + snapshot.scratch : 0),
  );
  if (
    bitmap &&
    (steps ||
      stages.some(
        (s) => s.history || s.average || s.hold || s.captureInput || s.uploads || s.snapshot,
      ) ||
      bitmap.width !== width ||
      bitmap.height !== height ||
      Math.max(width, height) > device.limits.maxTextureDimension2D ||
      size > 32 * 1024 * 1024)
  )
    return null;
  const scratch = Math.max(4, ...passes.map((pass) => pass.scratch ?? 0));
  // Materialize only the final picture, requested steps and the exact
  // boundaries needed to restore temporal state if this worker is lost.
  const captures = new Map<number, number>();
  if (!bitmap)
    for (const [s, stage] of stages.entries()) {
      const next = stages[s + 1];
      if (
        steps ||
        s === stages.length - 1 ||
        (stage.history && !stage.history.inputOnly) ||
        next?.history?.needsInput ||
        next?.average ||
        next?.hold ||
        next?.captureInput
      )
        captures.set(stage.index, captures.size * captureBytes);
    }
  const composites = passes.some((p) => p.over);
  const branches = stages.some((s) => s.from !== undefined);
  const planes =
    (bitmap ? 4 : 2) + Number(composites) + Number(branches) + stages.filter((s) => s.save).length;
  const guarded = !!bitmap || passes.some((pass) => pass.guard);
  const frameBytes = captureBytes * captures.size;
  const previewStart = frameBytes + (guarded ? 4 : 0);
  let outputSize = previewStart,
    thumbnailSize = 0;
  for (const { preview } of stages)
    if (preview) {
      const bytes = 4 * preview.width * preview.height;
      outputSize += bytes;
      thumbnailSize = Math.max(thumbnailSize, bytes);
    }
  const stateStart = outputSize;
  for (const { snapshot, history } of stages) {
    if (!snapshot) continue;
    if (
      (history && !history.inputOnly) ||
      (snapshot.previous && snapshot.previous.byteLength !== snapshot.bytes)
    )
      return null;
    outputSize += snapshot.bytes;
  }
  if (
    Math.max(scratch, size, ...feedbackBytes) > device.limits.maxStorageBufferBindingSize ||
    frameBytes + (outputSize - stateStart) > 64 * 1024 * 1024 ||
    !Number.isSafeInteger(textureBytes) ||
    textureBytes < 0 ||
    (textureBytes > 0 && Math.max(width, height) > device.limits.maxTextureDimension2D) ||
    textureBytes +
      scratch +
      planes * size +
      feedbackBytes.reduce((sum, bytes) => sum + bytes, 0) +
      outputSize +
      thumbnailSize >
      256 * 1024 * 1024 ||
    passes.some(
      (pass) =>
        (pass.count ?? (pass.group ? 256 : width * height)) >
        device.limits.maxComputeWorkgroupsPerDimension * 256,
    )
  )
    return null;
  const compiled = new Map<Pass, Promise<GPUComputePipeline>>();
  const pipelines = await Promise.all(
    passes.map((pass) => {
      if (pass.render) return pass.render.prepare(device, width, height, pass.args);
      let pipeline = compiled.get(pass);
      if (!pipeline) {
        pipeline = context.pipeline(shader(pass));
        compiled.set(pass, pipeline);
      }
      return pipeline;
    }),
  );
  const downsample = thumbnailSize ? await context.pipeline(thumbnail) : null;
  const surfacePipelines = bitmap
    ? await Promise.all(surfaceShaders(width).map((code) => context.pipeline(code)))
    : [];
  let surface: ReturnType<typeof borrowSurface> | undefined;
  const buffers: GPUBuffer[] = [];
  const releaseTextures: ((ok: boolean) => void)[] = [];
  function take(
    n: number,
    usage = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC,
  ) {
    const buffer = context!.take(n, usage);
    buffers.push(buffer);
    return buffer;
  }
  device.pushErrorScope("validation");
  device.pushErrorScope("out-of-memory");
  let open = true,
    ok = false;
  try {
    let a = take(size),
      b = take(size);
    const aux = take(scratch),
      result = take(outputSize, GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST);
    const held = new Map<number, GPUBuffer>();
    const below = branches ? take(size) : null;
    let composite = composites ? take(size) : null;
    const small = thumbnailSize ? take(thumbnailSize) : null;
    let offset = previewStart,
      stateOffset = stateStart;
    const encoder = device.createCommandEncoder();
    const flag = guarded ? take(4) : null;
    if (flag) encoder.clearBuffer(flag);
    if (bitmap && flag) {
      surface = borrowSurface(device, width, height);
      surface.read(encoder, surfacePipelines[0], bitmap, a, flag);
    } else device.queue.writeBuffer(a, 0, imageData);
    const staged = new Map<Stage, GPUBuffer>();
    // An iterative stage may issue the same compute pass repeatedly on
    // evolving scratch data. Reuse its bindings while the inputs, output
    // and scratch stay fixed. Texture passes always encode their own work.
    const bindings = compiled.size < passes.length ? new Map<Pass, GPUBindGroup>() : undefined;
    function dispatch(
      pipeline: GPUComputePipeline | EncodeRender,
      source: GPUBuffer,
      target: GPUBuffer,
      count: number,
      settings: number[],
      guard = false,
      scratchBuffer = aux,
      pass?: Pass,
    ) {
      let group = pass && bindings?.get(pass);
      if (typeof pipeline === "function" || !group) {
        const values = new Float32Array([width, height, +linear, count, ...settings]);
        const args = take(values.byteLength);
        device.queue.writeBuffer(args, 0, values);
        if (typeof pipeline === "function") {
          releaseTextures.push(pipeline(encoder, source, target, args, scratchBuffer));
          return;
        }
        group = device.createBindGroup({
          layout: pipeline.getBindGroupLayout(0),
          entries: [source, target, args, scratchBuffer, ...(guard && flag ? [flag] : [])].map(
            (buffer, binding) => ({ binding, resource: { buffer } }),
          ),
        });
        if (pass) bindings?.set(pass, group);
      }
      const job = encoder.beginComputePass();
      job.setPipeline(pipeline);
      job.setBindGroup(0, group);
      job.dispatchWorkgroups(Math.ceil(count / 256));
      job.end();
    }
    let n = 0;
    for (const [s, stage] of stages.entries()) {
      if (stage.save) {
        const snapshot = take(size);
        encoder.copyBufferToBuffer(a, 0, snapshot, 0, size);
        held.set(stage.index, snapshot);
      }
      if (stage.from !== undefined && below) {
        encoder.copyBufferToBuffer(a, 0, below, 0, size);
        if (stage.from !== stage.index)
          encoder.copyBufferToBuffer(held.get(stage.from)!, 0, a, 0, size);
      }
      const history = stage.history;
      let feedback = aux;
      if (feedbackBytes[s]) {
        const bytes = feedbackBytes[s];
        const cached =
          history && !history.inputOnly && !stage.uploads
            ? context.history.borrow(history, bytes)
            : undefined;
        if (cached) {
          buffers.push(cached);
          feedback = cached;
        } else {
          feedback = take(bytes);
          if (history?.needsInput && history.input)
            device.queue.writeBuffer(feedback, 0, history.input);
          if (history?.output)
            device.queue.writeBuffer(feedback, history.needsInput ? size : 0, history.output);
          let cursor = historyBytes[s];
          for (const buffer of stage.uploads ?? []) {
            device.queue.writeBuffer(feedback, cursor, buffer);
            cursor += buffer.byteLength;
          }
          if (stage.snapshot?.previous)
            device.queue.writeBuffer(feedback, cursor, stage.snapshot.previous);
        }
      }
      bindings?.clear();
      for (const pass of stage.passes) {
        if (pass.over && composite) {
          dispatch(
            pipelines[n++],
            b,
            composite,
            width * height,
            pass.args,
            false,
            pass.over === "input" ? a : below!,
          );
          [b, composite] = [composite, b];
          bindings?.clear();
        } else
          dispatch(
            pipelines[n++],
            a,
            b,
            pass.count ?? (pass.group ? 256 : width * height),
            pass.args,
            !!pass.guard,
            feedback,
            pass,
          );
      }
      if (stage.snapshot) {
        const { bytes } = stage.snapshot;
        encoder.copyBufferToBuffer(feedback, prefixBytes[s] + bytes, result, stateOffset, bytes);
        stateOffset += bytes;
      }
      if (stage.preview && small && downsample) {
        const { width: w, height: h } = stage.preview;
        // At an exact horizontal tie the canvas inverse scale can round
        // down. Subtract one numerator unit to affect only those ties.
        const bias = Math.fround(1 / Math.fround(w / width)) < width / w ? 1 : 0;
        const dy = Math.fround(1 / Math.fround(h / height));
        dispatch(downsample, b, small, w * h, [w, h, bias, dy]);
        encoder.copyBufferToBuffer(small, 0, result, offset, 4 * w * h);
        offset += 4 * w * h;
      }
      // A frame with extra uploads cannot borrow this block on reuse.
      if (history && !history.inputOnly && !stage.uploads && feedback.size <= 32 * 1024 * 1024) {
        if (history.needsInput) encoder.copyBufferToBuffer(a, 0, feedback, 0, size);
        encoder.copyBufferToBuffer(b, 0, feedback, history.needsInput ? size : 0, size);
        staged.set(stage, feedback);
      }
      if (surface && s === stages.length - 1) surface.write(encoder, surfacePipelines[1], b);
      const capture = captures.get(stage.index);
      if (capture !== undefined) encoder.copyBufferToBuffer(b, 0, result, capture, captureBytes);
      if (!stages[s + 1]?.prefix) [a, b] = [b, a];
    }
    if (flag) encoder.copyBufferToBuffer(flag, 0, result, frameBytes, 4);
    device.queue.submit([encoder.finish()]);
    const mem = device.popErrorScope(),
      err = device.popErrorScope();
    open = false;
    const [oom, invalid] = await Promise.all([mem, err, mapResult(device, result)]);
    if (oom || invalid) throw Error(oom?.message ?? invalid?.message);
    const mapped = result.getMappedRange();
    ok = true;
    if (flag && new Uint32Array(mapped, frameBytes, 1)[0] !== 0) {
      // Guards share one flag. Only attribute a rejection to color drift
      // when there is no other possible source, including bitmap alpha.
      if (attempt)
        attempt.reason =
          !bitmap && passes.every((pass) => !pass.guard || pass.guard === "drift")
            ? "drift"
            : "quality";
      return null;
    }
    const frames: ArrayBuffer[] = [];
    for (const [index, start] of captures)
      frames[index] = mapped.slice(start, start + captureBytes);
    for (const [{ history, index }, buffer] of staged) {
      const input = history!.needsInput ? (index === 0 ? imageData : frames[index - 1]) : undefined;
      if (context.history.save(history!.id, buffer, frames[index], input))
        buffers.splice(buffers.indexOf(buffer), 1);
    }
    const previews = new Map<number, ArrayBuffer>();
    offset = previewStart;
    for (const { index, preview } of stages)
      if (preview) {
        const end = offset + 4 * preview.width * preview.height;
        previews.set(index, mapped.slice(offset, end));
        offset = end;
      }
    for (const { snapshot } of stages) {
      if (!snapshot) continue;
      snapshot.next = mapped.slice(offset, offset + snapshot.bytes);
      offset += snapshot.bytes;
    }
    const output = surface?.canvas.transferToImageBitmap();
    return { frames, previews, output };
  } finally {
    if (open) {
      void device.popErrorScope();
      void device.popErrorScope();
    }
    if (surface) releaseSurface(surface, ok);
    for (const release of releaseTextures) release(ok);
    for (const b of buffers)
      if (ok) context.release(b);
      else b.destroy();
  }
}
