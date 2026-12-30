import type { Pass } from "./device";
import { LEVEL_BYTE_WGSL } from "../palettes/nearest";
import type { FilterOptionValues } from "../filters/types";
import { animeLookId } from "../filters/animeProductionContracts";
import { cyanotypeGrainAmplitude } from "../filters/physicalImagingQualityContracts";

// Shadow, middle and highlight RGB multipliers in animeLookId order.
const tints = [
  [0.86, 0.98, 1.1, 1, 1, 1, 1.08, 1.035, 0.92],
  [0.78, 1.03, 1.18, 0.98, 1.02, 1.06, 1.11, 1.055, 0.92],
  [0.83, 0.91, 1.13, 1.06, 1, 0.91, 1.18, 1.075, 0.78],
  [0.68, 0.83, 1.2, 0.87, 0.94, 1.08, 1.08, 0.96, 1.08],
  [0.64, 0.78, 1.22, 1.01, 0.84, 1.12, 1.18, 0.9, 1.08],
  [0.98, 0.84, 1.16, 1.08, 0.95, 1.02, 1.14, 0.98, 1.02],
  [0.92, 0.98, 0.94, 1.07, 1.01, 0.88, 1.1, 1.05, 0.84],
  [0.76, 0.99, 1.16, 0.88, 1.01, 1.06, 0.95, 1.03, 1.05],
];
// Keep tints as shader constants like the WebGL profiles. Loading each
// channel from storage can shift a half-level tie before a rim light.
const profileTable = `const profiles = array<mat3x3f, ${tints.length}>(
  ${tints.map((rgb) => `mat3x3f(${rgb.join(",")})`).join(",\n  ")}
);`;

export function animeGrade(o: FilterOptionValues): Pass[] | null {
  const look = animeLookId(o.look);
  if (!tints[look]) return null;
  const dusk = look === 3 ? 1.35 : look === 4 ? 1.7 : look === 7 ? 1.12 : 1;
  return [
    {
      native: true,
      args: [
        Number(o.blackPoint),
        Number(o.whitePoint),
        Number(o.contrast),
        Number(o.midtoneLift),
        Number(o.highlightRollOff),
        dusk,
        Number(o.vibrance),
        Number(o.chromaDensity),
        look === 7 ? 0.72 : 1,
        Number(o.shadowCool),
        Number(o.highlightWarm),
        Number(o.skinProtect),
        Number(o.mix),
        look,
      ],
      extra: profileTable,
      body: `
 let tint=profiles[u32(arg(13))];
 let y=lum(c);
 let black=arg(0)/255.0;
 let white=max(black+1.0/255.0,arg(1)/255.0);
 var t=clamp((y-black)/(white-black),0.0,1.0);
 t=pow(clamp(0.5+(t-0.5)*(1.0+arg(2)),0.0,1.0),exp(-arg(3)*1.8));
 let shoulder=1.0-pow(max(0.0,1.0-t),1.0/(1.0+arg(4)*0.75));
 t=pow(mix(t,shoulder,arg(4)*0.7),arg(5));
 var base=vec3f(t);
 if(y>0.0001){base=clamp(c*(t/y),vec3f(0),vec3f(1));}
 let shadow=1.0-smoothstep(0.16,0.58,t);
 let high=smoothstep(0.54,0.91,t);
 let mid=max(0.0,1.0-shadow-high);
 let s=max(base.r,max(base.g,base.b))-min(base.r,min(base.g,base.b));
 let gain=(1.0+arg(6)*(1.0-s)*0.72+arg(7)*s*(1.0-t)*0.38)*arg(8);
 var grade=max(vec3f(0),t+(base-t)*gain);
 grade*=mix(vec3f(1),tint[0],shadow*arg(9));
 grade*=mix(vec3f(1),tint[1],mid*0.7);
 grade*=mix(vec3f(1),tint[2],high*arg(10));
 grade=mix(grade,grade*(t/max(lum(grade),0.0001)),0.68);
 let cr=c.r-y;
 let cb=c.b-y;
 let warm=smoothstep(0.025,0.09,cr)*(1.0-smoothstep(0.3,0.42,cr));
 let blue=smoothstep(-0.3,-0.035,cb)*(1.0-smoothstep(-0.035,0.025,cb));
 let order=smoothstep(0.0,0.055,c.r-c.g)*smoothstep(-0.035,0.05,c.g-c.b);
 grade=mix(grade,base,warm*blue*order*arg(11)*0.78);
 c=mix(c,clamp(grade,vec3f(0),vec3f(1)),arg(12));`,
    },
  ];
}

// Film grain is anchored in lower-left texture coordinates like the GL pass.
const grain = `
 fn hash21(point:vec2f)->f32{
   var v=fract(point.xyx*0.1031);
   v+=dot(v,v.yzx+33.33);
   return fract((v.x+v.y)*v.z);
 }`;

