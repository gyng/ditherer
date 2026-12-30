import type { FilterOptionValues } from "../filters/types";
import { COLORMAPS } from "../filters/fftMagnitudePlot";

export type Transform = (
  o: FilterOptionValues,
  frame: number,
  paddedWidth: number,
  paddedHeight: number,
) => {
  args: number[];
  /** Operate in frequency space, followed by an inverse transform. */
  body?: string;
  extra?: string;
  /** Visualize the current bins instead of reconstructing the input. */
  plot?: string;
  profile?: string;
  stop?: number;
  guard?: boolean;
} | null;

const dims = `
 let d=vec2u(u32(arg(0)),u32(arg(1)));
 let n=f32(d.x*d.y);`;
// Offset the sampled bin after scaling to the padded size. During a
// partial transform, shift only axes that have been fully transformed.
const indexed =
  dims +
  `
 let shift=vec2u(u32(arg(2)),u32(arg(3)));
 let first=vec2u(p)*d/vec2u(size);
 let past=(vec2u(p)+1u)*d/vec2u(size);
 // The strongest bin the pixel covers, and the strongest of each component.
 // There is more than one along a side that was padded.
 var z=vec2f(0);
 var parts=vec2f(0);
 var most=vec3f(-1);
 for(var y=first.y;y<past.y;y++){
  for(var x=first.x;x<past.x;x++){
   let k=(vec2u(x,y)+shift)%d;
   let v=readBin(k.y*d.x+k.x);
   let m=vec3f(abs(v),length(v));
   if(m.x>most.x*1.00001){most.x=m.x;parts.x=v.x;}
   if(m.y>most.y*1.00001){most.y=m.y;parts.y=v.y;}
   if(m.z>most.z*1.00001){most.z=m.z;z=v;}
  }
 }`;

function center(o: FilterOptionValues, w: number, h: number) {
  return o.centred ? [w / 2, h / 2] : [0, 0];
}

// The nearest bin, so that conjugate bins lie opposite each other.
const nearestBin = `
 let point=vec2u(vec2i(floor(k+0.5))+vec2i(d))%d;
 let z=readBin(point.y*d.x+point.x);`;

// A numbered offset lets the four false-colour plots share exactly
// the same ramps as their WebGL implementations.
function ramp(offset: number, stops: number[][] = COLORMAPS.VIRIDIS) {
  return `
 let last=${stops.length - 1}u;
 let a=clamp(t,0.0,1.0)*f32(last);
 let start=${offset}u+min(u32(a),last-1u)*3u;
 c=mix(triple(start),triple(start+3u),a-f32(min(u32(a),last-1u)))/255.0;`;
}

const diverging = (mid: number) => `
 let end=select(vec3f(33,89,201),vec3f(201,45,33),v>0.0);
 c=mix(vec3f(${mid}),end,min(1.0,abs(v)))/255.0;`;

