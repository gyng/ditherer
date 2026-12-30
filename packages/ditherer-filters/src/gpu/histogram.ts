import { gpuDevice, mapResult } from "./device";

// Exact RGBA histogram. Zero means unoccupied because fully transparent
// pixels don't contribute. A saturated bucket falls back to the CPU sort.
const bins = 65536;
const shader = `
@group(0) @binding(0) var<storage,read> pixels:array<u32>;
@group(0) @binding(1) var<storage,read_write> bins:array<atomic<u32>>;
@compute @workgroup_size(256)
fn process(@builtin(global_invocation_id) id:vec3u){
 if(id.x>=arrayLength(&pixels)){return;}
 let rgba=pixels[id.x];
 if(rgba>>24u==0u){return;}
 let color=(rgba<<24u)|((rgba&65280u)<<8u)|((rgba>>8u)&65280u)|(rgba>>24u);
 let hash=(color*2654435761u)>>16u;
 for(var probe=0u;probe<64u;probe++){
  let key=2u*((hash+probe)&65535u);
  let found=atomicCompareExchangeWeak(&bins[key],0u,color);
  if(found.exchanged||found.old_value==color){atomicAdd(&bins[key+1u],1u);return;}
  if(found.old_value==0u){break;}
 }
 atomicStore(&bins[131072u],1u);
}`;
export async function histogram(data: Uint8ClampedArray) {
  if (!data.length || data.byteLength % 4 || data.byteLength > 64 * 1024 * 1024) return null;
  const ctx = await gpuDevice();
  if (!ctx) return null;
  const { device } = ctx;
  const groups = Math.ceil(data.byteLength / 1024);
  if (groups > device.limits.maxComputeWorkgroupsPerDimension) return null;
  const pipeline = await ctx.pipeline(shader);
  const size = (2 * bins + 1) * 4;
  const buffers: GPUBuffer[] = [];
  function take(n: number, usage: number) {
    const b = ctx!.take(n, usage);
    buffers.push(b);
    return b;
  }
  let success = false,
    open = true;
  device.pushErrorScope("validation");
  device.pushErrorScope("out-of-memory");
  try {
    const src = take(data.byteLength, GPUBufferUsage.COPY_DST | GPUBufferUsage.STORAGE);
    const dst = take(
      size,
      GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC,
    );
    const output = take(size, GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST);
    device.queue.writeBuffer(src, 0, data.buffer as ArrayBuffer, data.byteOffset, data.byteLength);
    const encoder = device.createCommandEncoder();
    encoder.clearBuffer(dst);
    const pass = encoder.beginComputePass();
    pass.setPipeline(pipeline);
    pass.setBindGroup(
      0,
      device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: [src, dst].map((buffer, binding) => ({ binding, resource: { buffer } })),
      }),
    );
    pass.dispatchWorkgroups(groups);
    pass.end();
    encoder.copyBufferToBuffer(dst, 0, output, 0, size);
    device.queue.submit([encoder.finish()]);
    const mem = device.popErrorScope(),
      err = device.popErrorScope();
    open = false;
    const [oom, invalid] = await Promise.all([mem, err, mapResult(device, output)]);
    if (oom || invalid) return null;
    const words = new Uint32Array(output.getMappedRange());
    success = true;
    if (words[bins * 2]) return null;
    const results: [number, number][] = [];
    for (let i = 0; i < bins * 2; i += 2) if (words[i + 1]) results.push([words[i], words[i + 1]]);
    return results.sort(([a, n], [b, m]) => m - n || a - b);
  } finally {
    if (open) {
      void device.popErrorScope();
      void device.popErrorScope();
    }
    for (const b of buffers)
      if (success) ctx.release(b);
      else b.destroy();
  }
}
