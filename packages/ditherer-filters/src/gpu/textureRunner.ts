import type { RenderPass } from "./device";
import type { TextureLayout, TextureSteps } from "./texturePass";

// Repack rows in the encoder, including widths that cannot be copied directly
// between textures and buffers. WebGL texture row zero is the bottom row.
const transfer = `
@group(0) @binding(0) var<storage,read> sourceData:array<u32>;
@group(0) @binding(1) var inputTex:texture_storage_2d<rgba8unorm,write>;
@group(0) @binding(2) var<storage,read_write> targetData:array<u32>;
@group(0) @binding(3) var resultTex:texture_2d<f32>;
@compute @workgroup_size(8,8)
fn upload(@builtin(global_invocation_id) id:vec3u){
 let size=textureDimensions(inputTex);
 if(any(id.xy>=size)){return;}
 textureStore(inputTex,vec2u(id.x,size.y-1u-id.y),unpack4x8unorm(sourceData[id.y*size.x+id.x]));
}
@compute @workgroup_size(8,8)
fn download(@builtin(global_invocation_id) id:vec3u){
 let size=textureDimensions(resultTex);
 if(any(id.xy>=size)){return;}
 let sample=textureLoad(resultTex,vec2u(id.x,size.y-1u-id.y),0);
 targetData[id.y*size.x+id.x]=pack4x8unorm(sample);
}`;

