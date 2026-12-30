import { spectrogram } from "./spectrogram";
import { deepFry } from "./deepFry";
import { printFinish } from "./printFinish";
import { faxMachine } from "./faxMachine";
import { risograph, multiLayer } from "./risograph";
import { printInks } from "./printInks";
import { colormaps } from "../filters/thermalCamera";
import { crt } from "./displayEffectsCrt";
import { printEffects, rgb, type DisplayEffect } from "./displayEffectsPrint";

const bayer4 = `
fn bayer4(cell:vec2i)->f32{
  let ranks=array<i32,16>(0,8,2,10,12,4,14,6,3,11,1,9,15,7,13,5);
  return (f32(ranks[(cell.y&3)*4+(cell.x&3)])+0.5)/16.0;
}`;
const anaglyph: DisplayEffect = (o) => {
  const mode = ["RED_CYAN", "RED_GREEN", "MAGENTA_GREEN", "YELLOW_BLUE"].indexOf(String(o.mode));
  const depth = ["LUMINANCE", "EDGE", "CONSTANT"].indexOf(String(o.depthSource));
  if (mode < 0 || depth < 0) return null;
  return [
    {
      native: true,
      args: [mode, depth, Number(o.strength), Number(o.convergence)],
      extra: `
fn lumaAt(p:vec2i)->f32{
  let v=sampleAt(p).rgb;
  return v.r*0.2126+v.g*0.7152+v.b*0.0722;
}
fn line(p:vec2i,axis:vec2i)->f32{
  return lumaAt(p-axis)+2.0*lumaAt(p)+lumaAt(p+axis);
}`,
      body: `
    var depth=lumaAt(p);
    if(arg(1)==1.0){
      let x=vec2i(1,0);let y=vec2i(0,1);
      let gradient=vec2f(line(p+x,y)-line(p-x,y),line(p+y,x)-line(p-y,x));
      depth=length(gradient);
    }else if(arg(1)==2.0){depth=1.0;}
    let disparity=vec2f((clamp(depth,0.0,1.0)-arg(3))*arg(2)*0.5,0.0);
    let left=light(interpolateAt(vec2f(p)-disparity).rgb);
    let right=light(interpolateAt(vec2f(p)+disparity).rgb);
    if(arg(0)==0.0){
      c=vec3f(
        dot(vec3f(0.4561,0.500484,0.176381),left)+dot(vec3f(-0.0434706,-0.0879388,-0.00155529),right),
        dot(vec3f(-0.0400822,-0.0378246,-0.0157589),left)+dot(vec3f(0.378476,0.73364,-0.0184503),right),
        dot(vec3f(-0.0152161,-0.0205971,-0.00546856),left)+dot(vec3f(-0.0721527,-0.112961,1.2264),right));
    }else{
      let a=lum(left);let b=lum(right);
      c=vec3f(a,b,0.0);
      if(arg(0)==2.0){c.b=a;}
      if(arg(0)==3.0){c=vec3f(a,a,b);}
    }
    c=screen(clamp(c,vec3f(0),vec3f(1)));`,
    },
  ];
};

const lcd: DisplayEffect = (o) => {
  const layout = ["STRIPE", "PENTILE", "DIAMOND"].indexOf(String(o.subpixelLayout));
  const pitch = Math.round(Number(o.pixelSize));
  if (layout < 0 || pitch < 4 || pitch > 24) return null;
  return [
    {
      args: [layout, pitch, Number(o.brightness), Number(o.gapDarkness)],
      body: `
    let pitch=i32(arg(1));let cell=p/pitch;
    let source=sampleAt(cell*pitch+pitch/2).rgb*arg(2);
    let f=vec2f(p%pitch)/arg(1);
    var channel=-1;
    if(arg(0)==0.0){
      let x=f.x*3.0;
      if(f.y>=0.06&&f.y<=0.94&&fract(x)>=0.06&&fract(x)<=0.94){channel=i32(x);}
    }else if(arg(0)==1.0){
      if(all(f>=vec2f(0.06))&&all(f<=vec2f(0.94))&&abs(f.x-0.5)>=0.05){
         channel=select((cell.x+cell.y)%2*2,1,f.x>=0.5);
      }
    }else{
      let q=abs(f-0.5);
      if(q.x+abs(q.y-0.25)<=0.18){channel=1;}
      else if(q.y+abs(q.x-0.25)<=0.22){channel=select(0,2,f.x>0.5);}
    }
    c=vec3f(0.12*(1.0-arg(3)));
    if(channel>=0){c=vec3f(0);c[channel]=source[channel];}`,
    },
  ];
};

