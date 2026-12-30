import { ntsc } from "./ntsc";
import { pixelScatter } from "./scatter";
import { frameSeed, mulberryWord } from "./random";
import { glitchRegions } from "../filters/glitchBlocks";
import { jitterOffsets } from "../filters/jitter";
import type { FilterOptionValues } from "../filters/types";
import type { Pass } from "./device";
import { scanShift } from "./streamDamage";

function jitter(o: FilterOptionValues, w: number, h: number, frame: number): Pass[] | null {
  const values = {
    jitterX: Number(o.jitterX),
    jitterY: Number(o.jitterY),
    jitterXSpread: Number(o.jitterXSpread),
    jitterYSpread: Number(o.jitterYSpread),
  };
  if (Object.values(values).some((v) => !Number.isFinite(v) || v < 0)) return null;
  const { jitterXMap, jitterYMap } = jitterOffsets(w, h, frame, values);
  // Large carry factors can overflow a signed texel coordinate. Leave
  // those settings to the renderer which produced the original look.
  const unsafe = (v: number) => v < 0 || v > 2147483520 - Math.max(w, h);
  if (jitterXMap.some(unsafe) || jitterYMap.some(unsafe)) return null;
  return [
    {
      args: [...jitterYMap, ...jitterXMap],
      prepare: true,
      body: `
 let offset=vec2i(i32(arg(u32(size.x+p.y))),i32(arg(u32(p.x))));
 let q=(p+offset)%size;
 dst[i]=src[indexAt(q)];`,
    },
  ];
}

// Only exact luma ties can disagree with the CPU's three double-precision
// products. Account for every such dark pixel: one missed random draw
// would shift the whole rest of the stream.
function darkTies(threshold: number) {
  const colors: number[] = [];
  for (let r = 0; r < 256; r++) {
    const left = threshold * 10000 - 2126 * r;
    const lo = Math.max(0, Math.ceil((left - 722 * 255) / 7152));
    const hi = Math.min(255, Math.floor(left / 7152));
    for (let g = lo; g <= hi; g++) {
      const b = (left - 7152 * g) / 722;
      if (Number.isInteger(b) && 0.2126 * r + 0.7152 * g + 0.0722 * b < threshold)
        colors.push(r | (g << 8) | (b << 16));
    }
  }
  return colors;
}

const driftSource = `
fn pixel(line:u32,j:u32)->u32{
 let size=vec2u(dims());
 return select(line*size.x+j,j*size.x+line,arg(0)>0.0);
}
fn brightness(rgb:u32)->u32{
 return (rgb&255u)*2126u+((rgb>>8u)&255u)*7152u+((rgb>>16u)&255u)*722u;
}
fn dark(rgb:u32,v:u32)->bool{
 if(v!=u32(arg(3))){return v<u32(arg(3));}
 for(var k=0u;k<u32(arg(6));k++){
   if((rgb&0xffffffu)==u32(arg(7u+k))){return true;}
 }
 return false;
}
`;
const driftMath =
  mulberryWord +
  `
// Keep a whole pixel and 32 fractional bits. Even tiny errors in an
// accumulated float can move a hard edge by one pixel. Multiply the
// brightness deficit by (1 + noise) / 5,100,000 in 14-bit limbs so the
// carries and the division by 159375 (= 5,100,000 / 32) fit in u32.
fn advance(v:vec2u,deficit:u32,noise:u32)->vec2u{
 let x=deficit*u32(arg(2));
 let xl=x&16383u;
 let xh=x>>14u;
 let a=noise&16383u;
 let b=(noise>>14u)&16383u;
 let d=16u+(noise>>28u);
 let p0=xl*a;
 let p1=(p0>>14u)+xh*a+xl*b;
 let p2=(p1>>14u)+xh*b+xl*d;
 let p3=(p2>>14u)+xh*d;
 let divisor=159375u;
 let t2=((p3%divisor)<<14u)+(p2&16383u);
 let t1=((t2%divisor)<<14u)+(p1&16383u);
 let t0=((t1%divisor)<<14u)+(p0&16383u);
 let q3=p3/divisor;
 let q2=t2/divisor;
 let q1=t1/divisor;
 let q0=t0/divisor;
 let whole=(q3<<5u)|(q2>>9u);
 let fraction=(q2<<23u)|(q1<<9u)|(q0>>5u);
 let sum=v.y+fraction;
 return vec2u(v.x+whole+u32(sum<v.y),sum);
}
fn slow(v:vec2u)->vec2u{
 // Multiply by nine tenths with the same precision.
 let a=(v.y&65535u)*9u+5u;
 let b=(v.y>>16u)*9u+(a>>16u);
 let d=v.x*9u+(b>>16u);
 let hi=((d%10u)<<16u)+(b&65535u);
 let lo=((hi%10u)<<16u)+(a&65535u);
 return vec2u(d/10u,((hi/10u)<<16u)|(lo/10u));
}
`;

