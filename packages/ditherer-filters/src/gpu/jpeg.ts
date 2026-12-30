import type { WorkerFilterRequest } from "../workers/types";
import type { FilterOptionValues } from "../filters/types";
import { jpegSettings } from "../filters/jpegArtifact";
import { jpegLuma, jpegChroma } from "../filters/jpegArtifactGL";
import type { Stage } from "./device";

const noise = `
fn jpegHash(p:vec2i,seed:f32)->f32{
 return fract(sin(dot(vec2f(p),vec2f(12.9898,78.233))+seed)*43758.5453);
}
`;

// Each group keeps four independent 8x8 blocks on chip, including
// replicated edge texels in the final partial block. No thread can retire
// before the last transpose, even if its block lies outside the picture.
const blocks =
  noise +
  `
var<workgroup> a:array<vec3f,256>;
var<workgroup> b:array<vec3f,256>;
var<workgroup> weights:array<f32,64>;
fn ycbcr(p:vec2i)->vec3f{
 // The DCT starts from bytes. Leaving the sampler's normalization
 // error in a solid ramp can flip every eighth coefficient together.
 let rgb=round(sampleAt(p).rgb*255.0);
 return vec3f(0.299*rgb.r+0.587*rgb.g+0.114*rgb.b,
  128.0-0.168736*rgb.r-0.331264*rgb.g+0.5*rgb.b,
  128.0+0.5*rgb.r-0.418688*rgb.g-0.081312*rgb.b);
}
fn basis(u:i32,x:i32)->f32{
 let scale=select(0.5,0.3535533905932738,u==0);
 return scale*cos(f32(2*x+1)*f32(u)*3.14159265/16.0);
}
fn quant(coef:vec3f,tile:vec2i,p:vec2i,index:u32)->vec3f{
 let frame=arg(5);
 var burst=1.0;
 if(jpegHash(tile,frame)<arg(4)){
   burst=1.8+jpegHash(tile+vec2i(13,7),frame)*4.5;
 }
 let jitter=clamp(1.0+(jpegHash(tile+vec2i(31,17),frame)-0.5)*2.0*arg(3),0.25,3.0);
 let penalty=select(1.0,1.0+(burst-1.0)*0.3,index>10u&&burst>1.0);
 let ly=arg(6u+index)*arg(1);
 let ch=arg(70u+index)*arg(2);
 let q=max(vec3f(1),vec3f(ly,ch,ch)*burst*jitter*penalty);
 if(index>14u&&burst>3.0&&jpegHash(p,frame+97.0)<0.15){return vec3f(0);}
 // Match the DC half-step rule in the GL quantizer.
 let bias=select(0.5,0.5+1.0/131072.0,index==0u);
 return floor(coef/q+bias)*q;
}
`;

const codec = `
 let cols=(size.x+7)/8;
 let tile=vec2i(i32(i/64u)%cols,i32(i/64u)/cols);
 let tid=i32(i&255u);
 let cell=tid&63;
 let x=cell&7;
 let y=cell>>3;
 let q=tile*8+vec2i(x,y);
 let row=tid-x;
 let col=tid-8*y;
 var v=ycbcr(q);
 let sub=i32(arg(0));
 if(sub>0){
   let origin=vec2i(q.x&(-2),select(q.y,q.y&(-2),sub==2));
   var chroma=ycbcr(origin).gb+ycbcr(origin+vec2i(1,0)).gb;
   if(sub==2){
     chroma+=ycbcr(origin+vec2i(0,1)).gb;
     chroma+=ycbcr(origin+1).gb;
   }
   v=vec3f(v.r,chroma*select(0.5,0.25,sub==2));
 }
 // Build one matrix for all four tiles. Keeping both factors floating
 // matches the GL cosine near half-step ties in the AC coefficients.
 if(tid<64){weights[tid]=basis(y,x);}
 // Store YCbCr before centering, as GL does between its first two draws.
 a[tid]=v;
 workgroupBarrier();
 var s=vec3f(0);
 for(var k=0;k<8;k++){s+=(a[row+k]-128.0)*weights[8*x+k];}
 b[tid]=s;
 workgroupBarrier();
 s=vec3f(0);
 for(var k=0;k<8;k++){s+=b[col+8*k]*weights[8*y+k];}
 a[tid]=quant(s,tile,q,u32(cell));
 workgroupBarrier();
 s=vec3f(0);
 for(var k=0;k<8;k++){s+=a[col+8*k]*weights[8*k+y];}
 b[tid]=s;
 workgroupBarrier();
 if(any(q>=size)){return;}
 s=vec3f(0);
 for(var k=0;k<8;k++){s+=b[row+k]*weights[8*k+x];}
 s=clamp(s+128.0,vec3f(0),vec3f(255));
 let base=u32(size.x*size.y)+3u*indexAt(q);
 tmp[base]=bitcast<u32>(s.r);
 tmp[base+1u]=bitcast<u32>(s.g);
 tmp[base+2u]=bitcast<u32>(s.b);`;

