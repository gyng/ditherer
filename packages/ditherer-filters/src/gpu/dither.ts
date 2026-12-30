import { gradientArgs, gradientMath } from "../filters/ditherGradientMath";
import { BAYER_4X4 } from "../filters/ditherGradient";
import {
  DITHER_LEVELS_WGSL,
  ditherColorsOf,
  hash32,
  SPREAD_COST,
  triangleSeed,
} from "../filters/ditherLevelsContracts";
import { PATTERN_SIZE, thresholdPattern } from "../filters/thresholdMap";
import type { FilterOptionValues } from "../filters/types";
import type { Pass } from "./device";
import { postPalette } from "./palette";

const bayer = `
fn bayer(p:vec2i)->f32{
 let tile=array<i32,16>(${BAYER_4X4.flat().join(",")});
 return (f32(tile[(p.y%4)*4+p.x%4])+0.5)/16.0-0.5;
}`;

function edge(o: FilterOptionValues): Pass[] {
  return [
    {
      args: [Math.max(1, Math.floor(Number(o.levels)) - 1), Number(o.protection)],
      native: true,
      extra: bayer + DITHER_LEVELS_WGSL,
      body: `
 var edge=0.0;
 for(var j=0;j<4;j++){
   let d=array<vec2i,4>(vec2i(1,0),vec2i(-1,0),vec2i(0,1),vec2i(0,-1));
   edge=max(edge,length(c-sampleAt(p+d[j]).rgb));
 }
 let t=bayer(p)*(1.0-smoothstep(0.03,0.45,edge)*arg(1)*0.01);
 if(params[2]>0.0){c=pickLevel(c,vec3f(arg(0)),vec3f(0.5-t),false);}
 else{c=floor(c*arg(0)+0.5+t)/arg(0);}`,
    },
  ];
}

function gradient(o: FilterOptionValues, w: number, h: number): Pass[] | null {
  const args = gradientArgs(o, w, h);
  const palette = postPalette(o.palette, args.length);
  if (!palette || !args.every(Number.isFinite)) return null;
  // With linear light the pattern itself picks the inks, as in the WebGL pass.
  const colors = ditherColorsOf(o.palette);
  const levels = (o.palette as { options?: { levels?: number } })?.options?.levels ?? 256;
  const at = args.length + palette.args.length;
  const inks = [levels - 1, colors?.length ?? 0];
  for (const ink of colors ?? []) inks.push(ink[0] / 255, ink[1] / 255, ink[2] / 255);
  return [
    {
      args: args.concat(palette.args, inks),
      native: true,
      extra:
        gradientMath("wgsl") +
        `
 fn brightnessAt(p:vec2i)->i32{
   return i32(dot(round(sampleAt(p).rgb*255.0),vec3f(2126.0,7152.0,722.0)));
 }` +
        palette.extra +
        DITHER_LEVELS_WGSL,
      body: `
 let center=brightnessAt(p);
 let neighbors=brightnessAt(p+vec2i(1,0))+brightnessAt(p-vec2i(1,0))+
               brightnessAt(p+vec2i(0,1))+brightnessAt(p-vec2i(0,1));
 let edge=detailAt(center,neighbors);
 let t=toneAt(p.x,p.y,center,edge);
 let rank=array<i32,16>(${BAYER_4X4.flat().join(",")})[(p.y%4)*4+p.x%4];
 var bias=biasAt(rank,edge);
 let noise=vec3f(0.5-f32(bias)/4194304.0);
 let inLight=${palette.body !== ""} && params[2]>0.0;
 if(inLight){bias=0;}
 for(var j=0;j<3;j++){
   c[j]=f32(gradientByte(j,i32(round(c[j]*255.0)),t,edge,bias))/255.0;
 }
 if(inLight){
   ${
     colors
       ? inkChoice(false, at + 1)
       : levels < 2
         ? "c=vec3f(0);"
         : `c=pickLevel(c,vec3f(arg(${at}u)),noise,false);`
   }
 }else{
   ${palette.body}
 }`,
    },
  ];
}

function threshold(o: FilterOptionValues): Pass[] | null {
  const args = [Math.max(1, Number(o.scale)), ...thresholdPattern(String(o.pattern))];
  const palette = postPalette(o.palette, args.length);
  if (!palette) return null;
  return [
    {
      args: args.concat(palette.args),
      extra: palette.extra,
      body: `
 let tile=vec2u(vec2f(p)/arg(0))%${PATTERN_SIZE}u;
 let limit=arg(1u+tile.y*${PATTERN_SIZE}u+tile.x);
 let rgb=working(c);
 let intensity=0.2126*rgb.r+0.7152*rgb.g+0.0722*rgb.b;
 c=vec3f(select(0.0,1.0,intensity>limit));
 ${palette.body}`,
    },
  ];
}

