import {
  getOrderedThresholdMapPreview,
  optionTypes as orderedOptions,
  THRESHOLD_POLARITY,
} from "../filters/ordered";
import type { FilterOptionValues } from "../filters/types";
import { buildNearestLUT } from "../palettes/backend";
import { matchColors } from "./palette";
import type { Pass } from "./device";

const threshold = `
fn thresholdAt(pixel:vec2i,base:u32)->f32{
 let shape=vec2i(i32(arg(base)),i32(arg(base+1u)));
 let scale=vec2i(i32(arg(base+2u)),i32(arg(base+3u)));
 let shift=vec2i(i32(arg(base+4u)),i32(arg(base+5u)));
 let cell=((pixel+shift)/scale)%shape;
 return arg(base+6u+u32(cell.y*shape.x+cell.x));
}`;

export function palettePass(name: string, o: FilterOptionValues, frame: number): Pass | null {
  const palette = o.palette as {
    name?: string;
    options?: { levels?: number; colors?: number[][] };
  };
  const pal = palette?.options;
  if (!pal) return null;
  if (pal.colors?.length) {
    const pass = matchColors(palette, name === "Quantize");
    if (!pass || name === "Quantize") return pass;
    const map = thresholdMap(o, frame);
    if (!map) return null;
    pass.args.push(...map);
    pass.extra += threshold;
    pass.body = `
 let count=u32(arg(0));let first=nearestColor(c,0u);
 let threshold=thresholdAt(p,3u+count*6u);
 let a=working(first);let diff=working(c)-a;
 var second=first;var share=0.0;var least=dot(diff,diff);
 for(var j=0u;j<count;j++){
   let ink=triple(3u+6u*j);let line=working(ink)-a;
   let length2=dot(line,line);if(length2<1e-6){continue;}
   let t=clamp(dot(diff,line)/length2,0.0,1.0);let miss=diff-line*t;
   let cost=dot(miss,miss)+length2*0.02*t*(1.0-t);
   if(cost<least){least=cost;second=ink;share=t;}
 }
 let rises=lum(second)>=lum(first);
 let lighter=select(1.0-share,share,rises)>mix(0.999,0.001,threshold);
 c=select(first,second,lighter==rises);`;
    return pass;
  }
  if (palette.name !== "nearest") return null;
  const levels = pal.levels ?? 256;
  if (!Number.isInteger(levels) || levels < 1 || levels > 256) return null;
  if (levels === 1) return { args: [], body: "c=vec3f(0);" };
  if (name === "Quantize")
    return {
      args: Array.from(buildNearestLUT(levels)),
      body: `
 for(var j=0;j<3;j++){c[j]=arg(u32(round(c[j]*255.0)))/255.0;}`,
    };
  const map = thresholdMap(o, frame);
  if (!map) return null;
  return {
    args: [levels - 1, ...map],
    extra: threshold,
    body: `
 let q=arg(0);let bias=(thresholdAt(p,1u)-0.5)/q;
 var tone=floor((working(c)+bias)*q+0.5)/q;
 if(params[2]>0.0){
  tone=shown(clamp(floor(tone*1e6+0.5)/1e6,vec3f(0),vec3f(1)));
  if(q<255.0){tone=floor(tone*q+0.5)/q;}
 }
 c=tone;`,
  };
}

// Same integer luminance bins as filters/clahe.ts and the GL lookup.
const histogramBin = `
fn bin(rgb:vec3f)->u32{
 let v=vec3u(round(rgb*255.0));
 return (2126u*v.r+7152u*v.g+722u*v.b+5000u)/10000u;
}`;

export function clahe(o: FilterOptionValues, w: number, h: number): Pass[] | null {
  const side = Math.round(Number(o.tileSize) / 4) * 4,
    clip = Number(o.clipLimit);
  if (!Number.isInteger(side) || side < 8 || side > 64 || clip < 1 || clip > 10) return null;
  const nx = Math.ceil(w / side),
    ny = Math.ceil(h / side),
    count = nx * ny;
  const args = [side, nx, ny, Math.max(1, Math.round((clip * side * side) / 256))];
  const scratch = count * 256 * 4;
  return [
    {
      args,
      extra: histogramBin,
      scratch,
      count,
      prepare: true,
      body: `
 let side=i32(arg(0));let n=u32(arg(1));
 let origin=vec2i(i32(i%n),i32(i/n))*side;
 var hist:array<u32,256>;
 let period=max(vec2i(1),2*(size-1));
 for(var j=0;j<side*side;j++){
  let q=(origin+vec2i(j%side,j/side))%period;
  let y=bin(sampleAt(min(q,period-q)).rgb);
  hist[y]++;
 }
 let limit=u32(arg(3));var excess=0u;
 for(var j=0u;j<256u;j++){excess+=hist[j]-min(hist[j],limit);hist[j]=min(hist[j],limit);}
 var rest=excess%256u;let stride=256u/max(1u,rest);
 var sum=0u;
 for(var j=0u;j<256u;j++){
  sum+=hist[j]+excess/256u;
  if(rest>0u&&j%stride==0u){sum++;rest--;}
  tmp[256u*i+j]=(sum*255u+u32(side*side)/2u)/u32(side*side);
 }`,
    },
    {
      args,
      extra: histogramBin,
      scratch,
      body: `
 let y=i32(bin(c));
 let side=i32(arg(0));let span=side*2;
 let delta=max(vec2i(0),p*2+1-side);
 let a=delta/span;
 let b=min(vec2i(i32(arg(1)),i32(arg(2)))-1,a+1);
 let f=delta-a*span;
 let scale=i32(arg(1));
 let off=vec4u((vec4i(a.y,a.y,b.y,b.y)*scale+vec4i(a.x,b.x,a.x,b.x))*256+y);
 let top=i32(tmp[off.x])*(span-f.x)+i32(tmp[off.y])*f.x;
 let bottom=i32(tmp[off.z])*(span-f.x)+i32(tmp[off.w])*f.x;
 let mapped=top*(span-f.y)+bottom*f.y;
 let divisor=max(y,1)*span*span;
 let base=select(vec3i(1),vec3i(round(c*255.0)),y>0);
 c=vec3f((base*mapped+divisor/2)/divisor)/255.0;`,
    },
  ];
}

