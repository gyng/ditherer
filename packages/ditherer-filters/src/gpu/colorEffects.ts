import { DITHER_LEVELS_WGSL } from "../filters/ditherLevelsContracts";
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
  if (![red, green, blue].every((n) => Number.isInteger(n) && n >= 2 && n <= 256)) return null;
  return pass(
    `
 let steps=vec3u(triple(0));
 let level=vec3u(floor(c*triple(0)+0.5));
 c=vec3f((level*255u+steps/2u)/steps)/255.0;`,
    red - 1,
    green - 1,
    blue - 1,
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
  "Metadata Mismatch Decode"(o) {
    // The source is encoded as Rec.601. Each row describes a different
    // decoder's Cr→R, Cb→G, Cr→G and Cb→B coefficients.
    const matrix = [
      [1.402, 0.344136, 0.714136, 1.772],
      [1.5748, 0.187324, 0.468124, 1.8556],
      [1.4746, 0.164553, 0.571353, 1.8814],
    ][["REC601", "REC709", "REC2020"].indexOf(String(o.matrixAssumption))];
    if (
      !matrix ||
      !["FULL", "LIMITED"].includes(String(o.rangeAssumption)) ||
      !["CENTER", "LEFT"].includes(String(o.chromaPlacement))
    )
      return null;
    return pass(
      `
 let rgb=c*255.0;
 var yy=0.299*rgb.r+0.587*rgb.g+0.114*rgb.b;
 let uv=(sampleAt(p).rgb+sampleAt(p+vec2i(i32(arg(4)),0)).rgb)*127.5;
 var cb=128.0-0.168736*uv.r-0.331264*uv.g+0.5*uv.b;
 var cr=128.0+0.5*uv.r-0.418688*uv.g-0.081312*uv.b;
 if(arg(8)>0.0){
   yy=16.0+yy*(219.0/255.0);
   cb=128.0+(cb-128.0)*(224.0/255.0);
   cr=128.0+(cr-128.0)*(224.0/255.0);
 }
 if(arg(5)>0.0){
   yy=(yy-16.0)*(255.0/219.0);
   cb=128.0+(cb-128.0)*(255.0/224.0);
   cr=128.0+(cr-128.0)*(255.0/224.0);
 }
 let decoded=vec3f(yy+arg(0)*(cr-128.0),
   yy-arg(1)*(cb-128.0)-arg(2)*(cr-128.0), yy+arg(3)*(cb-128.0));
 let gamma=pow(clamp(decoded/255.0,vec3f(0),vec3f(1)),vec3f(1.0/arg(6)));
 c=mix(gamma*255.0,rgb,arg(7))/255.0;`,
      ...matrix,
      +(o.chromaPlacement === "LEFT"),
      +(o.rangeAssumption === "LIMITED"),
      Math.max(0.05, Number(o.gammaAssumption)),
      Number(o.recoveryMix),
      +(o.encodedRange === "LIMITED"),
    );
  },
  Blend(o) {
    const mode = [
      "MULTIPLY",
      "SCREEN",
      "OVERLAY",
      "SOFT_LIGHT",
      "HARD_LIGHT",
      "DIFFERENCE",
      "EXCLUSION",
    ].indexOf(String(o.mode));
    const tint = o.color;
    if (
      mode < 0 ||
      !Array.isArray(tint) ||
      tint.length < 3 ||
      !tint.slice(0, 3).every(Number.isFinite)
    )
      return null;
    return pass(
      `
 let b=triple(0);
 let low=2.0*c*b;
 let high=1.0-2.0*(1.0-c)*(1.0-b);
 var blended=c*b;
 switch u32(arg(3)){
   case 1u:{blended=1.0-(1.0-c)*(1.0-b);}
   case 2u:{blended=select(low,high,c>=vec3f(0.5));}
   case 3u:{
     let lo=c-(1.0-2.0*b)*c*(1.0-c);
     let hi=c+(2.0*b-1.0)*(sqrt(c)-c);
     blended=select(lo,hi,b>=vec3f(0.5));
   }
   case 4u:{blended=select(low,high,b>=vec3f(0.5));}
   case 5u:{blended=abs(c-b);}
   case 6u:{blended=c+b-2.0*c*b;}
   default:{}
 }
 c=mix(c,clamp(blended,vec3f(0),vec3f(1)),arg(4));`,
      tint[0] / 255,
      tint[1] / 255,
      tint[2] / 255,
      mode,
      Number(o.opacity),
    );
  },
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
    return [
      {
        args: [...steps, side],
        extra: DITHER_LEVELS_WGSL,
        body: `
 // The lowest two coordinate bits select a quadrant in the Bayer matrix.
 let side=i32(arg(3));
 var order=0;
 for(var bit=1;bit<side;bit*=2){
   let x=(p.x/bit)%2;
   let y=(p.y/bit)%2;
   order=4*order+2*(x^y)+y;
 }
 let threshold=(f32(order)+0.5)/f32(side*side);
 c=pickLevel(c,triple(0),vec3f(threshold),false);`,
      },
    ];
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
      t - f,
      t + f,
      +!!o.invert,
      +(o.backgroundMode === "WHITE"),
    );
  },
};
