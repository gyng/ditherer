// A browser image can cross the worker boundary without allocating a JS pixel
// array. Repack with a shader so odd row widths need no 256-byte padding.
// Reject any non-opaque input before presenting and let the worker replay it.
const load = `
@group(0) @binding(0) var picture: texture_2d<f32>;
@group(0) @binding(1) var<storage, read_write> pixels: array<u32>;
@group(0) @binding(2) var<storage, read_write> transparent: atomic<u32>;

@compute @workgroup_size(256)
fn process(@builtin(global_invocation_id) gid: vec3u) {
  let i = gid.x;
  if (i >= arrayLength(&pixels)) { return; }
  let w = textureDimensions(picture).x;
  let pixel = textureLoad(picture, vec2i(i32(i % w), i32(i / w)), 0);
  if (pixel.a < 1.0) { atomicOr(&transparent, 1u); }
  pixels[i] = pack4x8unorm(pixel);
}`;

const show = `
@group(0) @binding(0) var picture: texture_storage_2d<rgba8unorm, write>;
@group(0) @binding(1) var<storage, read> pixels: array<u32>;

@compute @workgroup_size(256)
fn process(@builtin(global_invocation_id) gid: vec3u) {
  let i = gid.x;
  if (i >= arrayLength(&pixels)) { return; }
  let w = textureDimensions(picture).x;
  textureStore(picture, vec2i(i32(i % w), i32(i / w)), unpack4x8unorm(pixels[i]));
}`;

// The compute buffer is already RGBA8. Aligned rows can be copied
// directly to the canvas texture, avoiding another full-screen dispatch.
const aligned = (width: number) => (width * 4) % 256 === 0;
export const surfaceShaders = (width: number) => (aligned(width) ? [load] : [load, show]);

class Surface {
  readonly input: GPUTexture;
  readonly canvas: OffscreenCanvas;
  readonly context: GPUCanvasContext;

  constructor(
    readonly device: GPUDevice,
    readonly width: number,
    readonly height: number,
  ) {
    this.canvas = new OffscreenCanvas(width, height);
    const context = this.canvas.getContext("webgpu");
    if (!context) throw new Error("Offscreen WebGPU unavailable");
    this.context = context;
    context.configure({
      device,
      format: "rgba8unorm",
      usage:
        GPUTextureUsage.RENDER_ATTACHMENT |
        (aligned(width) ? GPUTextureUsage.COPY_DST : GPUTextureUsage.STORAGE_BINDING),
      alphaMode: "opaque",
    });
    this.input = device.createTexture({
      size: [width, height],
      format: "rgba8unorm",
      usage:
        GPUTextureUsage.TEXTURE_BINDING |
        GPUTextureUsage.COPY_DST |
        GPUTextureUsage.RENDER_ATTACHMENT,
    });
  }

  dispose() {
    this.input.destroy();
    this.context.unconfigure();
  }

  read(
    encoder: GPUCommandEncoder,
    pipeline: GPUComputePipeline,
    bitmap: ImageBitmap,
    target: GPUBuffer,
    flag: GPUBuffer,
  ) {
    this.device.queue.copyExternalImageToTexture({ source: bitmap }, { texture: this.input }, [
      this.width,
      this.height,
    ]);
    this.dispatch(encoder, pipeline, this.input, target, flag);
  }

  write(encoder: GPUCommandEncoder, pipeline: GPUComputePipeline | undefined, source: GPUBuffer) {
    const texture = this.context.getCurrentTexture();
    if (pipeline) this.dispatch(encoder, pipeline, texture, source);
    else
      encoder.copyBufferToTexture({ buffer: source, bytesPerRow: this.width * 4 }, { texture }, [
        this.width,
        this.height,
      ]);
  }

  private dispatch(
    encoder: GPUCommandEncoder,
    pipeline: GPUComputePipeline,
    texture: GPUTexture,
    pixels: GPUBuffer,
    flag?: GPUBuffer,
  ) {
    const pass = encoder.beginComputePass();
    pass.setPipeline(pipeline);
    pass.setBindGroup(
      0,
      this.device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: texture.createView() },
          { binding: 1, resource: { buffer: pixels } },
          ...(flag ? [{ binding: 2, resource: { buffer: flag } }] : []),
        ],
      }),
    );
    pass.dispatchWorkgroups(Math.ceil((this.width * this.height) / 256));
    pass.end();
  }
}

// At most one idle pair of textures per device. Concurrent requests borrow
// distinct surfaces so a second in-flight frame cannot replace the first.
const idle = new WeakMap<GPUDevice, Surface>();
export function borrowSurface(device: GPUDevice, width: number, height: number) {
  const old = idle.get(device);
  idle.delete(device);
  if (old?.width === width && old.height === height) return old;
  old?.dispose();
  return new Surface(device, width, height);
}

export function releaseSurface(surface: Surface, valid: boolean) {
  if (!valid || idle.has(surface.device)) surface.dispose();
  else idle.set(surface.device, surface);
}