export function infrared(o: FilterOptionValues): Pass[] {
  return [
    {
      args: [
        Number(o.foliageResponse),
        Number(o.skySuppression),
        Number(o.falseColor),
        Number(o.contrast),
        Number(o.grain),
        Number(o.intensity),
      ],
      extra: grain,
      body: `
 let pixel=vec2f(f32(p.x),f32(size.y-1-p.y));
 let source=light(c);
 let green=max(0.0,source.g-(source.r+source.b)*0.5);
 let sky=smoothstep(0.02,0.3,source.b-max(source.r,source.g));
 var nir=clamp(lum(source)*0.6+source.r*0.25+source.g*0.15+green*3.5*max(0.0,arg(0)),0.0,1.0);
 nir*=1.0-sky*clamp(arg(1),0.0,1.0);
 var film=screen(mix(vec3f(nir),vec3f(nir,source.r,source.g),clamp(arg(2),0.0,1.0)));
 film=clamp((film-0.5)*arg(3)+0.5,vec3f(0),vec3f(1));
 let noise=(hash21(pixel)+hash21(pixel*1.731+19.17)-1.0)*arg(4);
 film=light(clamp(film+noise,vec3f(0),vec3f(1)));
 c=screen(mix(source,film,clamp(arg(5),0.0,1.0)));`,
    },
  ];
}
export function cyanotype(o: FilterOptionValues): Pass[] | null {
  const hi = o.highlightColor,
    lo = o.shadowColor;
  if (!Array.isArray(hi) || !Array.isArray(lo) || hi.length < 3 || lo.length < 3) return null;
  return [
    {
      args: [
        Number(o.exposure),
        Number(o.contrast),
        +!!o.invert,
        Number(o.blueDensity),
        Number(o.wash),
        cyanotypeGrainAmplitude(Number(o.grain)),
        Number(o.fiberTexture),
        Number(o.paperTint),
        ...hi.slice(0, 3).map((v) => v / 255),
        ...lo.slice(0, 3).map((v) => v / 255),
      ],
      extra:
        grain +
        `
 fn valueNoise(point:vec2f)->f32{
   let q=floor(point);
   let f=fract(point);
   let v=f*f*(3.0-2.0*f);
   let a=mix(hash21(q),hash21(q+vec2f(1,0)),v.x);
   let b=mix(hash21(q+vec2f(0,1)),hash21(q+1.0),v.x);
   return mix(a,b,v.y);
 }`,
      body: `
 let pixel=vec2f(f32(p.x),f32(size.y-1-p.y));
 let shifted=clamp(screen(vec3f(lum(light(c)))).x+arg(0)*0.35,0.0,1.0);
 let signal=clamp((shifted-0.5)*arg(1)+0.5,0.0,1.0);
 var density=select(1.0-signal,signal,arg(2)>0.0)*arg(3);
 density=mix(density,smoothstep(0.07,0.78,density),arg(4)*0.72);
 let mask=4.0*density*(1.0-density);
 density=clamp(density+(hash21(pixel+19.0)-0.5)*arg(5)*mask,0.0,1.0);
 let along=sin(pixel.x*0.12+valueNoise(pixel/29.0)*5.5)*0.5+0.5;
 let across=sin(pixel.y*0.21+valueNoise(pixel.yx/17.0)*4.2)*0.5+0.5;
 let fiber=along*0.65+across*0.35-0.5;
 density=clamp(density+fiber*arg(6)*0.075*mask,0.0,1.0);
 var paper=mix(triple(8),vec3f(0.973,0.953,0.902),arg(7));
 paper*=1.0+fiber*arg(6)*0.04;
 let blue=triple(11)*mix(0.88,1.08,valueNoise(pixel*0.18+7.0));
 c=mix(paper,blue,density);`,
    },
  ];
}

const grainFactor = `
 fn grainFactor(value:f32,n:f32)->f32{
   let density=-2.2*log(max(value,1.0/255.0))/2.302585;
   return exp(n*0.63*sqrt(max(density,0.0)+0.04));
 }`;
export function filmGrain(o: FilterOptionValues, _w: number, _h: number, frame: number): Pass[] {
  return [
    {
      args: [
        Number(o.amount),
        Math.max(1, Number(o.size)),
        +!!o.monochrome,
        ((frame * 7919) % 1_000_000) * 0.001,
      ],
      extra:
        `
 fn grainAt(point:vec2f,seed:f32)->f32{
   var q=fract(point*vec2f(443.897,441.423)+seed);
   q+=dot(q,q.yx+19.19);
   return fract((q.x+q.y)*q.x);
 }
 fn valueNoise(point:vec2f,seed:f32)->f32{
   let q=floor(point);
   let f=fract(point);
   let v=f*f*(3.0-2.0*f);
   let a=mix(grainAt(q,seed),grainAt(q+vec2f(1,0),seed),v.x);
   let b=mix(grainAt(q+vec2f(0,1),seed),grainAt(q+1.0,seed),v.x);
   return mix(a,b,v.y);
 }
 fn densityNoise(q:vec2f,s:f32)->f32{
   let sum=valueNoise(q,s)+valueNoise(q+vec2f(19.1,7.3),s+11.0)
     +valueNoise(q+vec2f(3.7,29.9),s+29.0)+valueNoise(q+vec2f(41.3,17.7),s+47.0);
   return (sum-2.0)*0.5;
 }` + grainFactor,
      body: `
 let q=vec2f(p)/arg(1);
 let l=lum(c);
 let seed=arg(3);
 var noise=vec3f(densityNoise(q,seed));
 var tone=vec3f(l);
 if(arg(2)==0.0){
   tone=c;
   let dye=vec3f(densityNoise(q,seed+101.0),densityNoise(q,seed+211.0),densityNoise(q,seed+307.0));
   noise=mix(noise,dye,0.35);
 }
 noise*=arg(0);
 c*=vec3f(grainFactor(tone.r,noise.r),grainFactor(tone.g,noise.g),grainFactor(tone.b,noise.b));`,
    },
  ];
}

