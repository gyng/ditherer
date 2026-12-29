import { toneBands } from "./colorEffectsBands";
import { paperTexture } from "./colorEffectsPaper";
import { animeGrade, cyanotype, infrared, filmGrain, polaroid, scanline } from "./colorEffectsFilm";
import { lut } from "./colorEffectsLut";
import { colorHalftone } from "./colorEffectsHalftone";
import type { Pass } from "./device";
import type { FilterOptionValues } from "../filters/types";

function pass(body: string, ...args: number[]): Pass[] {
  return [{ body, args }];
}

// Share the hue calculation between the HSV shift and the two hue masks.
// The masks use the distance in degrees across the red wraparound.
const hue = `
 let hi=max(c.r,max(c.g,c.b));
 let lo=min(c.r,min(c.g,c.b));
 let d=hi-lo;
 var sector=0.0;
 if(d>0.0){
   if(hi==c.r){sector=(c.g-c.b)/d+select(0.0,6.0,c.g<c.b);}
   else if(hi==c.g){sector=(c.b-c.r)/d+2.0;}
   else{sector=(c.r-c.g)/d+4.0;}
 }`;
const hueMask =
  hue +
  `
 let diff=abs((sector/6.0)*360.0-arg(0));
 let distance=min(diff,360.0-diff);`;

function quantize(red: number, green: number, blue: number) {
  return pass(
    `
 let band=triple(0);
 c=floor(floor(c*255.0/band+0.5)*band+0.5)/255.0;`,
    255 / (red - 1),
    255 / (green - 1),
    255 / (blue - 1),
  );
}

export const colorEffects: Record<
  string,
  (o: FilterOptionValues, w: number, h: number, frame: number) => Pass[] | null
