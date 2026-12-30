import { bayerSeed } from "../filters/bayerSensor";
import type { FilterOptionValues } from "../filters/types";
import type { Pass } from "./device";

// Each color filter array is the same 2x2 pattern translated by zero
// or one pixel. The site index remains meaningful outside the image.
const sites = `
 fn site(p:vec2i)->i32{
   let bits=(p.x&1)|((p.y&1)<<1);
   return vec4i(0,1,1,2)[bits^i32(arg(0))];
 }`;
const signal = `
 fn noiseAt(p:vec2f)->f32{
    return fract(sin(dot(p,vec2f(127.1,311.7)))*43758.5453123);
 }
 fn gaussian(p:vec2f)->f32{
    let q=p+vec2f(arg(6),arg(7));
    let a=max(1e-6,noiseAt(p+vec2f(arg(8),arg(9))));
    let b=noiseAt(q*1.913+vec2f(3.17,21.91));
    return sqrt(-2.0*log(a))*cos(6.2831853*b);
 }`;
const demosaic = `
 fn raw(q:vec2i)->f32{
   let last=dims()-1;
   // Mirror the raw plane to keep the same color at either boundary.
   return bitcast<f32>(tmp[indexAt(abs(last-abs(last-abs(q))))]);
 }
 fn nearestSite(p:vec2i,channel:i32)->f32{
   var best=99;
   var value=0.0;
   for(var y= -1;y<=1;y++){
      for(var x= -1;x<=1;x++){
        let d=x*x+y*y;
        let q=clamp(p+vec2i(x,y),vec2i(0),dims()-1);
        if(d<best&&site(q)==channel){value=raw(q);best=d;}
      }
   }
   return value;
 }
 fn reconstruct(p:vec2i,channel:i32)->f32{
   let current=site(p);
   let center=raw(p);
   if(current==channel){return center;}
   if(arg(1)==0.0){return nearestSite(p,channel);}
   let dx=vec2i(1,0);
   let dy=vec2i(0,1);
   let diagonal=raw(p-1)+raw(p+dx-dy)+raw(p-dx+dy)+raw(p+1);
   let horizontal=site(p-dx)==channel;
   let primary=select(dy,dx,horizontal);
   let secondary=select(dx,dy,horizontal);
   var estimate=0.25*diagonal;
   if(channel==1){estimate=0.25*(raw(p-dx)+raw(p+dx)+raw(p-dy)+raw(p+dy));}
   else if(current==1){estimate=0.5*(raw(p-primary)+raw(p+primary));}
   if(arg(1)==1.0){return estimate;}
   if(current==1){
     let a=raw(p-2*primary)+raw(p+2*primary);
     let b=raw(p-2*secondary)+raw(p+2*secondary);
     return estimate+(5.0*center-a+0.5*b-diagonal)/8.0;
   }
   let mean=0.25*(raw(p-2*dx)+raw(p+2*dx)+raw(p-2*dy)+raw(p+2*dy));
   return estimate+select(0.75,0.5,channel==1)*(center-mean);
 }`;

function bayer(o: FilterOptionValues, w: number, h: number, frame: number): Pass[] {
  const cfa = o.cfa === "GBRG" ? 2 : o.cfa === "BGGR" ? 3 : o.cfa === "GRBG" ? 1 : 0;
  const method = o.method === "NEAREST" ? 0 : o.method === "BILINEAR" ? 1 : 2;
  return [
    {
      args: [
        cfa,
        Number(o.sensorNoise),
        Number(o.readNoise),
        Number(o.hotPixels),
        Number(o.colorBleed),
        Number(o.opticalBlur),
        ...bayerSeed(frame),
      ],
      prepare: true,
      half: true,
      scratch: w * h * 4,
      extra: sites + signal,
      body: `
      let dx=vec2i(1,0);
      let dy=vec2i(0,1);
      let neighbors=light(sampleAt(p-dx).rgb)+light(sampleAt(p+dx).rgb)+light(sampleAt(p-dy).rgb)+light(sampleAt(p+dy).rgb);
      let rgb=mix(light(c),neighbors*0.25,arg(5));
      var v=mix(rgb[site(p)],lum(rgb),arg(4));
      let sigma=sqrt(max(0.0,v)*arg(1)*arg(1)+arg(2)*arg(2));
      v+=gaussian(vec2f(p))*sigma;
      let defect=noiseAt(vec2f(p)*19.17+3.1);
      if(defect<arg(3)*0.65){v=1.0;}
      else if(defect<arg(3)){v=0.0;}
      tmp[i]=bitcast<u32>(asHalf(vec4f(clamp(v,0.0,1.0))).x);`,
    },
    {
      args: [cfa, method],
      native: true,
      extra: sites + demosaic,
      body: `
     let rgb=vec3f(reconstruct(p,0),reconstruct(p,1),reconstruct(p,2));
     c=screen(clamp(rgb,vec3f(0),vec3f(1)));`,
    },
  ];
}

