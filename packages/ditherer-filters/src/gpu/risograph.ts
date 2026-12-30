import { fixedPrintPlateOffset, risographBlurRadius } from "../filters/printSimulationContracts";
import { rgb, type DisplayEffect } from "./displayEffectsPrint";

// The two published print effects use different grain seeds and the same
// interpolation for the small and large stencil features.
const stencil = (multi: boolean) => `
fn grain(cell:vec2f,layer:f32)->f32{
  ${
    multi
      ? `var v=fract(cell*vec2f(443.897,441.423)+layer);
  v+=vec2f(dot(v,v.yx+19.19));
  return fract((v.x+v.y)*v.x);`
      : `return fract(sin(dot(cell,vec2f(12.9898,78.233))+layer*37.719)*43758.5453);`
  }
}
fn noise(point:vec2f,layer:f32)->f32{
 let p=floor(point);
 let f=fract(point);
 let u=f*f*(3.0-2.0*f);
 return mix(mix(grain(p,layer),grain(p+vec2f(1,0),layer),u.x),
   mix(grain(p+vec2f(0,1),layer),grain(p+1.0,layer),u.x),u.y);
}
fn stencil(p:vec2f,layer:f32)->f32{
 return clamp((noise(p/3.5,layer)-0.5)*0.65+
   (noise(p/vec2f(13,11)+vec2f(17,29),layer+11.0)-0.5)*0.35,-0.5,0.5);
}`;

// Preserve the intermediate UNORM rounding between horizontal and vertical
// blur, then read the second plate at its shifted, clamped location.
export const risograph: DisplayEffect = (o, w, h) => {
  const radius = risographBlurRadius(Number(o.inkBleed));
  return [
    {
      args: [radius],
      prepare: true,
      scratch: w * h * 8,
      body: `
  let r=i32(arg(0));var sum=0.0;
  for(var j=-r;j<=r;j++){
   let v=sampleAt(p+vec2i(j,0)).rgb;
   sum+=0.2126*v.r+0.7152*v.g+0.0722*v.b;
  }
  tmp[i]=pack4x8unorm(vec4f(sum/f32(2*r+1),0,0,1));`,
    },
    {
      args: [radius],
      prepare: true,
      body: `
  let r=i32(arg(0));var sum=0.0;
  for(var j=-r;j<=r;j++){
    sum+=unpack4x8unorm(tmp[indexAt(p-vec2i(0,j))]).r;
  }
  tmp[i+u32(size.x*size.y)]=pack4x8unorm(vec4f(sum/f32(2*r+1),0,0,1));`,
    },
    {
      args: [
        Number(o.threshold),
        Number(o.misregX),
        Number(o.misregY),
        Number(o.grain),
        ...rgb(o.color1).map((x) => x * 255),
        ...rgb(o.color2).map((x) => x * 255),
      ],
      native: true,
      extra: stencil(false),
      body: `
  let n=u32(size.x*size.y);
  let first=unpack4x8unorm(tmp[n+i]).r*255.0;
  let other=indexAt(p-vec2i(i32(arg(1)),i32(arg(2))));
  let second=unpack4x8unorm(tmp[n+other]).r*255.0;
  var paper=vec3f(245,240,235);
  if(first<arg(0)){
    let intensity=clamp(1.0-first/255.0+stencil(vec2f(p),0.0)*arg(3)*100.0/255.0,0.0,1.0);
    paper=paper*(1.0-intensity)+triple(4)*intensity;
  }
  if(second>=arg(0)){
    let intensity=clamp(second/255.0+stencil(vec2f(p),1.0)*arg(3)*100.0/255.0,0.0,1.0);
    paper=paper*(1.0-intensity*0.7)+triple(7)*intensity*0.7;
  }
  c=paper/255.0;`,
    },
  ];
};

export const multiLayer: DisplayEffect = (o) => {
  const layers = Number(o.layers);
  if (!Number.isInteger(layers) || layers < 2 || layers > 4) return null;
  const args = [layers, Number(o.grain)];
  for (let j = 0; j < layers; j++) {
    args.push(
      ...fixedPrintPlateOffset(j, layers, Number(o.misregistration)),
      ...rgb(o["color" + (j + 1)]),
    );
  }
  return [
    {
      args,
      native: true,
      extra: stencil(true),
      body: `
  c=vec3f(245,240,235)/255.0;
  for(var layer=0u;layer<4u;layer++){
   if(f32(layer)>=arg(0)){break;}
   let start=2u+5u*layer;
   let q=p-vec2i(i32(arg(start)),i32(arg(start+1u)));
   if(any(q<vec2i(0)) || any(q>=size)){continue;}
   let v=sampleAt(q).rgb;
   let value=0.2126*v.r+0.7152*v.g+0.0722*v.b;
   let tone=1.0/(arg(0)+1.0);
   let cover=clamp(((f32(layer)+2.0)*tone-value)/(2.0*tone),0.0,1.0);
   let hole=clamp((cover-0.0625-0.875*grain(vec2f(p),f32(layer)))*8.0+0.5,0.0,1.0);
   let ink=mix(cover,hole,arg(1))*(1.0+stencil(vec2f(p),f32(layer))*arg(1)*0.6);
   c*=mix(vec3f(1),triple(start+2u),clamp(ink,0.0,1.0));
  }`,
    },
  ];
};
