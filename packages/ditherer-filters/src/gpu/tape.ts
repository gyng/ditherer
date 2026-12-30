import { vhsRows } from "../filters/vhs";
import type { FilterOptionValues } from "../filters/types";
import type { WorkerFilterRequest } from "../workers/types";
import type { Pass } from "./device";

export const yiq = `
fn toYiq(c:vec3f)->vec3f{
 return vec3f(dot(c,vec3f(0.299,0.587,0.114)),
   dot(c,vec3f(0.5959,-0.2746,-0.3213)),
   dot(c,vec3f(0.2115,-0.5227,0.3112)));
}
fn toRgb(v:vec3f)->vec3f{
 return vec3f(v.x+0.956*v.y+0.619*v.z,
   v.x-0.272*v.y-0.647*v.z,v.x-1.106*v.y+1.703*v.z);
}
`;

const tape = `
 let start=10u+4u*u32(p.y);
 let state=triple(start);
 let dropped=arg(start+3u);
 let begin=floor(dropped)-1.0;
 let point=vec2f(p);
 let f=arg(8)%256.0;
 if(state.z>0.5){
    c=vec3f(hash(point+vec2f(0.0,f*19.0)));
 }else if(dropped>0.0&&point.x>=begin&&point.x<begin+fract(dropped)*(res.x+1.0)){
    c=vec3f((180.0+hash(point+vec2f(7.0,f*13.0))*75.0)/255.0);
 }else{
    let y=clamp(point.y+arg(0),0.0,res.y-1.0);
    let x=point.x+state.x;
    let lx=clamp(x,0.0,res.x-1.0);
    var luma=toYiq(sampleAt(vec2i(i32(lx),i32(y))).rgb).x;
    let band=i32(arg(3));
    var sum=vec2f(0.0);
    var total=0.0;
    let origin=vec2f(x+arg(1),y+arg(2));
    for(var k= -band;k<=band;k++){
       let weight=1.0-abs(f32(k))/f32(band+1);
       let q=vec2i(clamp(origin+vec2f(f32(k),0.0),vec2f(0.0,-1.0),res));
       let center=toYiq(sampleAt(q).rgb);
       let above=toYiq(sampleAt(q-vec2i(0,1)).rgb);
       sum+=mix(center.yz,above.yz,0.22)*weight;
       total+=weight;
    }
    var iq=sum/total;
    let phase=(hash(vec2f(point.y*0.17,floor((arg(8)%512.0)*0.5)))-0.5)*arg(7)*0.42;
    let cp=cos(phase);
    let sp=sin(phase);
    iq=mat2x2f(cp,sp,-sp,cp)*iq;
    let delay=5+i32(floor(hash(vec2f(point.y,71.0))*5.0));
    let echoY=toYiq(sampleAt(vec2i(i32(lx)-delay,i32(y))).rgb).x;
    luma=mix(luma,luma*0.88+echoY*0.12,arg(6));
    c=clamp(toRgb(vec3f(luma+arg(5)/255.0,iq*arg(4)))*state.y,vec3f(0),vec3f(1));
 }
 if(arg(9)>0.0){c=mix(c,unpack4x8unorm(tmp[i]).rgb,arg(6)*0.72);}
`;

const soften: Pass = {
  native: true,
  args: [],
  extra:
    yiq +
    `
 fn readTape(p:vec2i)->vec3f{return toYiq(unpack4x8unorm(tmp[indexAt(p)]).rgb);}
 `,
  body: `
 let center=readTape(p);
 let l1=readTape(p-vec2i(1,0));
 let l2=readTape(p-vec2i(2,0));
 let r=readTape(p+vec2i(1,0));
 let a=readTape(p-vec2i(0,1));
 let y=center.x*0.55+l1.x*0.25+l2.x*0.12+r.x*0.08;
 let iq=center.yz*0.4+l1.yz*0.22+r.yz*0.18+a.yz*0.2;
 c=toRgb(vec3f(y,iq));`,
};

export function vhs(req: WorkerFilterRequest, o: FilterOptionValues, have: boolean): Pass[] | null {
  if (Number(o.headSwitchingHeight) > 80 || Number(o.dropout) > 1 || Number(o.tapeNoise) > 1)
    return null;
  const { params: s } = vhsRows(req.width, req.height, { ...o, _frameIndex: req.frameIndex });
  if (s.chromaBandwidth < 0 || s.chromaBandwidth > 32 || !Number.isInteger(s.chromaBandwidth))
    return null;
  const args = [
    s.vJitter,
    s.chromaOffX,
    s.chromaOffY,
    s.chromaBandwidth,
    s.saturation,
    s.brightness,
    s.ghosting,
    s.tapeNoise,
    s.frameIndex,
    +have,
  ];
  for (let y = 0; y < req.height; y++) {
    args.push(s.rowShift[y], s.rowNoise[y], s.staticBar[y], s.dropoutPacked[y]);
  }
  const pass: Pass = {
    args,
    native: true,
    extra:
      yiq +
      `
 fn hash(p:vec2f)->f32{return fract(sin(dot(p,vec2f(12.9898,78.233)))*43758.5453);}
 `,
    body: tape,
  };
  if (!s.doBlur) return [pass];
  // The history blend only reads its own pixel. Reuse that space for
  // the 8-bit intermediate once consumed, then smear it in the second pass.
  pass.prepare = true;
  pass.body += "tmp[i]=pack4x8unorm(vec4f(c,alpha));";
  return [pass, soften];
}