function monitor(o: FilterOptionValues): Pass[] | null {
  const focus = o.focusColor;
  if (!Array.isArray(focus) || focus.length < 3) return null;
  const mode =
    o.mode === "FOCUS"
      ? 0
      : o.mode === "ZEBRAS"
        ? 1
        : o.mode === "FALSE_COLOR"
          ? 2
          : o.mode === "CLIPPING"
            ? 3
            : 4;
  return [
    {
      args: [
        mode,
        Number(o.focusThreshold),
        Number(o.zebraThreshold),
        Number(o.shadowClip),
        Number(o.highlightClip),
        Number(o.overlayOpacity),
        Number(o.stripeWidth),
        ...focus.slice(0, 3).map((v) => v / 255),
      ],
      native: true,
      extra: `
 fn falseColor(y:f32)->vec3f{
   let a=vec3f(0.0,0.75,1.0);
   let b=vec3f(0.1,0.85,0.15);
   let g=vec3f(0.55);
   let e=vec3f(1.0,0.75,0.0);
   if(y<0.05){return vec3f(0.35,0.0,0.55);}
   if(y<0.18){return mix(vec3f(0.0,0.1,0.8),a,(y-0.05)/0.13);}
   if(y<0.42){return mix(a,b,(y-0.18)/0.24);}
   if(y<0.62){return mix(b,g,(y-0.42)/0.20);}
   if(y<0.78){return mix(g,e,(y-0.62)/0.16);}
   return mix(e,vec3f(1.0,0.0,0.1),(y-0.78)/0.22);
 }`,
      body: `
 let mode=i32(arg(0));
 let y=lum(c);
 let opacity=arg(5);
 if(mode==2||mode==4){c=mix(c,falseColor(y),opacity*select(1.0,0.28,mode==4));}
 if(mode==0||mode==4){
   let dx=vec2i(1,0);
   let dy=vec2i(0,1);
   let v=vec2f(lum(sampleAt(p+dx).rgb)-lum(sampleAt(p-dx).rgb),lum(sampleAt(p-dy).rgb)-lum(sampleAt(p+dy).rgb));
   c=mix(c,triple(7u),step(arg(1),length(v))*opacity);
 }
 if(mode==1||mode==4){
   let stripe=f32(p.x+size.y-1-p.y)%(2.0*arg(6))<arg(6);
   c=mix(c,vec3f(select(1.0,0.0,stripe)),step(arg(2),y)*opacity*select(0.85,0.7,mode==4));
 }
 if(mode==3||mode==4){
   if(y<=arg(3)){c=mix(c,vec3f(0.0,0.25,1.0),opacity);}
   if(y>=arg(4)){c=mix(c,vec3f(1.0,0.0,0.15),opacity);}
 }`,
    },
  ];
}

function smear(o: FilterOptionValues, w: number, h: number): Pass[] | null {
  const threshold = Number(o.threshold),
    strength = Number(o.strength),
    decay = Number(o.decay),
    anti = Number(o.antiBlooming),
    length = Math.round(Number(o.length));
  if (!(
    length >= 1 &&
    length <= 32 &&
    threshold >= 0.5 &&
    threshold <= 0.99 &&
    strength >= 0 &&
    strength <= 3 &&
    decay >= 0.5 &&
    decay <= 0.98 &&
    anti >= 0 &&
    anti <= 1
  ))
    return null;
  if (!strength || anti === 1) return [{ args: [], prepare: true, body: "dst[i]=src[i];" }];
  // Each photosite computes its excess charge once. A gather along the
  // column then applies the exponential decay, omitting out-of-frame taps.
  return [
    {
      args: [threshold],
      prepare: true,
      scratch: 12 * w * h,
      body: `
   let t=light(vec3f(arg(0))).x;
   let sample=light(c);
   let excess=max(0.0,lum(sample)-t)/max(0.001,1.0-t);
   let spill=sample/max(0.001,max(sample.x,max(sample.y,sample.z)))*excess;
   let v=bitcast<vec3u>(spill);
   tmp[3u*i]=v.x;tmp[3u*i+1u]=v.y;tmp[3u*i+2u]=v.z;`,
    },
    {
      args: [
        strength,
        anti,
        length,
        +(o.direction !== "UP"),
        +(o.direction === "UP" || o.direction === "BOTH"),
        ...Array.from({ length }, (_, k) => Math.pow(Math.fround(decay), k + 1)),
      ],
      native: true,
      extra: `fn charge(j:u32)->vec3f{
   let m=j*3u;
   return bitcast<vec3f>(vec3u(tmp[m],tmp[m+1u],tmp[m+2u]));
 }`,
      body: `
   var sum=vec3f(0.0);
   for(var k=1;k<=i32(arg(2));k++){
     let weight=arg(u32(k+4));
     let offset=u32(k*size.x);
     if(arg(3)>0.0&&p.y>=k){sum+=charge(i-offset)*weight;}
     if(arg(4)>0.0&&p.y+k<size.y){sum+=charge(i+offset)*weight;}
   }
   c=screen(clamp(light(c)+sum*arg(0)*(1.0-arg(1)),vec3f(0),vec3f(1)));`,
    },
  ];
}

export const cameraEffects = {
  "Bayer Sensor": bayer,
  "Camera Monitor": monitor,
  "CCD Charge Smear": smear,
};