function thresholdMap(o: FilterOptionValues, frame: number) {
  const sx = o.thresholdMapScaleX,
    sy = o.thresholdMapScaleY,
    phases = o.temporalPhases;
  if (
    typeof sx !== "number" ||
    typeof sy !== "number" ||
    typeof phases !== "number" ||
    !orderedOptions.thresholdMap.options.some(({ value }) => value === o.thresholdMap) ||
    ![sx, sy].every((n) => Number.isInteger(n) && n >= 1 && n <= 5) ||
    !Number.isInteger(phases) ||
    phases < 1 ||
    phases > 8
  )
    return null;
  const {
    thresholdMap: map,
    width: w,
    height: h,
  } = getOrderedThresholdMapPreview(String(o.thresholdMap));
  const phase = frame % phases;
  // The GL texture stores floats before applying Classic polarity.
  const cells = map.flat();
  return [
    w,
    h,
    sx,
    sy,
    Math.floor((phase * w * sx) / phases),
    Math.floor((phase * h * sy) / phases),
    ...(o.thresholdPolarity === THRESHOLD_POLARITY.CLASSIC
      ? cells.map((v) => 1 - Math.fround(v))
      : cells),
  ];
}

// A thread per input pixel would contend on a single counter for a flat
// image. Count in shared memory, then combine a bounded set of histograms.
// The source pixels and the final CDF never have to leave the device.
export function equalize(o: FilterOptionValues, w: number, h: number): Pass[] {
  const channels = o.perChannel ? 3 : 1;
  const groups = Math.min(512, Math.ceil((w * h) / 2048));
  const scratch = (groups + 1) * channels * 256 * 4;
  const args = [channels, groups];
  return [
    {
      group: true,
      count: groups * 256,
      scratch,
      args,
      extra: histogramBin + "\nvar<workgroup> partial:array<atomic<u32>,768>;",
      body: `
    let lane=i%256u;
    let group=i/256u;
    let channels=u32(arg(0));
    let groups=u32(arg(1));
    for(var pos=i;pos<u32(size.x*size.y);pos+=groups*256u){
     let x=src[pos];
     if(channels==1u){
      atomicAdd(&partial[bin(unpack4x8unorm(x).rgb)],1u);
     }else{
      atomicAdd(&partial[x&255u],1u);
      atomicAdd(&partial[256u+((x>>8u)&255u)],1u);
      atomicAdd(&partial[512u+((x>>16u)&255u)],1u);
     }
    }
    workgroupBarrier();
    for(var j=0u;j<channels;j++){
     tmp[((group+1u)*channels+j)*256u+lane]=atomicLoad(&partial[j*256u+lane]);
    }`,
    },
    {
      group: true,
      count: channels * 256,
      args,
      extra: "var<workgroup> combined:array<u32,256>;",
      body: `
    let lane=i%256u;
    let channel=i/256u;
    let stride=u32(arg(0))*256u;
    var total=0u;
    for(var j=1u;j<=u32(arg(1));j++){
     total+=tmp[j*stride+i];
    }
    combined[lane]=total;
    workgroupBarrier();
    if(lane==0u){
     let pixels=u32(size.x*size.y);
     var prefix=0u;
     var first=0u;
     for(var j=0u;j<256u;j++){
      prefix+=combined[j];
      if(first==0u){first=prefix;}
      let span=pixels-first;
      var mapped=j;
      if(span>0u){mapped=((prefix-first)*255u+span/2u)/span;}
      tmp[channel*256u+j]=mapped;
     }
    }`,
    },
    {
      args,
      extra: histogramBin,
      body: `
    if(arg(0)==3.0){
     let rgb=vec3u(round(c*255.0));
     c=vec3f(f32(tmp[rgb.x]),f32(tmp[256u+rgb.y]),f32(tmp[512u+rgb.z]))/255.0;
    }else{
     let y=lum(c);
     let mapped=f32(tmp[bin(c)])/255.0;
     let scaled=clamp(c*(mapped/max(y,1e-6)),vec3f(0),vec3f(1));
     c=mix(vec3f(mapped),scaled,clamp(y*50.0,0.0,1.0));
    }`,
    },
  ];
}
