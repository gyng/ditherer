import type { FilterOptionValues } from "../filters/types";
import type { Pass } from "./device";
import { frameSeed, mulberryWord } from "./random";

// One missing edge shifts the seeded sequence for every later pixel.
// Quantize the same weighted luma as computeLuminance to its Float32
// spacing, then retain 21 fractional bits for the signed Sobel response.
// Four full-scale samples still fit in an i32.
const luminance = `
 let v=(src[i]&255u)*2126u+((src[i]>>8u)&255u)*7152u+((src[i]>>16u)&255u)*722u;
 let power=firstLeadingBit(max(4u,v/10000u))-2u;
 let hi=v<<(15u-power);
 let rounded=(hi/625u)*4u+((hi%625u)*4u+312u)/625u;
 tmp[i]=rounded<<power;
 tmp[u32(size.x*size.y)+i]=0u;`;

const wide = `
fn highProduct(a:u32,b:u32)->u32{
 let lo=(a&65535u)*(b&65535u);
 let m1=(a>>16u)*(b&65535u)+(lo>>16u);
 let m2=(a&65535u)*(b>>16u)+(m1&65535u);
 return (a>>16u)*(b>>16u)+(m1>>16u)+(m2>>16u);
}
`;
const sobel = `
fn gradient(j:u32,w:u32)->vec2i{
 let tl=value(j-w-1u); let tr=value(j-w+1u);
 let bl=value(j+w-1u); let br=value(j+w+1u);
 return vec2i(tr-tl+2*(value(j+1u)-value(j-1u))+br-bl,
   bl-tl+2*(value(j+w)-value(j-w))+br-tr);
}`;
const eligible = `
 let n=u32(size.x*size.y);
 var flag=0u;
 if(all(p>vec2i(0))&&all(p<size-1)){
   let d=vec2u(abs(gradient(i,u32(size.x))));
   let square=d*d;
   let high=highProduct(d.x,d.x)+highProduct(d.y,d.y)+u32(square.x+square.y<square.y);
   flag=u32(high>=u32(arg(0)));
 }
 tmp[2u*n+i]=flag;`;

const random =
  mulberryWord +
  `
fn draw(index:u32)->u32{
 let seed=u32(arg(2))|(u32(arg(3))<<16u);
 return randomWord(seed+(index+1u)*0x6d2b79f5u);
}
fn accepted(index:u32)->u32{
 let limit=u32(arg(4))|(u32(arg(5))<<16u);
 return u32(draw(index)<=limit);
}
`;
// Edge pixels consume one random word for density and, only on success,
// one more for distance. Count chunks independently for both possible
// states at each boundary: start a new edge or finish the previous one.
const counts = `
 let n=u32(size.x*size.y);
 let base=4u*n+3u*i;
 var count=0u;
 for(var j=i*64u;j<min(n,i*64u+64u);j++){
    let k=2u*n+j;
    count+=tmp[k];
    if(tmp[k]>0u){tmp[k]=count;}
 }
 tmp[base]=count;
 var skip=vec2u(0u,1u);
 var used=vec2u(0u);
 for(var k=0u;k<128u;k++){
    let take=1u-skip;
    used+=take;
    skip=take*accepted(i*128u+k);
 }
 tmp[base+1u]=used.x*2u+skip.x;
 tmp[base+2u]=used.y*2u+skip.y;`;
// Propagate only the per-chunk counts, not pixel values or random words.
const prefix = `
 let n=u32(size.x*size.y);
 var edges=0u;
 var cursor=0u;
 for(var j=0u;j<(n+63u)/64u;j++){
   let base=4u*n+3u*j;
   let step=tmp[base+1u+(cursor&1u)];
   let count=tmp[base];
   tmp[base]=edges;
   tmp[base+1u]=cursor;
   edges+=count;
   cursor=(cursor&0xfffffffeu)+step;
 }`;
const stream = `
 let n=u32(size.x*size.y);
 let cursor=tmp[4u*n+3u*i+1u];
 var ordinal=cursor>>1u;
 var k=i*128u+(cursor&1u);
 let end=i*128u+128u;
 while(k<end&&ordinal<n){
    let take=accepted(k);
    tmp[3u*n+ordinal]=(k+1u)*take;
    ordinal++;
    k+=1u+take;
 }`;

const displacement = `
// The normalized gradient and distance cancel their common length.
// Round gx × spread × (1 + random) / 510 once, after multiplying
// in two words. A float epsilon at a half pixel can flip a collision.
fn offset(v:i32,noise:u32)->i32{
 let mag=u32(abs(v));
 let spread=u32(arg(1));
 let x=mag*spread;
 let hi=highProduct(mag,spread);
 let a=highProduct(x,noise);
 let b=hi*noise;
 let low=x+a+b;
 let top=hi+highProduct(hi,noise)+u32(x+a<x)+u32(low<b);
 let value=(top<<11u)|(low>>21u);
 let amount=i32((value+255u)/510u);
 let tie=value%510u==255u&&(low&2097151u)==0u&&x*noise==0u;
 return select(amount,-amount+i32(tie),v<0);
}
fn value(j:u32)->i32{return i32(atomicLoad(&tmp[j]));}
`;
const scatter = `
 let n=u32(size.x*size.y);
 let rank=atomicLoad(&tmp[2u*n+i]);
 if(rank==0u){return;}
 let ordinal=atomicLoad(&tmp[4u*n+3u*(i/64u)])+rank-1u;
 let k=atomicLoad(&tmp[3u*n+ordinal]);
 if(k==0u){return;}
 let noise=draw(k);
 let d=gradient(i,u32(size.x));
 let dest=indexAt(p+vec2i(offset(d.x,noise),offset(d.y,noise)));
 atomicMax(&tmp[n+dest],i);`;
const collect = `
 let source=tmp[u32(size.x*size.y)+i];
 dst[i]=src[select(i,source,source>0u)];`;

export function pixelScatter(
  o: FilterOptionValues,
  w: number,
  h: number,
  frame: number,
): Pass[] | null {
  const threshold = Number(o.threshold),
    spread = Number(o.spread),
    density = Number(o.density);
  const n = w * h,
    chunks = Math.ceil(n / 64);
  if (
    chunks > 65535 ||
    !Number.isInteger(threshold) ||
    threshold < 0 ||
    threshold > 200 ||
    !Number.isInteger(spread) ||
    spread < 0 ||
    spread > 50 ||
    !(density >= 0 && density <= 1)
  )
    return null;
  if (!spread || w < 3 || h < 3) return [{ args: [], prepare: true, body: "dst[i]=src[i];" }];
  const limit = Math.min(0xffffffff, Math.floor(density * 4294967296));
  const common = {
    prepare: true,
    args: [threshold * threshold * 1024, spread, ...frameSeed(frame), limit & 65535, limit >>> 16],
  };
  // Scratch holds fixed luma, the winning source indices, local edge ranks,
  // random draw indices, then three count words per group of 64 pixels.
  return [
    { ...common, scratch: 4 * (4 * n + 3 * chunks), body: luminance },
    {
      ...common,
      extra: wide + "fn value(j:u32)->i32{return i32(tmp[j]);}" + sobel,
      body: eligible,
    },
    { ...common, count: chunks, extra: random, body: counts },
    { ...common, count: 1, body: prefix },
    { ...common, count: chunks, extra: random, body: stream },
    { ...common, atomicScratch: true, extra: wide + random + displacement + sobel, body: scatter },
    { ...common, body: collect },
  ];
}
