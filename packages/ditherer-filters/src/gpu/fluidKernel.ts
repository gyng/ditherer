import { halfShader } from "./half";
import type { RenderPass } from "./device";

// A velocity and a density occupy XY and Z of one filtered half texture.
// Preserve the two fields' native half precision between draws. During
// each step the snapshot buffers double as velocity, divergence and two
// full-precision pressure planes. All are written before they are read.
const source = `@group(0) @binding(0) var<storage,read> src:array<u32>;
@group(0) @binding(1) var<storage,read_write> dst:array<u32>;
@group(0) @binding(2) var<storage,read> params:array<f32>;
@group(0) @binding(3) var<storage,read_write> tmp:array<u32>;
@group(0) @binding(4) var field:texture_2d<f32>;
@group(0) @binding(5) var linear:sampler;
@group(0) @binding(6) var next:texture_storage_2d<rgba16float,write>;
fn arg(i:u32)->f32{return params[i+4u];}
fn dims()->vec2i{return vec2i(i32(params[0]),i32(params[1]));}
fn n()->u32{return u32(params[3]);}
fn indexAt(q:vec2i)->u32{let p=clamp(q,vec2i(0),dims()-1);return u32(p.y*dims().x+p.x);}
fn at(i:u32)->vec2i{return vec2i(i32(i)%dims().x,i32(i)/dims().x);}
fn sampleAt(q:vec2i)->vec4f{return unpack4x8unorm(src[indexAt(q)]);}
fn tone(q:vec2i)->f32{
 let s=sampleAt(vec2i(q.x,dims().y-1-q.y)).rgb;
 return .2126*s.r + .7152*s.g + .0722*s.b;
}
fn force(q:vec2i)->vec2f{
 let x=vec2i(1,0);let y=vec2i(0,1);
 return vec2f(tone(q-y)-tone(q+y),tone(q+x)-tone(q-x));
}
fn trace(p:vec2i,v:vec2f)->vec3f{
 let res=vec2f(dims());
 let uv=(vec2f(p)+0.5)/res;
 // Keep the normalized backtrace on the same interpolation boundary.
 let point=clamp(fma(-v,vec2f(arg(1))/res,uv),vec2f(0),vec2f(1));
 return textureSampleLevel(field,linear,point,0).xyz;
}
fn advect(p:vec2i)->vec2f{
 let old=textureLoad(field,p,0);
 let vel=trace(p,old.xy).xy*(1.0-arg(2))+force(p)*arg(3)*arg(1);
 return asHalf(vec4f(clamp(vel,vec2f(-40),vec2f(40)),0,1)).xy;
}
fn writeDye(p:vec2i,v:vec2f){
 let density=mix(trace(p,v).z,tone(p),.02)*.997;
 textureStore(next,p,asHalf(vec4f(v,density,1)));
}
fn flow(p:vec2i)->vec2f{return unpack2x16float(tmp[indexAt(p)]);}
fn pressure(p:vec2i,slot:u32)->f32{return bitcast<f32>(tmp[slot*n()+indexAt(p)]);}
fn relax(i:u32,slot:u32){
 let p=at(i);
 let dx=vec2i(1,0);let dy=vec2i(0,1);
 let l=pressure(p-dx,slot);let r=pressure(p+dx,slot);
 let b=pressure(p-dy,slot);let t=pressure(p+dy,slot);
 let d=bitcast<f32>(tmp[n()+i]);
 tmp[(5u-slot)*n()+i]=bitcast<u32>((l+r+b+t-d)*0.25);
}
@compute @workgroup_size(256)
fn seed(@builtin(global_invocation_id) calls:vec3u){
 let i=calls.x;if(i>=n()){return;}let p=at(i);
 if(arg(0)==0.0){textureStore(next,p,asHalf(vec4f(force(p),tone(p),1.0)));}
 else{textureStore(next,p,vec4f(unpack2x16float(tmp[2u*i]),unpack2x16float(tmp[2u*i+1u])));}
}
@compute @workgroup_size(256)
fn direct(@builtin(global_invocation_id) calls:vec3u){
 let i=calls.x;if(i>=n()){return;}let p=at(i);writeDye(p,advect(p));
}
@compute @workgroup_size(256)
fn velocity(@builtin(global_invocation_id) calls:vec3u){
 let i=calls.x;if(i<n()){tmp[i]=pack2x16float(advect(at(i)));}
}
@compute @workgroup_size(256)
fn divergence(@builtin(global_invocation_id) calls:vec3u){
 let i=calls.x;if(i>=n()){return;}let p=at(i);
 let dx=vec2i(1,0);let dy=vec2i(0,1);
 // Use the same reduction order as the fragment pass. Clamping
 // intermediate sums to the velocity bounds prevents reassociation.
 let sum=clamp(flow(p-dx).x+flow(p-dy).y,-80.,80.);
 let x=clamp(flow(p+dx).x-sum,-120.,120.);
 let y=flow(p+dy).y;
 let div=.5*(x+y);
 tmp[n()+i]=bitcast<u32>(div);
 // The first Jacobi iteration starts from zero pressure everywhere.
 tmp[3u*n()+i]=bitcast<u32>(-.25*div);
}
@compute @workgroup_size(256)
fn even(@builtin(global_invocation_id) calls:vec3u){
 if(calls.x<n()){relax(calls.x,2u);}
}
@compute @workgroup_size(256)
fn odd(@builtin(global_invocation_id) calls:vec3u){
 if(calls.x<n()){relax(calls.x,3u);}
}
@compute @workgroup_size(256)
fn gradient(@builtin(global_invocation_id) calls:vec3u){
 let i=calls.x;if(i>=n()){return;}let p=at(i);let slot=2u+(u32(arg(7))&1u);
 let dx=vec2i(1,0);let dy=vec2i(0,1);
 let x=pressure(p+dx,slot)-pressure(p-dx,slot);
 let y=pressure(p+dy,slot)-pressure(p-dy,slot);
 let v=flow(p)-.5*vec2f(x,y);
 writeDye(p,asHalf(vec4f(clamp(v,vec2f(-40),vec2f(40)),0,1)).xy);
}
@compute @workgroup_size(256)
fn finish(@builtin(global_invocation_id) calls:vec3u){
 let i=calls.x;if(i>=n()){return;}let p=at(i);
 let value=textureLoad(field,p,0);
 let j=(n()+i)*2u;
 tmp[j]=pack2x16float(value.xy);
 tmp[j+1u]=pack2x16float(value.zw);
 let k=indexAt(vec2i(p.x,dims().y-1-p.y));
 let source=unpack4x8unorm(src[k]);
 var rgb=vec3f(value.z);
 if(arg(5)==0.0){rgb=mix(source.rgb,rgb,arg(4));}
 if(arg(5)==1.0){
   let angle=atan2(value.y,value.x);
   let hue=.5+.5*cos(vec3f(angle)+vec3f(0,2.094,4.188));
   rgb=mix(vec3f(.08),hue,clamp(length(value.xy)*.1,0.0,1.0));
 }
 dst[k]=pack4x8unorm(vec4f(floor(clamp(rgb,vec3f(0),vec3f(1))*255.0+0.5)/255.0,source.a));
}`;