const dotMatrix: DisplayEffect = (o) => {
  const dot = Math.round(Number(o.dotSize)),
    spacing = Math.round(Number(o.spacing));
  if (dot < 2 || dot > 12 || spacing < 1 || spacing > 8) return null;
  return [
    {
      args: [
        dot + spacing,
        dot * 0.5,
        Number(o.inkDensity),
        ...rgb(o.inkColor),
        ...rgb(o.paperColor),
      ],
      extra: bayer4,
      body: `
    let cell=p/i32(arg(0));let origin=vec2f(cell)*arg(0);
    var sum=0.0;
    for(var y=0;y<4;y++){for(var x=0;x<4;x++){
      let point=origin+(vec2f(f32(x),f32(y))+0.5)*arg(0)*0.25;
      let v=sampleAt(vec2i(point)).rgb;
      sum+=v.r*0.2126+v.g*0.7152+v.b*0.0722;
    }}
    let density=(1.0-sum/16.0)*arg(2);
    let d=length(pos-origin-arg(0)*0.5);
    let coverage=select(0.0,1.0-smoothstep(arg(1)-0.5,arg(1)+0.5,d),density>=bayer4(cell));
    c=mix(triple(6),triple(3),coverage);`,
    },
  ];
};

const nightVision: DisplayEffect = (o, w, h, frame) => {
  const r = Number(o.bloomRadius);
  if (!Number.isInteger(r) || r < 0 || r > 8) return null;
  const args = [
    Number(o.gain),
    r,
    Number(o.bloomStrength),
    Number(o.grain),
    Number(o.vignette),
    ((frame * 7919 + 31337) % 1000000) * 0.001,
  ];
  const scratch = w * h * 4;
  return [
    {
      args,
      scratch,
      prepare: true,
      body: `
     var sum=0.0;
     let r=i32(arg(1));
     var value=0u;
     for(var j=-r;j<=r;j++){
       let v=sampleAt(p+vec2i(j,0)).rgb;
       let l=v.r*0.2126+v.g*0.7152+v.b*0.0722;
       // Use the same normalized byte for the center and the glow
       // as the GL amplification pass writing its RG8 texture.
       let k=pack4x8unorm(vec4f(1.0-exp(-l*arg(0))));
       if(j==0){value=k&255u;}
       sum+=max(0.0,unpack4x8unorm(k).r-0.6);
     }
     let glow=select(0.0,round(sum/f32(2*r+1)*255.0),r>0);
     tmp[i]=value+256u*u32(glow);`,
    },
    {
      args,
      scratch,
      native: true,
      extra: `
fn noise(point:vec2f,seed:f32)->f32{
  var t=fract(point*vec2f(443.897,441.423)+seed);
  t+=dot(t,t.yx+19.19);
  return fract((t.x+t.y)*t.x);
}`,
      body: `
     var sum=0.0;
     let r=i32(arg(1));
     for(var j=-r;j<=r;j++){
       sum+=unpack4x8unorm(tmp[indexAt(p+vec2i(0,j))]).g;
     }
     let glow=round(sum/f32(2*r+1)*255.0)/255.0;
     var v=clamp(unpack4x8unorm(tmp[i]).r+glow*arg(2),0.0,1.0);
     if(arg(3)>0.0){
       let amplitude=arg(3)*(0.018+0.19*sqrt(v));
       let delta=noise(vec2f(p),arg(5))+noise(vec2f(p+vec2i(37,71)),arg(5)+19.0)-1.0;
       v+=delta*amplitude;
     }
     if(arg(4)>0.0){
       let d=length((vec2f(p)-res*0.5)/(min(res.x,res.y)*0.5));
       let edge=1.0-arg(4)*0.3;
       let fade=1.0-clamp((d-edge)/(1.0-edge+0.001),0.0,1.0);
       v=select(v*fade*fade,0.0,d>1.0);
     }
     c=vec3f(20.0/255.0,1.0,20.0/255.0)*clamp(v,0.0,1.0);`,
    },
  ];
};

