import type { FilterOptionValues } from "../filters/types";
import { profileDirections } from "../filters/fftRadialProfile";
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
 let point=(vec2u(p)*d/vec2u(size)+shift)%d;
 let z=readBin(point.y*d.x+point.x);`;

function center(o: FilterOptionValues, w: number, h: number) {
  return o.centred ? [w / 2, h / 2] : [0, 0];
}

const wrapped = `
 let padRes=vec2f(d);
 let point=vec2u(k-floor(k/padRes)*padRes)%d;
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
   let values=sign(z)*log(vec2f(1)+abs(z)/n*arg(4))/log(1.0+arg(4));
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
    let component=select(z.x,z.y,arg(6)==2.0);
    let v=sign(component)*log(1.0+abs(component)/arg(5)*arg(4))/log(1.0+arg(4));
    ${diverging(200)}
   }`,
    };
  },
  "FFT Cepstrum": (o, _, w, h) => ({
    args: [...center(o, w, h), Number(o.scale), +!!o.suppressDC, ...COLORMAPS.MAGMA.flat()],
    body: "v=vec2f(log(1.0+length(v)),0);",
    plot:
      indexed +
      `
   var cep=abs(z.x/n);
   if(arg(5)>0.0){cep*=smoothstep(2.0,10.0,length(vec2f(min(point,d-point))));}
   let t=log(1.0+cep*arg(4))/log(1.0+arg(4));` +
      ramp(6, COLORMAPS.MAGMA),
  }),
  "FFT Log-Polar": (o, _, w, h) => ({
    args: [
      Number(o.scale),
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
   let k=r*vec2f(cos(theta),sin(theta));
   ${wrapped}
   let t=log(1.0+length(z)*arg(2))/log(1.0+arg(2));` +
      ramp(6),
  }),
  "FFT Polar Heatmap": (o) => ({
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
   ${wrapped}
   let t=log(1.0+length(z)/n*arg(2))/log(1.0+arg(2));
   ${ramp(4)}
   c*=clamp(radius+0.5-r,0.0,1.0);`,
  }),
  "FFT Radial Profile": (o) => ({
    args: [
      Number(o.samples),
      +!!o.logScale,
      +!!o.showGrid,
      ...profileDirections(Number(o.samples)),
    ],
    // Average each column only once, then draw the graph from this row.
    profile:
      dims +
      `
   var sum=0.0;
   let freq=0.5*f32(i)/res.x;
   for(var j=0u;j<min(64u,u32(arg(2)));j++){
    let k=freq*vec2f(d)*vec2f(arg(5u+j*2u),arg(6u+j*2u));
    ${wrapped}
    sum+=dot(z,z);
   }
   let power=sum/max(1.0,arg(2))/n/n;
   let y=select(power*1e3,1.0+log(max(power,1e-20))/log(1e12),arg(3)>0.0);
   tmp[2u*d.x*d.y+1u+i]=bitcast<u32>(clamp(y,0.0,1.0)*res.y);`,
    plot:
      dims +
      `
   let y=f32(size.y-1-p.y);
   let top=bitcast<f32>(tmp[2u*d.x*d.y+1u+u32(p.x)]);
   var bg=vec3f(20,24,28);
   if(arg(4)>0.0){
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