const restore =
  noise +
  `
fn plane(p:vec2i)->vec3f{
 let base=u32(dims().x*dims().y)+3u*indexAt(p);
 return bitcast<vec3f>(vec3u(tmp[base],tmp[base+1u],tmp[base+2u]));
}
fn soften(v:vec3f,other:vec3f)->vec3f{
 let blend=arg(0)*vec3f(0.5,0.4,0.4);
 let mid=(v+other)*0.5;
 return select(v,v+(mid-v)*blend,abs(v-other)<=vec3f(48));
}
// The sequential mulberry32 stream advances by a constant per macroblock.
// Access the same state directly, even if blocks are drawn out of order.
fn held(p:vec2i)->bool{
 if(arg(4)==0.0){return false;}
 let edge=i32(arg(5));
 let cell=p/edge;
 let index=u32(cell.y*((dims().x+edge-1)/edge)+cell.x);
 let seed=(u32(arg(6))<<16u)|u32(arg(7));
 let s=seed+0x6d2b79f5u*(index+1u);
 var t=(s^(s>>15u))*(1u|s);
 t=(t+(t^(t>>7u))*(61u|t))^t;
 return f32(t^(t>>14u))<arg(4)*4294967296.0;
}`;

const compose = `
 if(held(p)){
   dst[i]=(tmp[i]&0x00ffffffu)|0xff000000u;
   return;
 }
 let dx=vec2i(1,0);
 let dy=vec2i(0,1);
 var v=plane(p);
 if(arg(0)>0.0){
   if((p.x&7)==0 && p.x>0){v=soften(v,plane(p-dx));}
   if((p.x&7)==7 && p.x<size.x-1){v=soften(v,plane(p+dx));}
   if((p.y&7)==0 && p.y>0){v=soften(v,plane(p-dy));}
   if((p.y&7)==7 && p.y<size.y-1){v=soften(v,plane(p+dy));}
 }
 if(all(p>vec2i(0)) && all(p<size-1)){
   if(arg(1)>0.0){
     let lap=plane(p-dx).r+plane(p+dx).r+plane(p-dy).r+plane(p+dy).r-v.r*4.0;
     v.r=clamp(v.r-lap*arg(1)*0.35,0.0,255.0);
   }
   if(arg(2)>0.0 && abs(v.r-plane(p+dx).r)+abs(v.r-plane(p+dy).r)>30.0){
     let n=(jpegHash(p,arg(3))-0.5)*arg(2)*20.0;
     v=clamp(v+n*vec3f(1,0.8,-0.6),vec3f(0),vec3f(255));
   }
 }
 let cb=v.g-128.0;
 let cr=v.b-128.0;
 c=vec3f(v.r+1.402*cr,v.r-0.344136*cb-0.714136*cr,v.r+1.772*cb)/255.0;`;

export function jpegArtifact(
  req: WorkerFilterRequest,
  index: number,
  options: FilterOptionValues,
): Stage | null {
  const { width: w, height: h, frameIndex: frame } = req;
  const pixels = w * h;
  if (pixels > 4096 * 2048) return null;
  const id = req.chain[index].id;
  const o = jpegSettings(options);
  const previous = req.prevOutputs[id];
  const output = previous?.byteLength === 4 * pixels ? previous : undefined;
  const seed = (frame * 10007 + 17) >>> 0;
  const hold = output && frame % o.keyframeInterval !== 0 ? o.temporalHold : 0;
  return {
    index,
    history: { id, needsInput: false, input: undefined, output },
    feedbackScratch: pixels * 12,
    passes: [
      {
        group: true,
        count: Math.ceil((Math.ceil(w / 8) * Math.ceil(h / 8)) / 4) * 256,
        args: [
          o.subsampling === "444" ? 0 : o.subsampling === "422" ? 1 : 2,
          o.lumaScale,
          o.chromaScale,
          o.gridJitter,
          o.corruptBurstChance,
          frame,
          ...jpegLuma,
          ...jpegChroma,
        ],
        extra: blocks,
        body: codec,
      },
      {
        native: true,
        args: [
          o.deblock,
          o.ringing,
          o.mosquito,
          frame + 1,
          hold,
          o.blockSize,
          seed >>> 16,
          seed & 65535,
        ],
        extra: restore,
        body: compose,
      },
    ],
  };
}
