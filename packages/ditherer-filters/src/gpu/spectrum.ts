import { plots, type Transform } from "./spectrumPlots";
import { nextPow2 } from "../gl/fft2d";
import type { FilterOptionValues } from "../filters/types";
import type { Pass } from "./device";

// Keep an entire row or column in the 16 KiB guaranteed per workgroup.
// Four axis dispatches replace a draw per butterfly stage. Rows own disjoint
// addresses, and the column dispatch starts only after all rows finish.
const complex = `
const tau=6.283185307179586;
fn product(x:vec2f,y:vec2f)->vec2f {
 return vec2f(x.x*y.x-x.y*y.y,x.x*y.y+x.y*y.x);
}
fn readBin(k:u32)->vec2f {
 return bitcast<vec2f>(vec2u(tmp[k*2u],tmp[k*2u+1u]));
}
fn writeBin(k:u32,v:vec2f){
 let bits=bitcast<vec2u>(v);tmp[k*2u]=bits.x;tmp[k*2u+1u]=bits.y;
}
`;

const line =
  complex +
  `
var<workgroup> row:array<vec2f,2048>;
fn axisIndex(k:u32,section:u32,pitch:u32,vertical:bool)->u32{
 return select(section*pitch+k,k*pitch+section,vertical);
}
// Mirror both ends across the unfilled margin. The crossfade is the
// same one used by the WebGL FFT before the first transform.
fn pad(x:i32,n:i32,padded:i32)->vec3f{
 if(x<n){return vec3f(f32(x),f32(x),0);}
 return vec3f(f32(2*n-1-x),f32(padded-1-x),smoothstep(0.0,1.0,(f32(x-n)+0.5)/f32(padded-n)));
}
fn valueAt(x:f32,y:f32)->f32{
 let l=lum(sampleAt(vec2i(i32(x),i32(y))).rgb);
 if(arg(4)>0.0){return log(l+0.01);}
 return l;
}
fn extract(x:i32,y:i32)->vec2f{
 let a=pad(x,dims().x,i32(arg(0)));
 let b=pad(y,dims().y,i32(arg(1)));
 return vec2f(mix(mix(valueAt(a.x,b.x),valueAt(a.y,b.x),a.z),
   mix(valueAt(a.x,b.y),valueAt(a.y,b.y),a.z),b.z),0);
}
`;

const start = (bitReversed: boolean) => `
 let lane=i%256u;
 let section=i/256u;
 let width=u32(arg(0));
 let height=u32(arg(1));
 let vertical=arg(2)>0.0;
 let inverse=arg(3)>0.0;
 let n=select(width,height,vertical);
 let shift=countLeadingZeros(n)+1u;
 for(var k=lane;k<n;k+=256u){
   let j=${bitReversed ? "select(k,reverseBits(k)>>shift,arg(5)>1.0)" : "k"};
   if(!inverse && !vertical){row[j]=extract(i32(k),i32(section));}
   else{row[j]=readBin(axisIndex(k,section,width,vertical));}
 }
 storageBarrier();
 workgroupBarrier();
`;
const axis =
  start(true) +
  ` for(var span=2u;span<=2048u;span*=2u){
   let stride=span/2u;
   for(var k=lane;k<n/2u && span<=u32(arg(5));k+=256u){
     let j=k%stride;
     let first=2u*(k-j)+j;
     let angle=select(-tau,tau,inverse)*f32(j)/f32(span);
     let a=row[first];
     let b=product(row[first+stride],vec2f(cos(angle),sin(angle)));
     row[first]=a+b;row[first+stride]=a-b;
   }
   workgroupBarrier();
 }
`;
const end = ` for(var k=lane;k<n;k+=256u){
   writeBin(axisIndex(k,section,width,vertical),row[k]);
 }
 if(vertical && !inverse && section==0u && lane==0u){
   tmp[width*height*2u]=bitcast<u32>(length(row[0]));
 }
`;

// Normalizing a spectrum reveals even small cancellation errors. These
// plots need the same radix order and accumulation as the WebGL transform.
const stockham =
  start(false) +
  `
 var bins:array<vec2f,8>;
 var span=1u;
 for(var level=0u;level<4u;level++){
   let left=n/span;
   var radix=min(8u,left);
   if(left==16u || left==4u){radix=4u;}
   let stride=n/radix;
   for(var k=lane;k<n && left>1u;k+=256u){
     let j=k%(span*radix);
     let base=(k/(span*radix))*span+j%span;
     let angle=-tau*f32(j)/f32(span*radix);
     let w=vec2f(cos(angle),sin(angle));
     var power=w;
     var sum=row[base];
     for(var r=1u;r<radix;r++){
       sum+=product(row[base+r*stride],power);
       power=product(power,w);
     }
     bins[k/256u]=sum;
   }
   workgroupBarrier();
   for(var k=lane;k<n && left>1u;k+=256u){row[k]=bins[k/256u];}
   span*=radix;
   workgroupBarrier();
 }
`;
const finish = `
 let padded=vec2u(u32(arg(0)),u32(arg(1)));
 let v=readBin(u32(p.y)*padded.x+u32(p.x)).x/f32(padded.x*padded.y);
 let outLum=clamp(select(v,exp(min(v,1.0))-0.01,arg(2)>0.0),0.0,1.0);
 let inLum=lum(c);
 let gain=min(outLum/max(inLum,0.0001),4.0);
 var rgb=c*gain+(outLum-inLum*gain);
 let peak=max(rgb.r,max(rgb.g,rgb.b));
 if(peak>1.0){rgb=mix(vec3f(outLum),rgb,(1.0-outLum)/(peak-outLum));}
 c=mix(c,clamp(rgb,vec3f(0),vec3f(1)),arg(3));`;