const randomNoise = `
fn random01(h0:u32)->f32{
 var h=(h0^(h0>>15u))*2246822519u;
 h=(h^(h>>13u))*3266489917u;
 h^=h>>16u;
 return f32(h>>8u)/16777216.0;
}`;

// Select the nearest ink, then the best mixture of it and another ink.
// Like dl_pickColor, both searches use the current working color space.
const inkChoice = (triangle: boolean, at = 3) => `
 var first=vec3f(0);var a=vec3f(0);
 let targetColor=working(c);
 let inks=u32(arg(${at}));
 var best=1e9;
 for(var j=0u;j<inks;j++){
   let ink=triple(${at + 1}u+3u*j);
   let v=working(ink);
   let d=targetColor-v;
   let dist=dot(d,d);
   if(dist<best){best=dist;a=v;first=ink;}
 }
 var second=first;
 var share=0.0;
 best=1e9;
 for(var j=0u;j<inks;j++){
   let ink=triple(${at + 1}u+3u*j);
   let axis=working(ink)-a;
   let len2=dot(axis,axis);
   if(len2<1e-8){continue;}
   let t=clamp(dot(targetColor-a,axis)/len2,0.0,1.0);
   let d=targetColor-a-axis*t;
   let cost=dot(d,d)+${SPREAD_COST}*t*(1.0-t)*len2;
   if(cost<best){best=cost;second=ink;share=t;}
 }
 if(${triangle} && share>0.0){
   let line=second-first;
   let t=clamp(dot(c-first,line)/dot(line,line),0.0,1.0);
   share=triangularCdf(vec3f(t)).x;
   if(params[2]>0.0){
     let aim=light(mix(first,second,share));
     let axis=light(second)-a;
     share=dot(aim-a,axis)/dot(axis,axis);
   }
 }
 c=select(first,second,share>noise.x);`;

function noiseDither(o: FilterOptionValues, frame: number, triangle: boolean): Pass[] | null {
  const seed = triangle
    ? triangleSeed(Number(o.seed), o.animateNoise === false ? 0 : frame)
    : hash32(frame + 1);
  const palette = o.palette as { options?: { levels?: number } };
  const levels = palette?.options?.levels ?? (triangle ? 256 : 2);
  const colors = ditherColorsOf(o.palette);
  if (!Number.isInteger(levels) || levels < 1 || levels > 256) return null;
  if (!colors && levels === 1) return [{ args: [], body: "c=vec3f(0);" }];
  // Two exact 16-bit halves avoid losing the low bits of a 32-bit seed
  // while uploading float uniforms. Unsigned WGSL arithmetic wraps like GLSL.
  const args = [seed & 65535, seed >>> 16, Math.max(1, levels - 1), colors?.length ?? 0];
  for (const ink of colors ?? []) {
    if (!Array.isArray(ink) || ink.length < 3) return null;
    args.push(ink[0] / 255, ink[1] / 255, ink[2] / 255);
  }
  return [
    {
      args,
      native: true,
      extra: (triangle ? "" : randomNoise) + DITHER_LEVELS_WGSL,
      body: `
 let seed=u32(arg(0))|(u32(arg(1))<<16u);
 let h=seed+u32(p.x)*374761393u+u32(p.y)*668265263u;
 ${
   triangle
     ? `
 let v=(h^(h>>13u))*1274126177u;
 let noise=vec3f(f32(v^(v>>16u))/4294967296.0);`
     : o.grayscale
       ? `
 let rgb=working(c);c=shown(vec3f((rgb.r+rgb.g+rgb.b)/3.0));
 let noise=vec3f(random01(h));`
       : `
 let noise=vec3f(random01(h),random01(h+2246822519u),random01(h+198677742u));`
 }
 ${colors ? inkChoice(triangle) : `c=pickLevel(c,vec3f(arg(2)),noise+1e-6,${triangle});`}`,
    },
  ];
}

export const ditherEffects: Record<
  string,
  (o: FilterOptionValues, w: number, h: number, frame: number) => Pass[] | null
> = {
  "Dither Gradient": gradient,
  "Edge-aware Dither": edge,
  Random: (o, _w, _h, frame) => noiseDither(o, frame, false),
  "Triangle dither": (o, _w, _h, frame) => noiseDither(o, frame, true),
  "Threshold Map": threshold,
};