// Match the same full-screen strip and interpolated UVs as WebGL. Rebuilding
// them from integer coordinates can change the shadow ray's starting jitter.
const quad = `
@group(0) @binding(0) var filtering:sampler;
@group(0) @binding(1) var source:texture_2d<f32>;
@group(0) @binding(2) var guide:texture_2d<f32>;
@group(0) @binding(3) var state:texture_2d<f32>;
@group(0) @binding(4) var<storage,read> params:array<f32>;
override first:bool=false;
struct Quad{
  @builtin(position) position:vec4f,
  @location(0) uv:vec2f,
  @location(1) @interpolate(flat) passIndex:u32
}
@vertex fn vert(@builtin(vertex_index) i:u32,@builtin(instance_index) passIndex:u32)->Quad{
  let uv=vec2f(f32(i&1u),f32(i>>1u));
  return Quad(vec4f(uv*vec2f(2,-2)+vec2f(-1,1),0,1),uv,passIndex);
}
fn arg(i:u32)->f32{return params[i+4u];}
fn triple(i:u32)->vec3f{return vec3f(arg(i),arg(i+1u),arg(i+2u));}
fn lum(c:vec3f)->f32{return dot(c,vec3f(0.2126,0.7152,0.0722));}
`;
const depth =
  quad +
  `
// The guide, spread and sharpen steps mirror utils/shape. The planner
// admits only opaque frames, so every alpha in the source is one.
@fragment fn reduce(in:Quad)->@location(0) vec4f{
  // The first state texture has the dimensions of this level.
  let size=vec2f(textureDimensions(state));
  var sum=vec3f(0);
  for(var y=0;y<6;y++){for(var x=0;x<6;x++){
    let uv=in.uv+((vec2f(f32(x),f32(y))+0.5)/6.0-0.5)/size;
    sum+=textureSampleLevel(source,filtering,uv,0.0).rgb;
  }}
  return vec4f(sum/36.0,1);
}
fn skyColor(c:vec3f)->f32{
  return smoothstep(0.42,0.66,lum(c))*smoothstep(-0.09,-0.02,c.b-c.r);
}
fn skyAcross(row:i32,last:i32)->f32{
  var sum=0.0;
  for(var i=0;i<16;i++){sum+=skyColor(textureLoad(guide,vec2i((i*2+1)*(last+1)/32,row),0).rgb);}
  return sum/16.0;
}
@group(0) @binding(5) var result:texture_storage_2d<rgba16float,write>;
@compute @workgroup_size(8,8)
fn spread(@builtin(global_invocation_id) id:vec3u){
  let size=vec2i(textureDimensions(guide));
  let at=vec2i(id.xy);
  if(any(at>=size)){return;}
  let uv=(vec2f(at)+0.5)/vec2f(size);
  let last=size-1;
  let here=textureLoad(guide,at,0);
  let light=lum(here.rgb);
  let cell=1.0/f32(min(size.x,size.y));
  var bulge=0.0;
  var behind=0.0;
  var plain=light*0.06;
  var total=0.0;
  var sky=0.0;
  let skyLike=skyColor(here.rgb)*smoothstep(0.25,0.6,uv.y);
  let steps=array<vec2i,4>(vec2i(1,0),vec2i(-1,0),vec2i(0,1),vec2i(0,-1));
  for(var i=0;i<4;i++){
    let to=at+steps[i];
    if(any(to<vec2i(0))||any(to>last)){
      if(to.y>last.y){sky=smoothstep(0.24,0.36,skyAcross(last.y,last.x))*(1.0-smoothstep(0.45,0.7,skyAcross(0,last.x)));}
      let up=select(smoothstep(-0.1,0.45,uv.y)*0.45+0.55,0.55,to.y<0);
      let weight=select(1.0,0.4,to.y<0);
      behind+=up*weight;
      total+=weight;
      // The first round can read a smaller state from the prior level.
      if(!first && all(at<vec2i(textureDimensions(state)))){
        bulge+=select(0.3,0.8,to.y<0)*textureLoad(state,at,0).r;
      }
      plain+=light;
      continue;
    }
    let there=textureLoad(guide,to,0);
    let d=here.rgb-there.rgb;
    let open=exp(-dot(d,d)*90.0);
    var tap=vec4f(0.0,0.5,light,0.0);
    if(!first){tap=textureSampleLevel(state,filtering,(vec2f(to)+0.5)/vec2f(size),0.0);}
    bulge+=open*tap.r;
    sky=max(sky,tap.a*smoothstep(0.2,0.7,open));
    behind+=(open+0.004)*tap.g;
    plain+=open*tap.b+(1.0-open)*light;
    total+=open+0.004;
  }
  bulge=(bulge*0.25+cell*cell)/(1.0+14.0*cell*cell);
  behind=behind/total/(1.0+2.0*cell*cell);
  sky*=skyLike;
  behind=mix(behind,1.0,sky);
  textureStore(result,at,vec4f(bulge*(1.0-sky),behind,plain/4.06,sky));
}
@fragment fn sharpen(in:Quad)->@location(0) vec4f{
  let size=vec2f(textureDimensions(guide));
  let here=textureSampleLevel(source,filtering,in.uv,0.0);
  let q=in.uv*size-0.5;
  let base=floor(q);
  var sum=vec3f(0);
  var total=0.0;
  for(var y=-1;y<=2;y++){for(var x=-1;x<=2;x++){
    let at=base+vec2f(f32(x),f32(y));
    let d=at-q;
    let texel=vec2i(clamp(at,vec2f(0),size-1.0));
    let off=textureLoad(guide,texel,0).rgb-here.rgb;
    let weight=exp(-dot(d,d)*0.7)*(exp(-dot(off,off)*60.0)+0.002);
    sum+=textureLoad(state,texel,0).rgb*weight;
    total+=weight;
  }}
  let s=sum/total;
  let bulge=sqrt(clamp(s.r*30.0,0.0,1.0))*(1.0-0.8*s.g);
  let near=0.45*(1.0-s.g)+0.38*bulge+0.12*s.b+0.12*(1.0-in.uv.y);
  return vec4f(near,bulge,s.g,1.0);
}
`;
const surface =
  quad +
  `
@group(0) @binding(5) var heightSampler:sampler;
@group(0) @binding(6) var<storage,read> feedback:array<u32>;
// Stored output frames are top-down and tightly packed. Reuse the compute
// history buffer directly, without an intermediate texture or CPU upload.
fn previousPixel(uv:vec2f)->vec4f{
  let size=textureDimensions(source);
  let p=min(vec2u(vec2f(uv.x,1.0-uv.y)*vec2f(size)),size-1u);
  return unpack4x8unorm(feedback[p.y*size.x+p.x]);
}
fn coord(p:vec2f)->vec2f{
  let uv=clamp(p/vec2f(textureDimensions(source)),vec2f(0),vec2f(1));
  return vec2f(uv.x,1.0-uv.y);
}
fn src(p:vec2f)->vec3f{return textureSampleLevel(source,filtering,coord(p),0.0).rgb;}
fn nearAt(p:vec2f)->f32{
  if(!hasDepth()){return lum(src(p));}
  return textureSampleLevel(state,filtering,coord(p),0.0).r;
}
fn normalAt(p:vec2f,size:f32,strength:f32,unit:f32)->vec3f{
  var slope=vec2f(0);
  var total=0.0;
  for(var i=0;i<16;i++){
    let r=size*sqrt((f32(i)+0.5)/16.0);
    let a=f32(i)*2.39996;
    let d=vec2f(cos(a),sin(a))*r;
    var rise=nearAt(p+d)-nearAt(p-d);
    rise/=1.0+abs(rise)*14.0;
    slope+=d*rise;
    total+=2.0*r*r*0.5;
  }
  return normalize(vec3f(-slope/total*strength*unit,1.0));
}
fn dims()->vec2i{return vec2i(textureDimensions(source));}
`;
// The upload and download kernels, optional depth estimation and texture
// pool are shared across all built-in full-screen fragment effects.
async function compile(device: GPUDevice) {
  const transfers = device.createShaderModule({ code: transfer });
  const convert = (entryPoint: string) =>
    device.createComputePipelineAsync({
      layout: "auto",
      compute: { module: transfers, entryPoint },
    });
  const [upload, download] = await Promise.all([convert("upload"), convert("download")]);
  // Some effects use only the picture, or only the depth. Bind the same
  // resources even when a compiler removes one of these inputs.
  const visibility = GPUShaderStage.FRAGMENT;
  const layout = device.createPipelineLayout({
    bindGroupLayouts: [
      device.createBindGroupLayout({
        entries: [
          { binding: 0, visibility, sampler: {} },
          { binding: 1, visibility, texture: {} },
          { binding: 2, visibility, texture: {} },
          { binding: 3, visibility, texture: {} },
          { binding: 4, visibility, buffer: { type: "read-only-storage" } },
          { binding: 5, visibility, sampler: {} },
          { binding: 6, visibility, buffer: { type: "read-only-storage" } },
        ],
      }),
    ],
  });
  const effects = new Map<
    string,
    { format: GPUTextureFormat; pipeline: Promise<GPURenderPipeline> }
  >();
  function effect(source: string, format: GPUTextureFormat = "rgba8unorm") {
    const existing = effects.get(source);
    if (existing?.format === format) return existing.pipeline;
    if (effects.size >= 64) effects.delete(effects.keys().next().value!);
    const module = device.createShaderModule({ code: surface + source });
    const pipeline = device.createRenderPipelineAsync({
      layout,
      vertex: { module, entryPoint: "vert" },
      fragment: { module, entryPoint: "effect", targets: [{ format }] },
      primitive: { topology: "triangle-strip" },
    });
    effects.set(source, { format, pipeline });
    return pipeline;
  }
  let estimate: ReturnType<typeof compileDepth> | undefined;
  return {
    upload,
    download,
    effect,
    depth: () => (estimate ??= compileDepth(device)),
    linear: device.createSampler({ magFilter: "linear", minFilter: "linear" }),
    nearest: device.createSampler(),
  };
}

