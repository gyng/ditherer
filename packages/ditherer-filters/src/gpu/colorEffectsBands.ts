import type { Pass } from "./device";
import type { FilterOptionValues } from "../filters/types";

// Two rounds of separable bilateral smoothing. The original remains in src
// while the same pair of byte planes ping-pongs in scratch.
function flatten(radius: number, scratch: number, horizontal: boolean, first = false): Pass {
  return {
    args: [radius],
    scratch,
    prepare: true,
    extra: `
 fn readCell(q:vec2i)->vec4f {
   return ${first ? "sampleAt(q)" : horizontal ? "unpack4x8unorm(tmp[indexAt(q)])" : "unpack4x8unorm(tmp[indexAt(q)+u32(params[3])])"};
 }`,
    body: `
 let center=readCell(p);
 var total=center;
 var mass=1.0;
 let radius=i32(arg(0));
 for(var k=-radius;k<=radius;k++){
   if(k==0){continue;}
   let d=f32(k)/arg(0);
   let v=readCell(p+${horizontal ? "vec2i(k,0)" : "vec2i(0,-k)"});
   let delta=v.rgb-center.rgb;
   let weight=exp(-d*d*1.6-dot(delta,delta)*55.0);
   total+=v*weight;
   mass+=weight;
 }
 tmp[${horizontal ? "i+u32(params[3])" : "i"}]=pack4x8unorm(total/mass);`,
  };
}

const helpers = `
 // Match the GLSL cubic's multiplication order. A differently grouped
 // smoothstep can flip a half-byte tie and move the next rim highlight.
 fn smoothBand(lo:f32,hi:f32,x:f32)->f32{
   let u=clamp((x-lo)/(hi-lo),0.0,1.0);
   return u*u*(3.0-2.0*u);
 }
 fn quantizeRange(v:f32,lo:f32,hi:f32,steps:f32,border:f32)->f32{
   let count=max(2.0,floor(steps+0.5))-1.0;
   let span=max(hi-lo,0.0001);
   let place=clamp((v-lo)/span,0.0,1.0)*count;
   let width=clamp(border*count/span,0.001,0.5);
   let stepped=floor(place)+smoothBand(0.5-width,0.5+width,fract(place));
   return mix(lo,hi,stepped/count);
 }
 fn biased(y:f32)->f32{
   return clamp(y+arg(5)*(0.5-y),0.0,1.0);
 }
 fn toneAt(q:vec2i)->f32{
   return biased(lum(unpack4x8unorm(tmp[indexAt(q)]).rgb));
 }`;

// Keep the same float32 rounding as the GL uniform tint. Normalize once
// before uploading, so the compiler can't reassociate this scale with
// the paint and steer a subsequent ink contour at a half-byte tie.
function normalizedTint(tint: unknown[]) {
  const f = Math.fround;
  const channel = (index: number) => f(Number(tint[index]) / 255);
  const r = channel(0),
    g = channel(1),
    b = channel(2);
  const rg = f(f(r * f(0.2126)) + f(g * f(0.7152)));
  const y = f(rg + f(b * f(0.0722)));
  const scale = f(1 / Math.max(y, f(0.05)));
  return [r * scale, g * scale, b * scale];
}

export function toneBands(o: FilterOptionValues, w: number, h: number): Pass[] | null {
  const low = o.shadowTint,
    high = o.highlightTint;
  if (!Array.isArray(low) || !Array.isArray(high) || low.length < 3 || high.length < 3) return null;
  // Equal smoothstep edges on flat regions are undefined in GL.
  if (!(Number(o.edgeSoftness) > 0)) return null;
  const radius = Math.max(1, Math.min(12, Math.round(Number(o.structureScale))));
  const scratch = w * h * 8;
  const horizontal = flatten(radius, scratch, true);
  const vertical = flatten(radius, scratch, false);
  return [
    flatten(radius, scratch, true, true),
    vertical,
    horizontal,
    vertical,
    {
      args: [
        Number(o.shadowThreshold),
        Number(o.highlightThreshold),
        Number(o.shadowSteps),
        Number(o.highlightSteps),
        Number(o.edgeSoftness),
        Number(o.bandBias),
        Number(o.colorSeparation),
        +!!o.preserveSkin,
        Number(o.mix),
        ...normalizedTint(low),
        ...normalizedTint(high),
      ],
      scratch,
      // Keep the same tie rounding as the final RGBA8 write in WebGL.
      // A following Levels adjustment can amplify a single changed byte.
      native: true,
      extra: helpers,
      body: `
 let flatColor=unpack4x8unorm(tmp[i]).rgb;
 let y=lum(flatColor);
 let v=biased(y);
 let low=min(arg(0),arg(1)-0.01);
 let high=max(arg(1),low+0.01);
 // Recreate the GL fragment quad for fwidth. Texture Y runs bottom-up.
 let dx=abs(toneAt(vec2i(p.x^1,p.y))-v);
 let dy=abs(toneAt(vec2i(p.x,size.y-1-((size.y-1-p.y)^1)))-v);
 let border=max((dx+dy)*0.75,arg(4)*0.25);
 var t=0.0;
 if(v<low){t=quantizeRange(v,min(0.055,low*0.3),low,arg(2),border);}
 else if(v<high){t=quantizeRange(v,low,high,max(arg(2),arg(3)),border);}
 else{t=quantizeRange(v,high,0.97,arg(3),border);}
 let paint=mix(vec3f(t),flatColor*(t/max(y,0.02)),smoothBand(0.01,0.06,y));
 let shadow=1.0-smoothBand(low-border,low+border,v);
 let glow=smoothBand(high-border,high+border,v);
 let dark=paint*triple(9);
 let bright=paint*triple(12);
 var grade=mix(mix(paint,dark,shadow*arg(6)),bright,glow*arg(6));
 grade=mix(vec3f(lum(grade)),grade,1.22);
 if(arg(7)>0.0){
   let cr=flatColor.r-y;
   let cb=flatColor.b-y;
   let skin=smoothBand(0.025,0.09,cr)*(1.0-smoothBand(0.3,0.42,cr))
     *smoothBand(-0.3,-0.035,cb)*(1.0-smoothBand(-0.035,0.025,cb));
   grade=mix(grade,mix(flatColor,paint,0.6),skin*0.7);
 }
 c=mix(c,grade,arg(8));`,
    },
  ];
}
