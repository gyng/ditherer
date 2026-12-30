import { waveletSettings } from "../filters/waveletCodec";
import type { FilterOptionValues } from "../filters/types";
import type { Pass } from "./device";

// The passes of filters/waveletCodec.ts. Two planes of half floats in scratch take
// turns, as its two textures do. arg(0) is the plane that a pass reads.
const planes = `
fn plane(k:f32)->u32{return u32(k)*u32(dims().x*dims().y);}
fn coefficient(q:vec2i)->vec3f{return getFloat(plane(arg(0))+u32(q.y*dims().x+q.x)).rgb;}
fn keep(i:u32,v:vec3f){storeFloat(plane(1.0-arg(0))+i,asHalf(vec4f(v,1.0)));}
`;
const wavelet = `${planes}
const LOW97=array<f32,5>(0.602949018,0.266864118,-0.078223267,-0.016864118,0.026748757);
const HIGH97=array<f32,5>(1.115087052,0.591271763,-0.057543526,-0.091271763,0.0);
const LOW53=array<f32,5>(0.75,0.25,-0.125,0.0,0.0);
const HIGH53=array<f32,5>(1.0,0.5,0.0,0.0,0.0);
fn low(k:i32)->f32{if(arg(4)==0.0){return LOW53[k];}return LOW97[k];}
fn high(k:i32)->f32{if(arg(4)==0.0){return HIGH53[k];}return HIGH97[k];}
fn mirrored(at:i32,n:i32)->i32{
  var i=at;
  for(var k=0;k<4;k++){
    if(i<0){i=-i;}
    if(i>=n){i=2*(n-1)-i;}
  }
  return clamp(i,0,n-1);
}
fn along(p:vec2i,i:i32)->vec2i{if(arg(1)==0.0){return vec2i(i,p.y);}return vec2i(p.x,i);}
`;
const line = `
  let area=vec2i(i32(arg(2)),i32(arg(3)));
  if(any(p>=area)){keep(i,coefficient(p));return;}
  let j=select(p.y,p.x,arg(1)==0.0);
  let n=select(area.y,area.x,arg(1)==0.0);
  let middle=(n+1)/2;
  var sum=vec3f(0);`;

const load: Omit<Pass, "args"> = {
  prepare: true,
  half: true,
  extra: planes,
  body: `
  let y=dot(c,vec3f(0.299,0.587,0.114));
  keep(i,vec3f(y-0.5,(c.b-y)/1.772,(c.r-y)/1.402));`,
};
const split: Omit<Pass, "args"> = {
  prepare: true,
  half: true,
  extra: wavelet,
  body: `${line}
  let isLow=j<middle;
  let at=select((j-middle)*2+1,j*2,isLow);
  for(var k=-4;k<=4;k++){
    let a=abs(k);
    var w=low(a);
    if(!isLow){w=high(a)*select(1.0,-1.0,(a&1)==1);}
    if(w!=0.0){sum+=w*coefficient(along(p,mirrored(at+k,n)));}
  }
  keep(i,sum);`,
};
const join: Omit<Pass, "args"> = {
  prepare: true,
  half: true,
  extra: wavelet,
  body: `${line}
  for(var k=-4;k<=4;k++){
    let a=abs(k);
    let at=mirrored(j+k,n);
    let isLow=(at&1)==0;
    var w=high(a);
    if(!isLow){w=low(a)*select(1.0,-1.0,(a&1)==1);}
    if(w!=0.0){sum+=w*coefficient(along(p,select(middle+at/2,at/2,isLow)));}
  }
  keep(i,sum);`,
};
const quantize: Omit<Pass, "args"> = {
  prepare: true,
  half: true,
  extra: `${planes}
const LOW_NORM97=array<f32,6>(1.4021,2.0304,2.9012,4.1153,5.8245,8.2388);
const HIGH_NORM97=array<f32,6>(0.7213,0.9835,1.4420,2.0738,2.9473,4.1736);
const LOW_NORM53=array<f32,6>(1.2247,1.6583,2.3184,3.2692,4.6199,6.5324);
const HIGH_NORM53=array<f32,6>(0.8478,0.9601,1.2593,1.7444,2.4539,3.4657);
fn lost(p:vec2f)->f32{return fract(sin(dot(p+arg(9),vec2f(12.9898,78.233)))*43758.5453);}`,
  body: `
  let value=coefficient(p);
  var area=size;
  var q=p;
  var isHigh=vec2<bool>(false);
  var level=0;
  let levels=i32(arg(2));
  for(var k=0;k<levels;k++){
    level=k;
    let middle=(area+1)/2;
    isHigh=p>=middle;
    if(any(isHigh)){q=p-select(vec2i(0),middle,isHigh);break;}
    area=middle;
  }
  var lowNorm=LOW_NORM97[level];
  var highNorm=HIGH_NORM97[level];
  if(arg(1)==0.0){lowNorm=LOW_NORM53[level];highNorm=HIGH_NORM53[level];}
  let norm=select(lowNorm,highNorm,isHigh.x)*select(lowNorm,highNorm,isHigh.y);
  let detail=any(isHigh);
  let fine=select(0.0,1.0-f32(level)/f32(levels),detail);
  let unit=arg(4)/norm*exp2(3.0*arg(5)*fine);
  let kept=floor(floor(abs(value)/unit)/arg(6));
  var stored=sign(value)*(kept+0.5)*arg(6)*unit*step(vec3f(0.5),kept);
  if(detail){
    stored*=1.0+0.6*arg(8);
    let block=vec2f(q/32)+vec2f(f32(level)*131.0,dot(select(vec2f(0),vec2f(1),isHigh),vec2f(1,2))*57.0);
    if(lost(block)<arg(7)){stored=vec3f(0);}
  }
  if(arg(3)==1.0){stored=vec3f(stored.x,value.yz);}
  if(arg(3)==2.0){stored.x=value.x;}
  keep(i,stored);`,
};
const store: Omit<Pass, "args"> = {
  native: true,
  half: true,
  extra: planes,
  body: `
  let v=coefficient(p);
  let y=v.x+0.5;
  let r=y+1.402*v.z;
  let b=y+1.772*v.y;
  c=clamp(vec3f(r,(y-0.299*r-0.114*b)/0.587,b),vec3f(0),vec3f(1));`,
};

export function waveletPasses(o: FilterOptionValues, w: number, h: number): Pass[] {
  const s = waveletSettings(o, w, h);
  if (s.lossless) return [{ native: true, args: [], body: "" }];
  const scratch = 16 * w * h;
  const passes: Pass[] = [];
  // Loading writes plane 0, and each pass after it changes over.
  const add = (pass: Omit<Pass, "args">, ...args: number[]) =>
    passes.push({ ...pass, scratch, args: [(passes.length + 1) % 2, ...args] });
  add(load);
  for (const area of s.sizes) for (const axis of [0, 1]) add(split, axis, ...area, s.transform);
  add(
    quantize,
    s.transform,
    s.sizes.length,
    s.channels,
    s.step,
    s.detailLoss,
    s.plane,
    s.codeblockLoss,
    s.ringing,
    s.seed,
  );
  for (const area of [...s.sizes].reverse())
    for (const axis of [1, 0]) add(join, axis, ...area, s.transform);
  add(store);
  return passes;
}