async function compileDepth(device: GPUDevice) {
  const module = device.createShaderModule({ code: depth });
  const render = (entryPoint: string, format: GPUTextureFormat) =>
    device.createRenderPipelineAsync({
      layout: "auto",
      vertex: { module, entryPoint: "vert" },
      fragment: { module, entryPoint, targets: [{ format }] },
      primitive: { topology: "triangle-strip" },
    });
  const iterate = (first: boolean) =>
    device.createComputePipelineAsync({
      layout: "auto",
      compute: { module, entryPoint: "spread", constants: { first: +first } },
    });
  const [reduce, initial, spread, sharpen] = await Promise.all([
    render("reduce", "rgba16float"),
    iterate(true),
    iterate(false),
    render("sharpen", "r16float"),
  ]);
  return { reduce, initial, spread, sharpen };
}
type Programs = Awaited<ReturnType<typeof compile>>;
type Encode = Awaited<ReturnType<RenderPass["prepare"]>>;

function draw(
  encoder: GPUCommandEncoder,
  pipeline: GPURenderPipeline,
  view: GPUTextureView,
  bindings: GPUBindGroup,
  passIndex = 0,
) {
  const job = encoder.beginRenderPass({
    colorAttachments: [{ view, loadOp: "clear", storeOp: "store" }],
  });
  job.setPipeline(pipeline);
  job.setBindGroup(0, bindings);
  job.draw(4, 1, 0, passIndex);
  job.end();
}