const thermal: DisplayEffect = (o, _w, _h, frame) => {
  const ramp = colormaps[String(o.colormap)];
  if (!Array.isArray(ramp)) return null;
  return [
    {
      args: [
        Number(o.level),
        Number(o.span),
        Number(o.contrast),
        Number(o.sensorWidth),
        Number(o.noiseAmount),
        Number(o.fixedPatternNoise),
        (frame % 256) * 7919 + 31337,
        o.crosshair ? 1 : 0,
        ramp.length - 1,
        ...ramp.flat().map((v) => v / 255),
      ],
      extra: `
fn temperature(point:vec2f,seed:f32)->f32{
  return fract(sin(dot(point,vec2f(12.9898,78.233))+seed)*43758.5453);
}
fn visibleLuma(pixel:vec2f)->f32{
  let q=vec2i(floor(pixel));
  return lum(sampleAt(vec2i(q.x,dims().y-1-q.y)).rgb);
}
fn gradient(t:f32)->vec3f{
  let f=clamp(t,0.0,1.0)*arg(8);
  let j=u32(f);
  if(f>=arg(8)){return triple(9u+3u*j);}
  return mix(triple(9u+3u*j),triple(12u+3u*j),fract(f));
}`,
      body: `
    let xy=vec2f(f32(p.x),f32(size.y-1-p.y));
    let pitch=max(1.0,res.x/max(1.0,arg(3)));
    let cell=floor(xy/pitch);
    let center=(cell+0.5)*pitch;
    let offset=vec2f(pitch*0.27);
    let skew=offset*vec2f(-1,1);
    var l=visibleLuma(center)*0.4;
    l+=visibleLuma(center+offset)*0.15;
    l+=visibleLuma(center+skew)*0.15;
    l+=visibleLuma(center-skew)*0.15;
    l+=visibleLuma(center-offset)*0.15;
    let span=max(0.01,arg(1));
    let temp=((l-(arg(0)-span*0.5))/span-0.5)*arg(2)+0.5;
    let noise=(temperature(cell,9.17)-0.5)*arg(5)+(temperature(cell,arg(6))-0.5)*arg(4);
    c=gradient(temp+noise);
    if(arg(7)>0.0){
      let d=abs(xy-floor(res*0.5));let length=floor(min(res.x,res.y)*0.04);
      let gap=max(2.0,floor(length*0.4));
      let dist=max(d.x,d.y);
      if(min(d.x,d.y)<0.5&&dist>=gap&&dist<=gap+length){c=gradient(0.85);}
    }`,
    },
  ];
};

export const displayEffects: Record<string, DisplayEffect> = {
  rgbStripe: crt,
  ...printEffects,
  ...printInks,
  Spectrogram: spectrogram,
  ...printFinish,
  "Deep fry": deepFry,
  "Fax Machine": faxMachine,
  Risograph: risograph,
  "Risograph (multi-layer)": multiLayer,
  "Thermal camera": thermal,
  "Night vision": nightVision,
  Anaglyph: anaglyph,
  "LCD Display": lcd,
  "Dot Matrix": dotMatrix,
};