const kernels = [
  "seed",
  "direct",
  "velocity",
  "divergence",
  "even",
  "odd",
  "gradient",
  "finish",
] as const;
type Kernel = (typeof kernels)[number];

async function compile(device: GPUDevice, half: string) {
  const module = device.createShaderModule({ code: half + source });
  const sampler = device.createSampler({ minFilter: "linear", magFilter: "linear" });
  const layoutEntries: GPUBindGroupLayoutEntry[] = [
    { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: "read-only-storage" } },
    { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: "storage" } },
    { binding: 2, visibility: GPUShaderStage.COMPUTE, buffer: { type: "read-only-storage" } },
    { binding: 3, visibility: GPUShaderStage.COMPUTE, buffer: { type: "storage" } },
    { binding: 4, visibility: GPUShaderStage.COMPUTE, texture: {} },
    { binding: 5, visibility: GPUShaderStage.COMPUTE, sampler: {} },
    {
      binding: 6,
      visibility: GPUShaderStage.COMPUTE,
      storageTexture: { access: "write-only", format: "rgba16float" },
    },
  ];
  const bind = device.createBindGroupLayout({ entries: layoutEntries });
  const layout = device.createPipelineLayout({ bindGroupLayouts: [bind] });
  const pipes = await Promise.all(
    kernels.map((entryPoint) =>
      device.createComputePipelineAsync({ layout, compute: { module, entryPoint } }),
    ),
  );
  return {
    sampler,
    bind,
    pipes: Object.fromEntries(kernels.map((k, i) => [k, pipes[i]])) as Record<
      Kernel,
      GPUComputePipeline
    >,
  };
}
let cached: { device: GPUDevice; half: string; program: ReturnType<typeof compile> } | undefined;
export const prepare: RenderPass["prepare"] = async (device, w, h, args) => {
  const half = halfShader();
  if (cached?.device !== device || cached.half !== half)
    cached = { device, half, program: compile(device, half) };
  const { sampler, bind, pipes } = await cached.program;
  const groups = Math.ceil((w * h) / 256);
  return (encoder, input, output, params, feedback) => {
    const images: GPUTexture[] = [];
    const release = () => {
      for (const t of images) t.destroy();
    };
    try {
      for (let i = 0; i < 2; i++)
        images.push(
          device.createTexture({
            size: [w, h, 1],
            format: "rgba16float",
            usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING,
          }),
        );
      const sets = images.map((image, k) => {
        const resources = [
          { buffer: input },
          { buffer: output },
          { buffer: params },
          { buffer: feedback },
          image.createView(),
          sampler,
          images[1 - k].createView(),
        ];
        return device.createBindGroup({
          layout: bind,
          entries: resources.map((resource, binding) => ({ binding, resource })),
        });
      });
      const compute = encoder.beginComputePass();
      const draw = (id: Kernel) => {
        compute.setPipeline(pipes[id]);
        compute.dispatchWorkgroups(groups);
      };
      compute.setBindGroup(0, sets[0]);
      draw("seed");
      const steps = args[6],
        pressure = args[7];
      for (let j = 0; j < steps; j++) {
        compute.setBindGroup(0, sets[1 - (j % 2)]);
        if (pressure) {
          draw("velocity");
          draw("divergence");
          for (let k = 1; k < pressure; k++) draw(k % 2 ? "odd" : "even");
          draw("gradient");
        } else draw("direct");
      }
      compute.setBindGroup(0, sets[1 - (steps % 2)]);
      draw("finish");
      compute.end();
      return release;
    } catch (error) {
      release();
      throw error;
    }
  };
};