function pixelDrift(o: FilterOptionValues, w: number, h: number, frame: number): Pass[] | null {
  const threshold = Number(o.threshold),
    strength = Number(o.strength);
  if (
    !Number.isInteger(threshold) ||
    threshold < 0 ||
    threshold > 255 ||
    !Number.isInteger(strength) ||
    strength < 0 ||
    strength > 50 ||
    Math.max(w, h) > 8192
  )
    return null;
  const positive = o.direction === "DOWN" || o.direction === "RIGHT";
  const vertical = o.direction === "DOWN" || o.direction === "UP";
  const count = vertical ? w : h;
  const ties = darkTies(threshold);
  const args = [
    +vertical,
    +positive,
    strength,
    threshold * 10000,
    ...frameSeed(frame),
    ties.length,
    ...ties,
  ];
  const common = { count, scratch: count * 4, args, prepare: true };
  // The first pass counts random draws per line. The second can start
  // each line at exactly its place in the seeded sequence, then process
  // its pixels in order so the last arrival wins every collision.
  return [
    {
      ...common,
      extra: driftSource,
      body: `
 let len=u32(select(size.x,size.y,arg(0)>0.0));
 var draws=0u;
 for(var j=0u;j<len;j++){
   let rgb=src[pixel(i,j)];
   draws+=u32(dark(rgb,brightness(rgb)));
 }
 tmp[i]=draws;`,
    },
    {
      ...common,
      extra: driftSource + driftMath,
      body: `
 let len=u32(select(size.x,size.y,arg(0)>0.0));
 let positive=arg(1)>0.0;
 var skip=0u;
 for(var j=0u;j<i;j++){skip+=tmp[j];}
 var seed=(u32(arg(4))|(u32(arg(5))<<16u))+skip*0x6d2b79f5u;
 var drift=vec2u(0);
 for(var j=0u;j<len;j++){
   let loc=select(j,len-1u-j,positive);
   let at=pixel(i,loc);
   let rgb=src[at];
   dst[at]=rgb;
   let value=brightness(rgb);
   if(dark(rgb,value)){
      seed+=0x6d2b79f5u;
      drift=advance(drift,2550000u-value,randomWord(seed));
   }else{drift=slow(drift);}
   let dist=drift.x+(drift.y>>31u);
   if(dist>0u){
     let dest=select(loc-min(loc,dist),min(len-1u,loc+dist),positive);
     dst[pixel(i,dest)]=rgb;
   }
 }`,
    },
  ];
}

function tear(o: FilterOptionValues, _w: number, h: number, frame: number): Pass[] | null {
  const offset = Number(o.tearOffset),
    field = Number(o.fieldShift),
    row = Math.round(h * Number(o.tearPosition));
  if (
    !Number.isInteger(offset) ||
    offset < 0 ||
    offset > 100 ||
    !Number.isInteger(field) ||
    field < 0 ||
    field > 20 ||
    row < 0 ||
    row > h
  )
    return null;
  return [
    {
      args: [offset, field, row, ((frame * 7919 + 31337) % 1000000) * 0.001],
      prepare: true,
      body: `
 let y=f32(p.y);
 let k=select(y+7.0,y,y>arg(2));
 let n=fract(sin(k*12.9898+arg(3))*43758.5453);
 var shift=(p.y%2)*i32(arg(1));
 if(y>arg(2)){shift+=i32(arg(0)+floor(n*arg(0)*0.3));}
 else if(abs(y-arg(2))<5.0){
    shift+=i32(floor(arg(0)*(1.0-abs(y-arg(2))/5.0)+n*10.0));
 }
 let x=((p.x-shift)%size.x+size.x)%size.x;
 dst[i]=src[indexAt(vec2i(x,p.y))];`,
    },
  ];
}

function glitch(o: FilterOptionValues, w: number, h: number): Pass[] | null {
  // A set-rate pattern without media time uses a wall clock. Its reference
  // and candidate cannot be guaranteed to address the same damage frame.
  if (o.newDamage === "rate" && o._mediaTime === undefined && o._playbackTime === undefined)
    return null;
  const { blocks } = glitchRegions(w, h, o);
  const args = [blocks.length];
  // Later damage wins, so scan from newest and stop at the first hit.
  for (let j = blocks.length - 1; j >= 0; j--) {
    const { dstX, dstY, srcX, srcY, bw, bh, chOff } = blocks[j];
    args.push(dstX, dstY, bw, bh, srcX, srcY, chOff);
  }
  return [
    {
      args,
      prepare: true,
      body: `
 var pixel=src[i];
 for(var j=0u;j<u32(arg(0));j++){
   let start=1u+7u*j;
   let local=p-vec2i(i32(arg(start)),i32(arg(start+1u)));
   let span=vec2i(i32(arg(start+2u)),i32(arg(start+3u)));
   if(all(local>=vec2i(0))&&all(local<span)){
      let q=local+vec2i(i32(arg(start+4u)),i32(arg(start+5u)));
      let red=q+vec2i(i32(arg(start+6u)),0);
      pixel=(src[indexAt(q)]&0xffffff00u)|(src[indexAt(red)]&255u);
      break;
   }
 }
 dst[i]=pixel;`,
    },
  ];
}

export const videoGlitch = {
  "VHS / NTSC": ntsc,
  "Glitch Blocks": glitch,
  "Interlace Tear": tear,
  Jitter: jitter,
  "Pixel Drift": pixelDrift,
  "Pixel Scatter": pixelScatter,
  "Scan Line Shift": scanShift,
};
