import {
  HSV_NEAREST,
  LAB_NEAREST,
  OKLAB_NEAREST,
  RGB_APPROX,
  RGB_NEAREST,
} from "../constants/color";
import { buildNearestLUT } from "../palettes/backend";
import { MAX_COLORS } from "../palettes/paletteGL";
import {
  referenceTable,
  resolvePaletteColorAlgorithm,
  rgba2hsva,
  rgba2laba,
  rgba2oklaba,
  srgbToLinearF,
} from "../utils/index";

const white = referenceTable.CIE_1931.D65;

export const displayLab = `
fn displayColor(v:vec3f)->vec3f{
 let y=(v.x+16.0)/116.0;
 let t=vec3f(y+v.y/500.0,y,y-v.z/200.0);
 let cubic=t*t*t;
 let xyz=select((t-16.0/116.0)/7.787,cubic,cubic>vec3f(0.008856))*vec3f(${white.x},${white.y},${white.z})/100.0;
 return rounded(screen(vec3f(dot(xyz,vec3f(3.2406,-1.5372,-0.4986)),dot(xyz,vec3f(-0.9689,1.8758,0.0415)),dot(xyz,vec3f(0.0557,-0.204,1.057)))));
}
`;

const spaces = [RGB_NEAREST, RGB_APPROX, HSV_NEAREST, LAB_NEAREST, OKLAB_NEAREST];

// Mirror palettes/paletteGL.ts. Keep displayed RGB and matching coordinates
// separate. Converting even RGB swatches to bytes again can break a tie.
export const match = `
fn paletteOklab(rgb:vec3f)->vec3f{
  let c=light(rgb);
  let value=vec3f(dot(c,vec3f(0.4122214708,0.5363325363,0.0514459929)),
    dot(c,vec3f(0.2119034982,0.6806995451,0.1073969566)),
    dot(c,vec3f(0.0883024619,0.2817188376,0.6299787005)));
  // Diffusion can carry a negative residual into a channel.
  let lms=sign(value)*pow(abs(value),vec3f(1.0/3.0));
  return vec3f(dot(lms,vec3f(0.2104542553,0.793617785,-0.0040720468)),
    dot(lms,vec3f(1.9779984951,-2.428592205,0.4505937099)),
    dot(lms,vec3f(0.0259040371,0.7827717662,-0.808675766)));
}
fn paletteLab(rgb:vec3f)->vec3f{
  let c=light(rgb)*100.0;
  var xyz=vec3f(dot(c,vec3f(0.4124,0.3576,0.1805)),
    dot(c,vec3f(0.2126,0.7152,0.0722)),
    dot(c,vec3f(0.0193,0.1192,0.9505)))/vec3f(${white.x.toFixed(6)},${white.y.toFixed(6)},${white.z.toFixed(6)});
  xyz=select(xyz*7.787+16.0/116.0,pow(max(xyz,vec3f(0)),vec3f(1.0/3.0)),xyz>vec3f(0.008856));
  return vec3f(116.0*xyz.y-16.0,500.0*(xyz.x-xyz.y),200.0*(xyz.y-xyz.z));
}
fn paletteHsv(c:vec3f)->vec3f{
  let high=max(c.r,max(c.g,c.b));
  let span=high-min(c.r,min(c.g,c.b));
  if(span<=0.0){return vec3f(0,0,high);}
  var h=select(4.0+(c.r-c.g)/span,2.0+(c.b-c.r)/span,c.g==high);
  h=select(h,(c.g-c.b)/span,c.r==high)*60.0;
  return vec3f(select(h,h+360.0,h<0.0),span/high,high);
}
fn paletteApprox(a:vec3f,b:vec3f)->f32{
  let red=(a.r+b.r)*0.5;
  let d=a-b;
  return (2.0+red/256.0)*d.r*d.r+4.0*d.g*d.g+(2.0+(255.0-red)/256.0)*d.b*d.b;
}
fn nearestColor(rgb:vec3f,base:u32)->vec3f{
  let count=u32(arg(base));let space=u32(arg(base+1u));let quantizeRGB=arg(base+2u)>0.0;
  let small=quantizeRGB && count<=64u;
  var query=rgb*255.0;
  if(quantizeRGB){
    query=working(rgb);
    if(!small){query*=255.0;}
  }else if(space==3u){query=paletteHsv(rgb);}
  else if(space==4u){query=paletteLab(rgb);}
  else if(space==5u){query=paletteOklab(rgb);}
  var least=1e20;var best=0u;
  for(var j=0u;j<count;j++){
    var v=triple(base+6u+6u*j);
    if(quantizeRGB && params[2]==0.0){
      v=triple(base+3u+6u*j);
      if(!small){v=round(v*255.0);}
    }
    var score:f32;
    if(space==2u){
      // Match Quantize's GLSL expression. Scaling the difference instead
      // of each color changes which swatch wins a near tie on some GPUs.
      if(small){score=paletteApprox(query*255.0,v*255.0);}
      else{score=paletteApprox(query,v);}
    }else{
      var d=query-v;
      if(space==3u){d.x=min(abs(d.x),360.0-abs(d.x))/180.0;}
      score=dot(d,d);
    }
    if(score<least){least=score;best=j;}
  }
  return triple(base+3u+6u*best);
}`;