const stockhamForward = new Set([
  "FFT Phase Only",
  "FFT Phase Plot",
  "FFT Log-Polar",
  "FFT Magnitude Plot",
  "FFT Polar Heatmap",
]);
export const partialDephase = (name: string, options?: FilterOptionValues) =>
  name === "FFT Dephase" && Number(options?.amount) > 0 && Number(options?.amount) < 1;

const radians = Math.PI / 180;
const operations: Record<string, Transform> = {
  ...plots,
  "FFT Bandpass": (o) => {
    const mode = ["LOW", "HIGH", "BAND"].indexOf(String(o.mode));
    if (mode < 0) return null;
    return {
      args: [mode, Number(o.cutoff), Number(o.bandWidth), Number(o.softness), Number(o.gain)],
      body: `
    let s=max(arg(5),0.001)*0.5;
    let low=smoothstep(arg(3)-s,arg(3)+s,r);
    let high=arg(3)+arg(4);
    var a=select(low,1.0-low,arg(2)==0.0);
    if(arg(2)==2.0){a*=1.0-smoothstep(high-s,high+s,r);}
    v*=a*arg(6);`,
    };
  },
  "FFT Radial Notch": (o) => ({
    args: [Number(o.radius), Number(o.width), Number(o.depth)],
    body: `
  let s=arg(3)*0.5;
  let inside=smoothstep(arg(2)-s,arg(2),r)*(1.0-smoothstep(arg(2),arg(2)+s,r));
  v*=1.0-inside*(1.0-arg(4));`,
  }),
  "FFT Spectral Gate": (o) => ({
    args: [Number(o.threshold), Number(o.softness)],
    body: `
  let rel=length(v)/max(bitcast<f32>(tmp[d.x*d.y*2u]),1e-6);
  let s=max(arg(3),1e-5)*0.5;
  v*=smoothstep(arg(2)-s,arg(2)+s,rel);`,
  }),
  "FFT Homomorphic": (o) => ({
    args: [Number(o.lowGain), Number(o.highGain), Number(o.cutoff), Number(o.softness)],
    body: `
  let s=max(arg(5),0.001)*0.5;
  v*=mix(arg(2),arg(3),smoothstep(arg(4)-s,arg(4)+s,r));`,
  }),
  "FFT Angular Wedge": (o) => ({
    args: [
      Number(o.angle) * radians,
      Number(o.wedge) * radians,
      Number(o.softness) * radians,
      +!!o.invert,
      Number(o.gain),
    ],
    body: `
   if(i!=0u){
    let angle=atan2(f.y,f.x)-arg(2);
    let dist=abs(angle-tau*0.5*round(angle*2.0/tau));
    let soft=max(arg(4),0.001)*0.5;
    let outside=smoothstep(arg(3)-soft,arg(3)+soft,dist);
    v*=select(1.0-outside,outside,arg(5)>0.0)*arg(6);
   }`,
  }),
  "FFT Deconvolve": (o) => ({
    args: [
      +(o.kernel === "MOTION"),
      Number(o.sigma),
      Number(o.motionLen),
      Number(o.motionAngle) * radians,
      Number(o.noise),
      Number(o.gain),
    ],
    body: `
  var h=exp(-19.7392088*arg(3)*arg(3)*dot(f,f));
  if(arg(2)>0.0){
    let a=0.5*tau*arg(4)*dot(f,vec2f(cos(arg(5)),sin(arg(5))));
    h=1.0;
    if(abs(a)>=1e-5){h=sin(a)/a;}
  }
  if(i!=0u){v*=h/max(h*h+arg(6),1e-6)*arg(7);}`,
  }),
  "FFT Phase Only": (o) => ({
    guard: true,
    args: [Number(o.gain), Number(o.amount)],
    body: `
  if(i!=0u){
   let mag=length(v);
   // Dividing by an almost-zero bin amplifies sub-byte FFT roundoff
   // into a different picture on flat colours and repeating patterns.
   if(mag<1e-5*sqrt(f32(d.x*d.y))&&arg(3)>0.0){uncertain();}
   let flattened=arg(2)*0.01*sqrt(f32(d.x*d.y));
   let phase=atan2(v.y,v.x);
   v=mix(mag,flattened,arg(3))*vec2f(cos(phase),sin(phase));
  }`,
  }),
  "FFT Dephase": (o) => ({
    args: [Number(o.amount)],
    body: `
   let freq=select(point,point-padRes,point>=padRes*0.5)/padRes;
   let center=-tau*dot(freq,floor(vec2f(size)*0.5));
   let phase=atan2(v.y,v.x);
   let off=phase-center;
   // WGSL round resolves halves to even. A different choice here
   // reverses the rotation of a whole periodic component at pi.
   let turns=sign(off)*floor(abs(off/tau)+0.5);
   let angle=center+(off-tau*turns)*(1.0-arg(2));
   v=length(v)*vec2f(cos(angle),sin(angle));`,
  }),
  "FFT Phase Scramble": (o, frame) => ({
    args: [Number(o.amount), frame & 65535, frame >>> 16],
    extra: `
  fn pcg(seed:u32)->u32{
   let state=seed*747796405u+2891336453u;
   let word=((state>>((state>>28u)+4u))^state)*277803737u;
   return (word>>22u)^word;
  }`,
    body: `
   let partner=(d-pixel)%d;
   let j=partner.y*d.x+partner.x;
   let seed=u32(arg(3))|(u32(arg(4))<<16u);
   let random=f32(pcg(min(i,j)^pcg(seed))>>8u)/16777216.0;
   let angle=sign(f32(i)-f32(j))*(random-0.5)*tau*arg(2);
   v=product(v,vec2f(cos(angle),sin(angle)));`,
  }),
};

