import { gpuDevice } from "../gpu/device";
import type { ColorOperation } from "../filters/types";

// Fixed WGSL only. Each opcode operates on one packed RGBA8 pixel.
const code = `
@group(0) @binding(0) var<storage,read_write> pixels: array<u32>;
@group(0) @binding(1) var<storage,read> ops: array<u32>;
@compute @workgroup_size(256)
fn process(@builtin(global_invocation_id) id:vec3u) {
  let i=id.x;
  if(i>=ops[0]){return;}
  var c=pixels[i];
  for(var k=1u;k<arrayLength(&ops);k++){
    let op=ops[k];
    if(op==0x1000000u) {
      let y=((c&255u)+((c>>8u)&255u)+((c>>16u)&255u)+1u)/3u;
      c=(c&0xff000000u)|(y*65793u);
    }else if(op>=0x2000000u){
      let band=bitcast<f32>(op);
      let rgb=vec3u(c,c>>8u,c>>16u)&vec3u(255u);
      let level=floor(vec3f(rgb)/band+vec3f(0.5));
      let q=vec3u(floor(level*band+vec3f(0.5)));
      c=(c&0xff000000u)|q.r|(q.g<<8u)|(q.b<<16u);
    }else{ c=c^op; }
    if(arrayLength(&pixels)>ops[0]){pixels[(k-1u)*ops[0]+i]=c;}
  }
  if(arrayLength(&pixels)==ops[0]){pixels[i]=c;}
}`;

export const validPosterizeLevels = (levels: number) =>
  Number.isInteger(levels) && levels >= 2 && levels <= 256;

export async function computeColor(
  input: ArrayBuffer,
  operations: (ColorOperation | undefined)[],
  stepOutputs: boolean,
) {
  const words = new Uint32Array(operations.length + 1);
  words[0] = input.byteLength / 4;
  for (const [i, op] of operations.entries()) {
    if (op?.kind === "invert")
      words[i + 1] = (op.red ? 255 : 0) | (op.green ? 65280 : 0) | (op.blue ? 16711680 : 0);
    else if (op?.kind === "gray") words[i + 1] = 0x1000000;
    else if (op?.kind === "posterize" && validPosterizeLevels(op.levels))
      // Match WebGL's single-precision band width, including half-byte ties.
      new Float32Array(words.buffer)[i + 1] = 255 / (op.levels - 1);
    else return null;
  }
  const ctx = await gpuDevice();
  if (!ctx) return null;
  const { device } = ctx;
  const pipeline = await ctx.pipeline(code);
  const size = input.byteLength * (stepOutputs ? operations.length : 1),
    groups = Math.ceil(input.byteLength / 1024);
  if (
    groups > device.limits.maxComputeWorkgroupsPerDimension ||
    size > device.limits.maxStorageBufferBindingSize
  )
    return null;
  const buffers: GPUBuffer[] = [];
  function allocate(size: number, usage: number) {
    const buffer = ctx!.take(size, usage);
    buffers.push(buffer);
    return buffer;
  }
  // Validation failures can otherwise yield a successfully mapped, zero-filled buffer.
  device.pushErrorScope("validation");
  device.pushErrorScope("out-of-memory");
  let scopesOpen = true,
    valid = false;
  try {
    const storage = allocate(
      size,
      GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST,
    );
    const ops = allocate(words.byteLength, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST);
    const result = allocate(size, GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ);
    device.queue.writeBuffer(storage, 0, input);
    device.queue.writeBuffer(ops, 0, words);
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginComputePass();
    pass.setPipeline(pipeline);
    pass.setBindGroup(
      0,
      device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: [storage, ops].map((buffer, binding) => ({ binding, resource: { buffer } })),
      }),
    );
    pass.dispatchWorkgroups(groups);
    pass.end();
    encoder.copyBufferToBuffer(storage, 0, result, 0, size);
    device.queue.submit([encoder.finish()]);
    // Pop both scopes before yielding so overlapping requests stay independent.
    const memory = device.popErrorScope();
    const validation = device.popErrorScope();
    scopesOpen = false;
    const [oom, invalid] = await Promise.all([
      memory,
      validation,
      result.mapAsync(GPUMapMode.READ),
    ]);
    if (oom || invalid) return null;
    valid = true;
    const mapped = result.getMappedRange();
    return Array.from({ length: stepOutputs ? operations.length : 1 }, (_, i) =>
      mapped.slice(i * input.byteLength, (i + 1) * input.byteLength),
    );
  } finally {
    if (scopesOpen) {
      void device.popErrorScope();
      void device.popErrorScope();
    }
    for (const buffer of buffers)
      if (valid) ctx.release(buffer);
      else buffer.destroy();
  }
}