> = {
  "Anime Tone Bands": toneBands,
  "Color Halftone Separate": colorHalftone,
  "Paper Texture": paperTexture,
  "Film Grain": filmGrain,
  Scanline: scanline,
  Polaroid: polaroid,
  "Anime Color Grade": animeGrade,
  Cyanotype: cyanotype,
  Infrared: infrared,
  LUT: lut,
  Binarize(o) {
    // A nearest palette leaves black and white alone. Alpha must stay opaque.
    const palette = o.palette as
      | { name?: string; options?: { levels?: number; colors?: unknown[] } }
      | undefined;
    if (
      palette?.name !== "nearest" ||
      !(Number(palette.options?.levels) >= 2) ||
      palette.options?.colors?.length ||
      !(Number(o.thresholdA) < 255)
    )
      return null;
    return pass(
      `c=select(vec3f(0),vec3f(1),working(c)>triple(0));`,
      Number(o.thresholdR) / 255,
      Number(o.thresholdG) / 255,
      Number(o.thresholdB) / 255,
    );
  },
  "Bit crush"(o) {
    const levels = 2 ** Number(o.bits);
    return quantize(levels, levels, levels);
  },
  "Chromatic Posterize": (o) => quantize(Number(o.levelsR), Number(o.levelsG), Number(o.levelsB)),
  "Smooth Posterize"(o) {
    const band = 255 / (Number(o.levels) - 1);
    return pass(
      `
 let v=c*255.0;
 let center=floor(v/arg(0)+0.5)*arg(0);
 var rgb=center;
 if(arg(1)>=1.0){
   let edge=arg(0)*0.5-arg(1);
   let t=max(vec3f(0),(abs(v-center)-edge)/(2.0*arg(1)));
   let next=clamp(center+sign(v-center)*arg(0),vec3f(0),vec3f(255));
   rgb=center+(next-center)*(t*t*(3.0-2.0*t));
 }
 c=floor(rgb+0.5)/255.0;`,
      band,
      band * Number(o.smoothness) * 0.5,
    );
  },
  "Posterize Dither"(o) {
    const steps = [o.levelsR, o.levelsG, o.levelsB].map((v) =>
      typeof v === "number" && Number.isFinite(v)
        ? Math.min(16, Math.max(2, Math.round(v))) - 1
        : 3,
    );
    const side = o.matrixSize === "2x2" ? 2 : o.matrixSize === "8x8" ? 8 : 4;
    return pass(
      `
 // The lowest two coordinate bits select a quadrant in the Bayer matrix.
 let side=i32(arg(3));
 var order=0;
 for(var bit=1;bit<side;bit*=2){
   let x=(p.x/bit)%2;
   let y=(p.y/bit)%2;
   order=4*order+2*(x^y)+y;
 }
 let threshold=(f32(order)+0.5)/f32(side*side);
 let steps=triple(0);
 let lower=min(floor(c*steps+0.0001),steps-1.0);
 let a=lower/steps;
 let b=(lower+1.0)/steps;
 var share=c*steps-lower;
 if(params[2]>0.0){
   let l=light(a);
   share=(light(c)-l)/(light(b)-l);
 }
 c=select(a,b,share>=vec3f(threshold));`,
      ...steps,
      side,
    );
  },
  "Light Leak"(o, w, h) {
    const color = o.color;
    if (!Array.isArray(color) || color.length < 3 || !(Number(o.spread) > 0)) return null;
    return pass(
      `
 let corner=vec2f(arg(3),arg(4));
 let gain=max(0.0,1.0-length(vec2f(p)-corner)/arg(5));
 c=screen(light(c)+light(triple(0)/255.0)*(gain*gain*arg(6)));`,
      color[0],
      color[1],
      color[2],
      o.position === "TR" || o.position === "BR" ? w - 1 : 0,
      o.position === "BL" || o.position === "BR" ? h - 1 : 0,
      Math.sqrt(w * w + h * h) * Number(o.spread),
      Number(o.intensity),
    );
  },
  "Color balance": (o) =>
    pass(
      `
 let l=lum(c)*4.0;
 let low=max(0.0,1.0-l);
 let high=max(0.0,l-3.0);
 c+=(triple(0)*low+triple(3)*(1.0-low-high)+triple(6)*high)*0.01;`,
      Number(o.shadowR),
      Number(o.shadowG),
      Number(o.shadowB),
      Number(o.midtoneR),
      Number(o.midtoneG),
      Number(o.midtoneB),
      Number(o.highlightR),
      Number(o.highlightG),
      Number(o.highlightB),
    ),
  "Color Pop"(o) {
    // smoothstep with equal edges has implementation-dependent tie behavior.
    if (!(Number(o.softness) > 0)) return null;
    const radius = Number(o.hueWidth);
    return pass(
      hueMask +
        `
 let fade=smoothstep(arg(1),arg(2),distance);
 let gray=floor(lum(c)*255.0+0.5)/255.0;
 c=mix(c,vec3f(gray),arg(3)*fade);`,
      Number(o.targetHue),
      radius,
      radius + Number(o.softness) * 90,
      Number(o.desaturateOthers),
    );
  },
  "Color Threshold": (o) =>
    pass(
      hueMask +
        `
 var sat=0.0;
 if(d>0.0){sat=d/select(hi+lo,2.0-hi-lo,hi+lo>1.0);}
 let outside=max(distance-arg(1),0.0)/max(arg(3)*90.0,0.001);
 let pale=max(arg(2)-sat,0.0)/max(arg(3)*0.3,0.001);
 let keep=(1.0-smoothstep(0.0,1.0,outside))*(1.0-smoothstep(0.0,1.0,pale));
 c=mix(c,vec3f(lum(c)),(1.0-keep)*arg(4));`,
      Number(o.hueCenter),
      Number(o.hueRange),
      Number(o.saturationMin),
      Number(o.softness),
      Number(o.mute),
    ),
  "Color shift": (o) =>
    pass(
      hue +
        `
 let h=fract((sector*60.0+arg(0))/360.0);
 let old=d/max(hi,0.00001);
 let boost=select(1.0,smoothstep(0.0,0.15,old),arg(1)>0.0);
 let sat=clamp(old+arg(1)*boost,0.0,1.0);
 let v=clamp(hi+arg(2),0.0,1.0);
 let phases=abs(fract(h+vec3f(0.0,2.0/3.0,1.0/3.0))*6.0-3.0);
 c=v*mix(vec3f(1),clamp(phases-1.0,vec3f(0),vec3f(1)),sat);`,
      Number(o.hue),
      Number(o.saturation),
      Number(o.value),
    ),
  "Dodge / Burn"(o) {
    const range = Number(o.range),
      strength = Number(o.strength);
    if (range < 0 || range > 255 || strength < 0 || strength > 1) return null;
    return pass(
      `
 let l=lum(c);
 let threshold=arg(0);
 var scale=1.0;
 if(l<threshold){scale+=arg(1)*(1.0-l/threshold);}
 if(l>threshold){scale-=arg(2)*(l-threshold)/(1.0-threshold);}
 c=screen(clamp(light(c)*scale,vec3f(0),vec3f(1)));`,
      range / 255,
      o.mode === "BURN" ? 0 : strength,
      o.mode === "DODGE" ? 0 : strength,
    );
  },
  "Luma Matte"(o) {
    // A hard edge can flip a pixel when luma rounds to a threshold.
    if (o.backgroundMode === "TRANSPARENT" || !(Number(o.feather) > 0)) return null;
    const t = Number(o.threshold),
      f = Number(o.feather);
    return pass(
      `
 let l=lum(c*255.0);
 var mask=smoothstep(arg(0),arg(1),l);
 if(arg(2)>0.0){mask=1.0-mask;}
 c=mix(vec3f(arg(3)),c,mask);`,
      Math.max(0, t - f),
      Math.min(255, t + f),
      +!!o.invert,
      +(o.backgroundMode === "WHITE"),
    );
  },
};