export function polaroid(o: FilterOptionValues): Pass[] {
  return [
    {
      args: [
        Number(o.saturation),
        Number(o.fadedBlacks),
        Number(o.warmth),
        Number(o.grain),
        Number(o.vignette),
      ],
      extra: grainFactor,
      body: `
 if(arg(4)>0.0){
   let center=res*0.5;
   let d=length((vec2f(p)-center)/center);
   c*=1.0-arg(4)*d*d*0.5;
 }
 let base=c*255.0;
 let y=lum(base);
 c=(y+(base-y)*arg(0))/255.0;
 c+=(arg(1)/255.0)*(1.0-c);
 let before=lum(c);
 c*=1.0+arg(2)*vec3f(0.12,0.035,-0.12);
 let after=lum(c);
 if(after>0.000001){c*=before/after;}
 if(arg(3)>0.0){
   let seed=u32(p.x*31+p.y*997+42)+0x6D2B79F5u;
   var t=(seed^(seed>>15u))*(1u|seed);
   t=((t^(t>>7u))*(61u|t))^t;
   let v=f32(t^(t>>14u))/4294967296.0;
   c*=grainFactor(lum(c),(v-0.5)*arg(3)*2.4);
 }`,
    },
  ];
}

export function scanline(o: FilterOptionValues): Pass[] | null {
  const palette = o.palette as
    | { name?: string; options?: { levels?: number; colors?: unknown[] } }
    | undefined;
  if (palette?.name !== "nearest" || palette.options?.colors?.length) return null;
  const levels = palette.options?.levels ?? 256;
  if (!Number.isInteger(levels) || levels < 1 || levels > 256) return null;
  const mode = o.mode === "DARKEN" ? 1 : o.mode === "RGB_SUBLINES" ? 2 : 0;
  return [
    {
      args: [
        mode,
        Number(o.visibleScanlines),
        Number(o.beamMinWidth),
        Number(o.beamMaxWidth),
        Number(o.beamStrength),
        Number(o.gap),
        Number(o.height),
        Number(o.intensity),
        Number(o.lineHeight),
        Number(o.brightness),
        levels - 1,
      ],
      extra:
        LEVEL_BYTE_WGSL +
        `
 fn normalArea(z:f32)->f32{
   return 1.0/(1.0+exp(-1.5976*z-0.070565992*z*z*z));
 }
 fn beamShare(away:f32,height:f32,sigma:f32)->f32{
   let width=max(0.01,sigma);
   return (normalArea((away+0.5*height)/width)-normalArea((away-0.5*height)/width))/height;
 }`,
      body: `
 let y=f32(p.y);
 if(arg(0)==0.0){
   let lines=min(arg(1),res.y);
   let pitch=lines/res.y;
   let position=(y+0.5)*pitch;
   var raster=vec3f(0);
   for(var k=-2;k<=2;k++){
     let line=floor(position)+f32(k);
     if(line<0.0||line>=lines){continue;}
     var signal=vec3f(0);
     for(var j=-1;j<=1;j++){
       signal+=sampleAt(vec2i(p.x,i32(floor((line+0.5+f32(j)/3.0)/pitch-0.0017)))).rgb;
     }
     let emitted=pow(signal/3.0,vec3f(2.4));
     let sigma=mix(arg(2),max(arg(2),arg(3)),sqrt(clamp(lum(emitted),0.0,1.0)));
     raster+=emitted*beamShare(position-line-0.5,pitch,sigma);
   }
   c=pow(clamp(mix(pow(c,vec3f(2.4)),raster,arg(4)),vec3f(0),vec3f(1)),vec3f(1.0/2.4));
 }else if(arg(0)==1.0){
   if(y%arg(5)<arg(6)){c*=arg(7);}
 }else{
   let channel=i32(floor(y/max(1.0,arg(8))))%3;
   let v=floor(c[channel]*255.0*arg(9)+0.5)/255.0;
   c=vec3f(0);
   c[channel]=v;
 }
 if(arg(10)>0.0){c=levelByte(floor(clamp(c,vec3f(0),vec3f(1))*arg(10)+0.5),arg(10));}
 else{c=vec3f(0);}`,
    },
  ];
}
