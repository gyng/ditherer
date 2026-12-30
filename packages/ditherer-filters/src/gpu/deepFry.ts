import type { DisplayEffect } from "./displayEffectsPrint";

// The block, sharpen and bloom taps all use the same HSL transform.
// Keep that stage in float until the final quantization. Only the
// chromatically shifted sample needs a second evaluation.
const shared = `
fn saturateColor(c:vec3f)->vec3f{
 let hi=max(c.r,max(c.g,c.b));
 let lo=min(c.r,min(c.g,c.b));
 let mid=(hi+lo)*0.5;
 if(hi==lo){return c;}
 let extent=2.0*min(mid,1.0-mid);
 return mid+(c-mid)*clamp(arg(1),0.0,extent/(hi-lo));
}
fn grade(rgb:vec3f)->vec3f{
 var v=(rgb-0.5)*(arg(0)*1.2)+0.5;
 v=select(v*0.3,v,v>=vec3f(0.1));
 v=select(v,1.0-(1.0-v)*0.3,v>=vec3f(0.9));
 v=saturateColor(clamp(v,vec3f(0),vec3f(1)));
 v=clamp(v+arg(2)*vec3f(60.0/255.0,20.0/255.0,-30.0/255.0),vec3f(0),vec3f(1));
 if(arg(3)<63.5){
   let q=max(1.0,arg(3)-1.0);
   v=floor(v*q+0.5)/q;
 }
 return v;
}`;
export const deepFry: DisplayEffect = (o, w, h, frame) => {
  const args = [Number(o.contrast), Number(o.saturation), Number(o.warmth), Number(o.posterize)];
  return [
    {
      args,
      scratch: w * h * 12,
      extra: shared,
      prepare: true,
      body: `
    let v=bitcast<vec3u>(grade(c));
    tmp[3u*i]=v.r;tmp[3u*i+1u]=v.g;tmp[3u*i+2u]=v.b;`,
    },
    {
      args: [
        ...args,
        Number(o.chromaShift),
        Number(o.blockiness),
        Number(o.sharpness),
        Number(o.glow),
        Number(o.noise),
        ((frame * 7919 + 31337) % 1000000) * 0.001,
      ],
      native: true,
      extra:
        shared +
        `
  fn at(q:vec2i)->vec3f{
   let j=indexAt(q)*3u;
   return bitcast<vec3f>(vec3u(tmp[j],tmp[j+1u],tmp[j+2u]));
  }
  fn brightness(v:vec3f)->f32{return 0.299*v.r+0.587*v.g+0.114*v.b;}`,
      body: `
  if(arg(4)>0.0){
    let l=p-vec2i(i32(floor(arg(4)+0.5)),0);
    let r=p+vec2i(i32(floor(arg(4)+0.5)),0);
    c=grade(vec3f(sampleAt(l).r,c.g,sampleAt(r).b));
  }else{c=at(p);}
  if(arg(5)>0.0){c=mix(c,at((p/8)*8+3),arg(5));}
  if(arg(6)>0.0){
   var sum=vec3f(0);
   for(var y=-1;y<=1;y++){for(var x=-1;x<=1;x++){
     sum+=at(p+vec2i(x,y));
   }}
   c=clamp(c+arg(6)*(c-sum/9.0),vec3f(0),vec3f(1));
  }
  if(arg(7)>0.0){
   let glow=smoothstep(0.45,0.95,brightness(c))*arg(7);
   c=clamp(c+c*glow,vec3f(0),vec3f(1));
   let other=(at(p-2)+at(p+vec2i(2,-2))+at(p+vec2i(-2,2))+at(p+2))*0.25;
   let strength=smoothstep(0.5,1.0,brightness(other))*arg(7)*0.4;
   c=clamp(c+other*strength,vec3f(0),vec3f(1));
  }
  var noise=fract(vec2f(p)*vec2f(443.897,441.423)+arg(9));
  noise+=vec2f(dot(noise,noise.yx+19.19));
  let n=(fract((noise.x+noise.y)*noise.x)-0.5)*arg(8);
  c=rounded(c+n);`,
    },
  ];
};
