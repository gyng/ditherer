import { buildBandPalette } from "../filters/paletteMapper";
import { postPalette } from "./palette";
import { rgb, type DisplayEffect } from "./displayEffectsPrint";
import { stripe } from "./stripes";

const duplex: DisplayEffect = (o) => [
  {
    args: [...rgb(o.inkA), ...rgb(o.inkB), ...rgb(o.paperColor), Number(o.mixCurve)],
    native: true,
    body: `
 let density=max(0.0,1.0-lum(c));
 let curve=max(0.25,arg(9));
 let dark=clamp(pow(density,curve)*0.9,0.0,1.0);
 let accent=clamp(pow(density,1.0/curve)*0.65,0.0,1.0);
 c=mix(mix(triple(6),triple(3),accent),triple(0),dark);`,
  },
];

// Match the byte rounding of the horizontal blur target.
const blurRows = (w: number, h: number, radius: number) => ({
  args: [radius],
  prepare: true,
  scratch: w * h * 4,
  body: `
   let r=i32(arg(0));
   var sum=vec3f(0);
   for(var j=-r;j<=r;j++){sum+=sampleAt(p+vec2i(j,0)).rgb;}
   tmp[i]=pack4x8unorm(vec4f(sum/f32(2*r+1),1));`,
});
const grainMerge: DisplayEffect = (o, w, h) => {
  const radius = Number(o.radius);
  if (!Number.isInteger(radius) || radius < 1 || radius > 10) return null;
  return [
    blurRows(w, h, radius),
    {
      args: [radius, Number(o.strength)],
      native: true,
      body: `
   let r=i32(arg(0));
   var sum=vec3f(0);
   for(var j=-r;j<=r;j++){sum+=unpack4x8unorm(tmp[indexAt(p-vec2i(0,j))]).rgb;}
   let avg=unpack4x8unorm(pack4x8unorm(vec4f(sum/f32(2*r+1),1))).rgb;
   c+=(c-avg)*arg(1);`,
    },
  ];
};

// This palette picks both the hue-band targets and the final output.
// Keep the intermediate byte rounding before a second match.
const mapper: DisplayEffect = (o) => {
  const count = Number(o.bandCount);
  const offset = Number(o.hueOffset);
  const palette = o.palette as Parameters<typeof buildBandPalette>[2];
  if (
    !Number.isInteger(count) ||
    count < 3 ||
    count > 16 ||
    !Number.isFinite(offset) ||
    !palette?.getColor
  )
    return null;
  const finish = postPalette(palette, 4 + count * 3);
  if (!finish) return null;
  const bands = buildBandPalette(count, offset, palette);
  return [
    {
      args: [
        count,
        offset,
        +!!o.preserveLuma,
        Number(o.saturationBoost),
        ...bands.flatMap(rgb),
        ...finish.args,
      ],
      native: true,
      extra: finish.extra,
      body: `
 let high=max(c.r,max(c.g,c.b));
 let span=high-min(c.r,min(c.g,c.b));
 var hue=0.0;
 if(span>0.00001){
   if(high==c.r){
     hue=(c.g-c.b)/span;hue-=floor(hue/6.0)*6.0;
   }else if(high==c.g){hue=(c.b-c.r)/span+2.0;}
   else{hue=(c.r-c.g)/span+4.0;}
   hue*=60.0;
   if(hue<0.0){hue+=360.0;}
 }
 let shifted=hue-arg(1);
 let angle=shifted-360.0*floor(shifted/360.0);
 let band=min(arg(0)-1.0,floor(angle/360.0*arg(0)));
 var ink=triple(4u+3u*u32(band));
 if(arg(2)>0.0){ink*=lum(c)/max(lum(ink),1.0/255.0);}
 let sat=select(0.0,span/high,high>0.00001);
 let center=(ink.r+ink.g+ink.b)/3.0;
 c=mix(vec3f(center),ink,sat*arg(3));
 ${finish.body}`,
    },
  ];
};

// The fine detail term compares the two-dimensional soft focus with
// neighbours of just the horizontal pass. Skip its scratch copy at zero.
const daguerreotype: DisplayEffect = (o, w, h) => {
  const radius = Math.max(0, Math.min(4, Math.round(Number(o.softFocus))));
  const angle = (Number(o.viewAngle) * Math.PI) / 180;
  return [
    ...(radius ? [blurRows(w, h, radius)] : []),
    {
      args: [
        radius,
        Number(o.silverTone),
        Number(o.vignette),
        Number(o.metallic),
        Number(o.gilding),
        Math.cos(angle),
        Math.sin(angle),
        Number(o.plateAge),
      ],
      native: true,
      extra: `
   fn rowColor(q:vec2i)->vec3f{return unpack4x8unorm(${radius ? "tmp" : "src"}[indexAt(q)]).rgb;}
   // The plate sees blue best and red hardly at all.
   fn plate(v:vec3f)->f32{return dot(light(v),vec3f(0.06,0.24,0.7));}
   fn exposed(q:vec2i)->f32{return plate(rowColor(q));}
   fn speckles(q:vec2f)->f32{
     var a=fract(q.xyx*0.1031);
     a+=dot(a,a.yzx+33.33);
     return fract((a.x+a.y)*a.z);
   }`,
      body: `
   let r=i32(arg(0));
   var sum=vec3f(0);
   for(var j=-r;j<=r;j++){sum+=rowColor(p+vec2i(0,j));}
   let l=plate(sum/f32(2*r+1));
   let x=vec2i(1,0);let y=vec2i(0,1);
   let detail=l-0.25*(exposed(p+x)+exposed(p-x)+exposed(p+y)+exposed(p-y));
   let scatter=clamp((pow(clamp(l,0.0,1.0),0.9)-0.5)*(1.0+arg(4)*0.5)+0.5+detail*1.1,0.0,1.0);
   let point=vec2f(pos.x,res.y-pos.y);
   let at=point/res*2.0-1.0;
   let field=clamp(0.5+0.5*dot(at,vec2f(arg(5),arg(6))),0.0,1.0);
   let reflection=(0.12+0.88*field)*arg(3);
   let gloss=mix(vec3f(0.13,0.145,0.17),vec3f(0.68,0.72,0.79),reflection);
   let silver=mix(vec3f(0.7,0.72,0.76),vec3f(0.92,0.84,0.68),arg(1));
   c=mix(mix(vec3f(0.018,0.021,0.026),gloss,0.32+reflection*0.48),silver,scatter);
   let edge=smoothstep(0.58,1.35,length(at*vec2f(0.84,1.0)));
   c*=1.0-edge*arg(2)*0.52;
   let spots=smoothstep(0.988,1.0,speckles(floor(point*0.5)));
   let scratch=smoothstep(0.493,0.5,abs(fract((point.x*0.19+point.y)/83.0)-0.5));
   let age=arg(7)*clamp(edge*0.42+spots*0.7+scratch*0.18,0.0,1.0);
   c=screen(mix(c,vec3f(0.22,0.13,0.075),age*0.58));`,
    },
  ];
};

export const printFinish: Record<string, DisplayEffect> = {
  Daguerreotype: daguerreotype,
  "Duplex Print": duplex,
  "Grain Merge": grainMerge,
  "Palette Mapper": mapper,
  "Stripe (Horizontal)": stripe(false),
  "Stripe (Vertical)": stripe(true),
};