function transform(name: string, process: Transform) {
  return (o: FilterOptionValues, w: number, h: number, frame: number): Pass[] | null => {
    if (w <= 1 || h <= 1 || Math.max(w, h) > 2048) return null;

    if (name === "FFT Dephase" && !(Number(o.amount) >= 0 && Number(o.amount) <= 1)) return null;
    if (name === "FFT Deconvolve" && o.kernel !== "GAUSSIAN" && o.kernel !== "MOTION") return null;
    if (name === "FFT Log-Polar" && (!(Number(o.rMin) > 0) || !(Number(o.rMax) > 0))) return null;
    if (
      name === "FFT Radial Profile" &&
      (!Number.isInteger(o.samples) || Number(o.samples) < 4 || Number(o.samples) > 64)
    )
      return null;
    const x = nextPow2(w),
      y = nextPow2(h),
      log = +(name === "FFT Homomorphic");
    const mask = process(o, frame, x, y);
    if (!mask) return null;
    const stop = mask.stop ?? x * y;
    // For partial rotations, match GL's forward summation order. Tiny
    // cancellation errors near ±π can otherwise change the direction.
    const sensitive = stockhamForward.has(name) || partialDephase(name, o);
    const sweep = (vertical: boolean, inverse: boolean): Pass => ({
      group: true,
      count: 256 * (vertical ? x : inverse && !mask.plot ? h : y),
      scratch: 8 * x * y + 4 * (1 + (mask.profile ? w : 0)),
      args: [x, y, +vertical, +inverse, log, vertical ? Math.max(1, stop / x) : Math.min(x, stop)],
      extra: line,
      body: (!inverse && sensitive ? stockham : axis) + end,
    });
    const passes = [sweep(false, false)];
    if (stop > x) passes.push(sweep(true, false));
    if (mask.body) {
      passes.push(
        {
          group: true,
          guard: !!mask.guard,
          count: x * y,
          args: [x, y, ...mask.args],
          extra: complex + (mask.extra ?? ""),
          body: `
       let d=vec2u(u32(arg(0)),u32(arg(1)));
       if(i>=d.x*d.y){return;}
       let pixel=vec2u(i%d.x,i/d.x);
       let point=vec2f(pixel);
       let padRes=vec2f(d);
       let f=select(point,point-padRes,point>padRes*0.5)/padRes;
       let r=length(f)*1.41421356237;
       var v=readBin(i);
       ${mask.body}
       writeBin(i,v);`,
        },
        sweep(true, true),
        sweep(false, true),
      );
    }
    if (mask.profile)
      passes.push({
        prepare: true,
        count: w,
        extra: complex,
        args: [x, y, ...mask.args],
        body: mask.profile,
      });
    passes.push(
      mask.plot
        ? {
            args: [x, y, ...mask.args],
            extra: complex + (mask.extra ?? ""),
            guard: !!mask.guard,
            body: mask.plot + "\n alpha=1.0;",
            native: true,
          }
        : {
            args: [x, y, log, log ? Number(o.amount) : 1],
            extra: complex,
            body: finish,
            native: true,
          },
    );
    return passes;
  };
}
export const spectralEffects = Object.fromEntries(
  Object.entries(operations).map(([name, process]) => [name, transform(name, process)]),
);