function allocate(
  device: GPUDevice,
  programs: Programs,
  layout: TextureLayout,
  shape: Awaited<ReturnType<typeof compileDepth>> | undefined,
) {
  const { width, height, levels, smooth } = layout;
  const textures: GPUTexture[] = [];
  const destroy = () => {
    for (const item of textures) item.destroy();
  };
  function make(
    w: number,
    h: number,
    format: GPUTextureFormat,
    use: GPUTextureUsageFlags = GPUTextureUsage.RENDER_ATTACHMENT,
  ) {
    const item = device.createTexture({
      size: [w, h],
      format,
      usage: use | GPUTextureUsage.TEXTURE_BINDING,
    });
    textures.push(item);
    return item;
  }
  const texture = (...args: Parameters<typeof make>) => make(...args).createView();
  function group(
    pipeline: GPURenderPipeline | GPUComputePipeline,
    resources: (GPUBindingResource | null)[],
  ) {
    const entries = resources.flatMap((resource, binding) =>
      resource ? [{ binding, resource }] : [],
    );
    return device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries });
  }
  try {
    const src = texture(width, height, "rgba8unorm", GPUTextureUsage.STORAGE_BINDING);
    const result = texture(width, height, "rgba8unorm");
    const grid = layout.field;
    const scales = grid
      ? Array.from({ length: layout.scales }, () => texture(...grid, layout.format))
      : [];
    const field = scales[0];
    const spare =
      layout.blurred && layout.field ? texture(...layout.field, layout.format) : undefined;
    const retained =
      layout.retained && layout.field ? texture(...layout.field, layout.format) : undefined;
    const paint = layout.painted ? texture(width, height, "rgba8unorm") : undefined;
    const sites = layout.distance
      ? [texture(width, height, "rgba16float"), texture(width, height, "rgba16float")]
      : undefined;
    const table = layout.tableWidth
      ? make(layout.tableWidth, layout.tableHeight, "rgba8unorm", GPUTextureUsage.COPY_DST)
      : undefined;
    const lookup = table?.createView();
    const { upload, download, linear, nearest } = programs;
    const sampling = smooth ? linear : nearest;
    const stages: ((encoder: GPUCommandEncoder) => void)[] = [];
    let state = src,
      lastGuide = src,
      near = src;
    if (shape) {
      const { reduce, initial, spread, sharpen } = shape;
      for (const [w, h, rounds] of levels) {
        const guide = texture(w, h, "rgba16float");
        const a = texture(w, h, "rgba16float", GPUTextureUsage.STORAGE_BINDING);
        const b = texture(w, h, "rgba16float", GPUTextureUsage.STORAGE_BINDING);
        const copy = group(reduce, [sampling, src, null, a]);
        // First read the coarser level. Later rounds alternate the two
        // half-float states within one compute pass for this level.
        const first = state === src ? initial : spread;
        const begin = group(first, [linear, null, guide, state, null, a]);
        const odd = group(spread, [linear, null, guide, a, null, b]);
        const even = group(spread, [linear, null, guide, b, null, a]);
        stages.push((encoder) => {
          draw(encoder, reduce, guide, copy);
          const job = encoder.beginComputePass();
          job.setPipeline(first);
          for (let j = 0; j < rounds; j++) {
            if (j === 1 && first !== spread) job.setPipeline(spread);
            job.setBindGroup(0, j === 0 ? begin : j % 2 ? odd : even);
            job.dispatchWorkgroups(Math.ceil(w / 8), Math.ceil(h / 8));
          }
          job.end();
        });
        state = rounds % 2 ? a : b;
        lastGuide = guide;
      }
      near = texture(width, height, "r16float");
      const detail = group(sharpen, [sampling, src, lastGuide, state]);
      stages.push((encoder) => draw(encoder, sharpen, near, detail));
    }
    function encode(
      encoder: GPUCommandEncoder,
      input: GPUBuffer,
      output: GPUBuffer,
      params: GPUBuffer,
      effect: GPURenderPipeline,
      prepareField: GPURenderPipeline | undefined,
      blur: GPURenderPipeline[] | undefined,
      finish: GPURenderPipeline | undefined,
      data: TextureSteps["table"],
      feedback: GPUBuffer,
      distance: GPURenderPipeline[] | undefined,
    ) {
      function convert(pipeline: GPUComputePipeline, bindings: (GPUBindingResource | null)[]) {
        const job = encoder.beginComputePass();
        job.setPipeline(pipeline);
        job.setBindGroup(0, group(pipeline, bindings));
        job.dispatchWorkgroups(Math.ceil(width / 8), Math.ceil(height / 8));
        job.end();
      }
      if (data && table)
        device.queue.writeTexture({ texture: table }, data.data, { bytesPerRow: 4 * data.width }, [
          data.width,
          data.height,
        ]);
      convert(upload, [{ buffer: input }, src]);
      for (const stage of stages) stage(encoder);
      // Keep the unused inputs bound to the source. The written attachment
      // can never also be bound as an input in the same draw.
      const bindings = (
        pipeline: GPURenderPipeline,
        layer: GPUTextureView,
        detail: GPUTextureView,
      ) =>
        group(pipeline, [
          sampling,
          src,
          layer,
          detail,
          { buffer: params },
          layout.format === "rg8unorm" ? nearest : linear,
          { buffer: feedback },
        ]);
      const render = (
        pipeline: GPURenderPipeline,
        target: GPUTextureView,
        layer: GPUTextureView,
        detail: GPUTextureView,
      ) => draw(encoder, pipeline, target, bindings(pipeline, layer, detail));
      let detail = lookup ?? field ?? near;
      if (prepareField && field) {
        render(prepareField, retained ?? field, src, src);
        if (blur && spare) {
          let previous = retained ?? field;
          if (blur.length === 2) {
            for (const target of scales) {
              render(blur[0], spare, src, previous);
              render(blur[1], target, src, spare);
              previous = target;
            }
          } else {
            render(blur[0], spare, src, previous);
            detail = spare;
          }
        }
      }
      if (distance && sites) {
        const [seed, jump, mask] = distance;
        if (mask && paint) render(mask, paint, src, src);
        render(seed, sites[0], paint ?? src, src);
        // Two bind groups serve every jump. Pass its radius as the draw's
        // first instance so all passes share the immutable parameter buffer.
        const inputs = sites.map((view) => bindings(jump, src, view));
        let current = 0,
          step = 1;
        while (step * 2 < Math.max(width, height)) step *= 2;
        for (; step >= 1; step >>= 1) {
          draw(encoder, jump, sites[1 - current], inputs[current], step);
          current = 1 - current;
        }
        // As in buildSdfField, finish with an extra one-pixel refinement.
        detail = sites[1 - current];
        draw(encoder, jump, detail, inputs[current], 1);
      }
      const original = retained ?? (blur?.length === 1 ? field : undefined);
      const destination = finish && paint ? paint : result;
      if (scales.length === 3) {
        // Bloom uses all three texture slots for the successive scales.
        // Bind the original picture through the packed pixel buffer.
        const layers = group(effect, [
          sampling,
          ...scales,
          { buffer: params },
          linear,
          { buffer: input },
        ]);
        draw(encoder, effect, destination, layers);
      } else render(effect, destination, original ?? src, detail);
      if (finish && paint) render(finish, result, paint, field ?? near);
      convert(download, [null, null, { buffer: output }, result]);
    }
    return {
      width,
      height,
      smooth,
      shape: levels.length > 0,
      field: layout.field,
      tableWidth: layout.tableWidth,
      tableHeight: layout.tableHeight,
      blurred: !!spare,
      scales: layout.scales,
      retained: !!retained,
      format: layout.format,
      painted: !!paint,
      distance: !!sites,
      encode,
      destroy,
    };
  } catch (error) {
    destroy();
    throw error;
  }
}

