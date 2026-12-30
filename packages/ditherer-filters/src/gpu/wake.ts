import type { Stage } from "./device";
import { warpSampler } from "./warpSampler";
import { roundedMean } from "./roundedMean";
import type { FilterOptionValues } from "../filters/types";
import type { WorkerFilterRequest } from "../workers/types";

// The scalar potential and its curl match filters/turbulenceField.ts.
// Positive Y points up in the reference framebuffer.
const turbulence = `
fn hash2(p:vec2f)->f32{
  return fract(sin(dot(p,vec2f(127.1,311.7)))*43758.5453123);
}
fn noiseAt(p:vec2f)->f32{
  let k=floor(p);
  let f=p-k;
  let a=hash2(k);let b=hash2(k+vec2f(1,0));
  let c=hash2(k+vec2f(0,1));let d=hash2(k+vec2f(1));
  let u=f*f*(3.0-2.0*f);
  return a+(b-a)*u.x+(c-a)*u.y+(a-b-c+d)*u.x*u.y;
}
fn curl(p:vec2f)->vec2f{
  let dx=noiseAt(p+vec2f(1,0))-noiseAt(p-vec2f(1,0));
  let dy=noiseAt(p+vec2f(0,1))-noiseAt(p-vec2f(0,1));
  return vec2f(dy,-dx)*0.5;
}
fn energy(q:vec2i)->f32{
  let origin=u32(arg(1))*u32(params[3]);
  return bitcast<f32>(tmp[origin+indexAt(q)]);
}`;

export function wake(stage: Stage, req: WorkerFilterRequest, o: FilterOptionValues) {
  const id = req.chain[stage.index].id;
  const mean = req.emaMaps[id];
  const offset = mean?.byteLength === req.width * req.height * 16 ? 4 : 0;
  stage.average = true;
  if (offset) stage.uploads = [mean];
  const settle = Math.max(0.02, Math.min(0.2, Number(o.settleSpeed)));
  const intensity = Math.max(1, Math.min(20, Number(o.intensity)));
  const frequency = Math.max(1, Math.min(5, Number(o.turbulence)));
  const time = Math.max(0, Math.round(req.frameIndex)) * 0.15;
  stage.passes = [
    {
      prepare: true,
      half: true,
      extra: roundedMean,
      args: [0, offset, settle],
      body: `
    let n=u32(params[3]);
    let q=vec2i(p.x,size.y-1-p.y);
    let k=n*u32(arg(1))+indexAt(q);
    var motion=0.0;
    if(arg(1)>0.0){
      let j=i*4u;
      let bg=roundedMean(bitcast<vec3f>(vec3u(tmp[j],tmp[j+1u],tmp[j+2u])));
      let d=abs(c-bg);
      motion=(d.r+d.g+d.b)/3.0;
    }
    var prior=0.0;
    if(arg(0)>0.0){prior=bitcast<f32>(tmp[k]);}
    let energy=clamp(prior*(1.0-arg(2))+motion*0.5,0.0,1.0);
    tmp[k+n]=bitcast<u32>(asHalf(vec4f(energy)).r);`,
    },
    {
      native: true,
      extra: turbulence + warpSampler,
      args: [0, offset + 1, intensity, frequency, time],
      body: `
    let q=vec2i(p.x,size.y-1-p.y);
    let e=energy(q);
    let dx=vec2i(6,0);let dy=vec2i(0,6);
    let grad=vec2f(energy(q+dx)-energy(q-dx),energy(q+dy)-energy(q-dy));
    let flow=grad/(length(grad)+0.02);
    let phase=fract(vec2f(arg(4)*0.5)+vec2f(0,0.5));
    let weight=1.0-abs(2.0*phase-1.0);
    let np=(vec2f(q)+0.5)*(arg(3)*0.03)+vec2f(0,(arg(4)*0.15)%1024.0);
    let noise=weight.x*curl(np-flow*(phase.x-0.5)*4.0)+
              weight.y*curl(np+vec2f(37,91)-flow*(phase.y-0.5)*4.0);
    let disp=e*arg(2)*noise/length(weight);
    c=warpAt(vec2f(p)+disp*vec2f(1,-1),true).rgb;`,
    },
  ];
}