// Quantize compares RGB in the working space. Its small shader uses
// normalized values, the shared large-palette matcher uses 0..255.
export function matchColors(palette: unknown, quantize = false) {
  const colors = (palette as { options?: { colors?: number[][] } })?.options?.colors;
  const algorithm = resolvePaletteColorAlgorithm(palette);
  const space = spaces.indexOf(algorithm ?? "") + 1;
  if (!space || !Array.isArray(colors) || !colors.length || colors.length > MAX_COLORS) return null;
  const quantizeRGB = quantize && (algorithm === RGB_NEAREST || algorithm === RGB_APPROX);
  const args = [colors.length, space, +quantizeRGB];
  for (const color of colors) {
    if (
      !Array.isArray(color) ||
      color.length < 3 ||
      color.length > 4 ||
      color.some((c) => !Number.isInteger(c) || c < 0 || c > 255)
    )
      return null;
    const rgb = color.slice(0, 3);
    let place = rgb;
    if (quantizeRGB) place = rgb.map((v) => srgbToLinearF(v) * (colors.length <= 64 ? 1 : 255));
    else if (algorithm === HSV_NEAREST) place = rgba2hsva(color).slice(0, 3);
    else if (algorithm === LAB_NEAREST) place = rgba2laba(color).slice(0, 3);
    else if (algorithm === OKLAB_NEAREST) place = rgba2oklaba(color).slice(0, 3);
    args.push(...rgb.map((v) => v / 255), ...place);
  }
  return { args, extra: match, body: "c=nearestColor(c,0u);" };
}

// A filter matching the finished picture goes through an RGBA8 render target
// first. Keep that byte rounding even when doing both operations in one pass.
// The offset is the length of the filter's own fixed argument block.
export function postPalette(palette: unknown, offset: number) {
  const p = palette as { name?: string; options?: { levels?: number; colors?: number[][] } };
  if (p?.name === "nearest" && !p.options?.colors?.length) {
    const levels = p.options?.levels ?? 256;
    if (!Number.isInteger(levels) || levels < 1 || levels > 256) return null;
    if (levels === 256) return { args: [], extra: "", body: "" };
    return {
      args: Array.from(buildNearestLUT(levels)),
      extra: "",
      body: `
 let packed=pack4x8unorm(vec4f(c,1));
 for(var j=0u;j<3u;j++){c[j]=arg(${offset}u+((packed>>(8u*j))&255u))/255.0;}`,
    };
  }
  const pass = matchColors(palette);
  if (!pass) return null;
  pass.body = `c=nearestColor(unpack4x8unorm(pack4x8unorm(vec4f(c,1))).rgb,${offset}u);`;
  return pass;
}