const compiled = new WeakMap<GPUDevice, Promise<Programs>>();
const idle = new WeakMap<GPUDevice, ReturnType<typeof allocate>>();

export async function prepareTexture(
  device: GPUDevice,
  layout: TextureLayout,
  source: string,
  steps: TextureSteps,
): Promise<Encode> {
  let ready = compiled.get(device);
  if (!ready) {
    ready = compile(device);
    compiled.set(device, ready);
  }
  const programs = await ready;
  const [effect, shape, field, blur, finish, distance] = await Promise.all([
    programs.effect(source),
    layout.levels.length ? programs.depth() : undefined,
    steps.field ? programs.effect(steps.field.source, layout.format) : undefined,
    steps.field?.blur
      ? Promise.all(steps.field.blur.map((pass) => programs.effect(pass, layout.format)))
      : undefined,
    steps.finish ? programs.effect(steps.finish) : undefined,
    steps.distance
      ? Promise.all([
          programs.effect(steps.distance.seed, "rgba16float"),
          programs.effect(steps.distance.jump, "rgba16float"),
          ...(steps.distance.mask ? [programs.effect(steps.distance.mask)] : []),
        ])
      : undefined,
  ]);
  return (encoder, input, output, params, feedback) => {
    // One idle set per device. Never overwrite another in-flight frame.
    let cached = idle.get(device);
    idle.delete(device);
    if (
      cached &&
      (cached.width !== layout.width ||
        cached.height !== layout.height ||
        cached.smooth !== layout.smooth ||
        cached.field?.[0] !== layout.field?.[0] ||
        cached.field?.[1] !== layout.field?.[1] ||
        cached.tableWidth !== layout.tableWidth ||
        cached.tableHeight !== layout.tableHeight ||
        cached.blurred !== layout.blurred ||
        cached.scales !== layout.scales ||
        cached.retained !== layout.retained ||
        cached.format !== layout.format ||
        cached.painted !== layout.painted ||
        cached.distance !== layout.distance ||
        cached.shape !== Boolean(layout.levels.length))
    ) {
      cached.destroy();
      cached = undefined;
    }
    const resources = cached ?? allocate(device, programs, layout, shape);
    try {
      resources.encode(
        encoder,
        input,
        output,
        params,
        effect,
        field,
        blur,
        finish,
        steps.table,
        feedback,
        distance,
      );
    } catch (error) {
      resources.destroy();
      throw error;
    }
    return (ok) => {
      if (!ok || layout.bytes > 32 * 1024 * 1024 || idle.has(device)) resources.destroy();
      else idle.set(device, resources);
    };
  };
}