export const plots: Record<string, Transform> = {
  "FFT Magnitude Plot": (o, _, w, h) => {
    const stops = COLORMAPS[String(o.colormap)];
    if (!Array.isArray(stops)) return null;
    return {
      args: [...center(o, w, h), Number(o.scale) * 1000, ...stops.flat()],
      plot:
        indexed +
        `
   let t=log(1.0+length(z)/n*arg(4))/log(1.0+arg(4));` +
        ramp(5, stops),
    };
  },
  "FFT Component Plot": (o, _, w, h) => {
    const mode = ["REAL", "IMAGINARY", "BOTH"].indexOf(String(o.component));
    if (mode < 0) return null;
    return {
      args: [...center(o, w, h), Number(o.scale) * 1000, mode],
      plot:
        indexed +
        `
   let values=sign(parts)*log(vec2f(1)+abs(parts)/n*arg(4))/log(1.0+arg(4));
   if(arg(5)==2.0){
    c=vec3f(128.0+values*127.0,128)/255.0;
   }else{
    let v=select(values.x,values.y,arg(5)>0.0);
    ${diverging(220)}
   }`,
    };
  },
  "FFT Phase Plot": (o, _, w, h) => ({
    args: [...center(o, w, h), +!!o.weightByMagnitude],
    guard: !o.weightByMagnitude,
    plot:
      indexed +
      `
  let mag=length(z);
  ${o.weightByMagnitude ? "" : "if(mag < 0.00001*sqrt(n)){uncertain();}"}
  let hue=atan2(z.y,z.x)/tau+0.5;
  let val=select(1.0,log(1.0+mag/n*1e7)/log(1.0+1e7),arg(4)>0.0);
  let hsv=abs(fract(hue+vec3f(1,2.0/3.0,1.0/3.0))*6.0-3.0);
  c=val*mix(vec3f(1),clamp(hsv-1.0,vec3f(0),vec3f(1)),0.9);`,
  }),
  "FFT Butterfly Plot": (o, _, w, h) => {
    const mode = ["MAGNITUDE", "REAL", "IMAGINARY"].indexOf(String(o.mode));
    const max = Math.log2(w * h);
    const stage = Math.min(max, Math.max(0, Math.trunc(Number(o.stage))));
    const stop = 2 ** stage;
    if (mode < 0 || !Number.isFinite(stop)) return null;
    const scale = Math.max((1 + Number(o.scale) * 1000) ** (stage / max) - 1, 0.01);
    return {
      args: [
        ...center(o, stop >= w ? w : 0, stop >= w * h ? h : 0),
        scale,
        stop,
        mode,
        ...COLORMAPS.VIRIDIS.flat(),
      ],
      stop,
      plot:
        indexed +
        `
   if(arg(6)==0.0){
    let t=log(1.0+length(z)/arg(5)*arg(4))/log(1.0+arg(4));
    ${ramp(7)}
   }else{
    let component=select(parts.x,parts.y,arg(6)==2.0);
    let v=sign(component)*log(1.0+abs(component)/arg(5)*arg(4))/log(1.0+arg(4));
    ${diverging(200)}
   }`,
    };
  },
  "FFT Cepstrum": (o, _, w, h) => ({
    args: [...center(o, w, h), Number(o.scale), +!!o.suppressDC, ...COLORMAPS.MAGMA.flat()],
    body: "v=vec2f(log(1.0+length(v)),0);",
    plot:
      dims +
      `
   let shift=vec2u(u32(arg(2)),u32(arg(3)));
   let first=vec2u(p)*d/vec2u(size);
   let past=(vec2u(p)+1u)*d/vec2u(size);
   var cep=0.0;
   for(var y=first.y;y<past.y;y++){
    for(var x=first.x;x<past.x;x++){
     let k=(vec2u(x,y)+shift)%d;
     var value=abs(readBin(k.y*d.x+k.x).x/n);
     if(arg(5)>0.0){value*=smoothstep(2.0,10.0,length(vec2f(min(k,d-k))));}
     cep=max(cep,value);
    }
   }
   let t=log(1.0+cep*arg(4))/log(1.0+arg(4));` +
      ramp(6, COLORMAPS.MAGMA),
  }),
  "FFT Log-Polar": (o, _, w, h) => ({
    args: [
      Number(o.scale) * 1000,
      Number(o.rMin),
      Math.min(Number(o.rMax), Math.min(w, h) * 0.5),
      +!!o.fullTurn,
      ...COLORMAPS.VIRIDIS.flat(),
    ],
    plot:
      dims +
      `
   let theta=f32(p.x)/res.x*select(tau*0.5,tau,arg(5)>0.0);
   let v=1.0-f32(size.y-1-p.y)/res.y;
   let r=exp(mix(log(arg(3)),log(arg(4)),v));
   let k=r*vec2f(cos(theta),sin(theta))+0.0002;
   ${nearestBin}
   let t=log(1.0+length(z)/n*arg(2))/log(1.0+arg(2));` +
      ramp(6),
  }),
  "FFT Polar Heatmap": (o) => ({
    extra: `
  // Whether bin k is drawn at the pixel, as in the WebGL version.
  fn drawnAt(k:vec2f,d:vec2f,pixel:vec2f,res:vec2f,radius:f32,high:f32)->bool{
   let f=k/d;
   let freq=length(f);
   if(freq>0.500001){return false;}
   let norm=select(2.0*freq,log(1.0+2.0*freq*high)/log(high+1.0),arg(3)>0.0);
   return all(floor(f/max(freq,1e-9)*norm*radius+res*0.5+0.5)==pixel);
  }`,
    args: [Number(o.scale) * 1000, +!!o.logRadius, ...COLORMAPS.INFERNO.flat()],
    plot:
      dims +
      `
   let delta=vec2f(p)-res*0.5;
   let r=length(delta);
   let radius=min(res.x,res.y)*0.5;
   let theta=atan2(delta.y,delta.x);
   let norm=min(1.0,r/radius);
   let high=f32(min(d.x,d.y))*0.5;
   let freq=select(norm,(exp(norm*log(high+1.0))-1.0)/high,arg(3)>0.0)*0.5;
   let k=freq*vec2f(d)*vec2f(cos(theta),sin(theta));
   ${nearestBin}
   var most=length(z);
   var climb=0.5/radius;
   if(arg(3)>0.0){
    let edge=min((r+1.0)/radius,1.0);
    climb*=exp(edge*log(high+1.0))*log(high+1.0)/high;
   }
   let reach=vec2i(ceil(0.75*climb*vec2f(d)))+1;
   let middle=vec2i(floor(k+0.5));
   var found=false;
   if(r<=radius+0.5){
    for(var y=-reach.y;y<=reach.y;y++){
     for(var x=-reach.x;x<=reach.x;x++){
      let bin=middle+vec2i(x,y);
      if(!drawnAt(vec2f(bin),vec2f(d),vec2f(p),res,radius,high)){continue;}
      let at=vec2u(bin+vec2i(d))%d;
      let strength=length(readBin(at.y*d.x+at.x));
      most=select(strength,max(most,strength),found);
      found=true;
     }
    }
   }
   let t=log(1.0+most/n*arg(2))/log(1.0+arg(2));
   ${ramp(4)}
   c*=clamp(radius+0.5-r,0.0,1.0);`,
  }),
  "FFT Radial Profile": (o) => ({
    args: [+!!o.logScale, +!!o.showGrid],
    extra: `
  // The rings of the WebGL version, told apart by the same whole numbers.
  fn edge(column:i32,columns:i32,longest:i32)->i32{
   if(column<=0){return 0;}
   if(column>=columns){return (longest/2)*(longest/2)+1;}
   let r=(f32(column)-0.5)*f32(longest)/f32(2*columns);
   return i32(ceil(r*r));
  }
  fn firstBin(square:i32,stride:i32)->i32{
   if(square<=0){return 0;}
   var k=max(0,i32(sqrt(f32(square))/f32(stride))-1);
   for(var i=0;i<4;i++){if(k*stride*k*stride<square){k++;}}
   return k;
  }
  fn ring(low:i32,high:i32,pad:vec2i)->vec2f{
   let stride=max(pad.x,pad.y)/pad;
   let nyquist=pad/2;
   let pixels=f32(pad.x)*f32(pad.y);
   var sum=vec2f(0);
   for(var ky=0;ky<=nyquist.y;ky++){
    let row=ky*stride.y*ky*stride.y;
    if(row>=high){break;}
    let both=select(2.0,1.0,ky==0||ky==nyquist.y);
    let end=min(firstBin(high-row,stride.x),nyquist.x+1);
    for(var kx=firstBin(low-row,stride.x);kx<end;kx++){
     var value=readBin(u32(ky*pad.x+kx))/pixels;
     sum+=both*vec2f(dot(value,value),1);
     if(kx==0||kx==nyquist.x){continue;}
     value=readBin(u32(ky*pad.x+pad.x-kx))/pixels;
     sum+=both*vec2f(dot(value,value),1);
    }
   }
   return sum;
  }`,
    // Average each column only once, then draw the graph from this row.
    profile:
      dims +
      `
   let column=i32(i);
   let longest=i32(max(d.x,d.y));
   var sum=ring(edge(column,size.x,longest),edge(column+1,size.x,longest),vec2i(d));
   if(sum.y==0.0){sum=ring(edge(column-1,size.x,longest),edge(column+2,size.x,longest),vec2i(d));}
   let power=sum.x/max(1.0,sum.y);
   let y=select(power*1e3,1.0+log(max(power,1e-20))/log(1e12),arg(2)>0.0);
   tmp[2u*d.x*d.y+1u+i]=bitcast<u32>(clamp(y,0.0,1.0)*res.y);`,
    plot:
      dims +
      `
   let y=f32(size.y-1-p.y);
   let top=bitcast<f32>(tmp[2u*d.x*d.y+1u+u32(p.x)]);
   var bg=vec3f(20,24,28);
   if(arg(3)>0.0){
    let coord=vec2f(f32(p.x),y)/res;
    let grid=coord-floor(coord/0.1)*0.1;
    if(grid.y<0.005||grid.y>0.095){bg=mix(bg,vec3f(60,70,80),0.3);}
    if(grid.x<0.005||grid.x>0.095){bg=mix(bg,vec3f(60,70,80),0.3);}
   }
   let line=vec3f(120,220,120);
   if(y<top){bg=mix(bg,line,0.35);}
   c=mix(bg,line,1.0-smoothstep(0.0,1.5,abs(y-top)))/255.0;`,
  }),
};
