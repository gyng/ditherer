import { projectionFrame } from "../filters/projectionFilm";
import { BLOOM_FROM, MAX_DUST, MAX_SCRATCH } from "../filters/projectionFilmGL";
import type { FilterOptionValues } from "../filters/types";
import type { Pass } from "./device";

// Match the integer grain field from analogFilmQualityContracts. The
// seed varies only with the frame, including after a renderer change.
const grain = `
fn densityHash(p:vec2u,seed:u32)->f32{
 var v=(p.x*0x1f123bb5u)^(p.y*0x5f356495u)^seed;
 v=(v^(v>>16u))*0x45d9f3bu;
 v=(v^(v>>16u))*0x45d9f3bu;
 return f32(v^(v>>16u))/4294967296.0;
}
fn densityNoise(p:vec2f,seed:u32)->f32{
 let cell=vec2u(p);
 let f=fract(p);
 let t=f*f*(3.0-2.0*f);
 let top=mix(densityHash(cell,seed),densityHash(cell+vec2u(1,0),seed),t.x);
 let bottom=mix(densityHash(cell+vec2u(0,1),seed),densityHash(cell+1u,seed),t.x);
 return mix(top,bottom,t.y);
}
fn grainFactor(value:f32,n:f32)->f32{
  let density=-2.2*log(max(value,1.0/255.0))/2.302585;
  return exp(n*0.63*sqrt(max(density,0.0)+0.04));
}`;

const composite = `
 let pixel=vec2f(p);
 let offset=vec2i(i32(arg(0)),i32(arg(1)));
 var rgb=sampleAt(p+offset).rgb*255.0;
 let warmth=arg(2);
 rgb.r+=(255.0-rgb.r)*warmth*0.12;
 rgb.g+=(255.0-rgb.g)*warmth*0.04;
 rgb.b*=1.0-warmth*0.08;
 if(arg(4)>0.0){
   let y=lum(rgb/255.0);
   let seed=u32(i32(arg(5)));
   let noise=(densityHash(vec2u(p),seed)
    +densityNoise(pixel+vec2f(19.1,7.3),seed+11u)
    +densityNoise(pixel+vec2f(3.7,29.9),seed+29u)
    +densityNoise(pixel+vec2f(41.3,17.7),seed+47u)-2.0)*0.5;
   rgb*=grainFactor(y,noise*arg(4));
 }
 rgb=clamp(rgb,vec3f(0),vec3f(255));
 let spots=u32(arg(7));
 for(var j=0u;j<spots;j++){
   let base=9u+j*4u;
   let spec=triple(base);
   let delta=pixel-spec.xy;
   if(dot(delta,delta)<=spec.z*spec.z){rgb*=1.0-arg(base+3u);}
 }
 for(var j=0u;j<u32(arg(8));j++){
   let base=9u+spots*4u+j*8u;
   if(pixel.y<arg(base+4u)||pixel.y>arg(base+5u)){continue;}
   let a=triple(base);
   let x=a.x+sin(pixel.y*0.055+arg(base+7u))*arg(base+6u);
   let cover=clamp(arg(base+3u)+1.0-abs(pixel.x-x),0.0,1.0);
   if(a.z<0.0){rgb*=1.0-a.y*cover*abs(a.z);}
   else{rgb=mix(rgb,mix(vec3f(190,175,155),vec3f(255),a.z),a.y*cover);}
 }
 let dist=length(pixel-res*0.5)/length(res*0.5);
 rgb*=arg(3)*(1.0-dist*dist*arg(6));
 c=rounded(clamp(rgb/255.0,vec3f(0),vec3f(1)));`;

export function projection(
  o: FilterOptionValues,
  w: number,
  h: number,
  frame: number,
): Pass[] | null {
  const { weaveX, weaveY, flickerMul, scratches, dustSpecs, grainSeed } = projectionFrame(
    w,
    h,
    frame,
    Number(o.gateWeave),
    Number(o.flicker),
    Number(o.dustAmount),
    Number(o.scratchAmount),
  );
  const dust = dustSpecs.slice(0, MAX_DUST);
  const marks = scratches.slice(0, MAX_SCRATCH);
  const args = [
    weaveX,
    weaveY,
    Number(o.warmth),
    flickerMul,
    Number(o.grain),
    grainSeed,
    Number(o.vignette),
    dust.length,
    marks.length,
    ...dust.flatMap((s) => [s.x, s.y, s.radius, s.opacity]),
    ...marks.flatMap((s) => [
      s.x,
      s.opacity,
      s.polarity,
      s.width,
      s.yStart,
      s.yEnd,
      s.wobble,
      s.phase,
    ]),
  ];
  if (!Number.isFinite(Number(o.bloom))) return null;
  if (!Number(o.bloom)) return [{ extra: grain, args, body: composite }];
  const blur = [
    w * h,
    Math.max(1, Math.min(15, Math.round(Number(o.bloomRadius)))),
    Number(o.bloom),
  ];
  return [
    {
      extra: grain,
      args,
      prepare: true,
      scratch: w * h * 8,
      body: composite + "tmp[i]=pack4x8unorm(vec4f(c,1));",
    },
    {
      args: blur,
      prepare: true,
      body: `
    let r=i32(arg(1));
    var bright=vec3f(0);
    var total=0.0;
    for(var k=-r;k<=r;k++){
     let a=unpack4x8unorm(tmp[indexAt(p+vec2i(k,0))]).rgb;
     let weight=exp(-2.0*f32(k*k)/f32(max(1,r*r)));
     bright+=max(vec3f(0),light(a)-${BLOOM_FROM})*weight;
     total+=weight;
    }
    tmp[u32(arg(0))+i]=pack4x8unorm(vec4f(sqrt(bright/total),1));`,
    },
    {
      args: blur,
      native: true,
      body: `
    let r=i32(arg(1));
    var bright=vec3f(0);
    var total=0.0;
    for(var k=-r;k<=r;k++){
     let root=unpack4x8unorm(tmp[u32(arg(0))+indexAt(p-vec2i(0,k))]).rgb;
     let weight=exp(-2.0*f32(k*k)/f32(max(1,r*r)));
     bright+=root*root*weight;
     total+=weight;
    }
    c=screen(min(vec3f(1),light(unpack4x8unorm(tmp[i]).rgb)+bright/total*arg(2)));`,
    },
  ];
}
