import { textureShader } from "./texturePass";
import { materials } from "./fixedMaterials";
import { generatorEffects } from "./generatorEffects";
import { cameraEffects } from "./cameraEffects";
import { instrumentEffects } from "./instrumentEffects";
import { retroDisplays } from "./retroDisplays";
import { textureEffects } from "./textureEffects";
import { ham6 } from "./ham6";
import { dataBend } from "./dataBend";
import { liquidGlass } from "./liquidGlass";
import { glassRenderer } from "./stainedGlass";
import { SURFACE } from "../utils/shape";
import { COLOR } from "../constants/controlTypes";
import type { FilterOptionValues } from "../filters/types";
import { filterIndex } from "../filters/index";
import { FLOW_MAIN, fixedSource, numberOr, uniformValue } from "../utils/shaderFilter";
import { emitShade, emitFragment } from "./emitShade";
import type { Pass } from "./device";

// shaderFilter's opaque nearest-sampling path. WebGL uploads the source with
// a vertical flip, so a tie between rows takes the texel above.
const computeSource = `
fn fx_raw(p:vec2f)->vec4f{
  let res=vec2f(dims());
  let uv=clamp(p/res,vec2f(0),vec2f(1));
  return sampleAt(vec2i(i32(uv.x*res.x),dims().y-1-i32((1.0-uv.y)*res.y)));
}
`;
// WebGL stores the keyer's straight RGBA before the 2D readout converts
// it to premultiplied bytes and back. Transparent RGB must end up black.
const keyed = `
  let keyed=fx_shade(pos);
  let a=round(clamp(fx_alpha,0.0,1.0)*255.0);
  let rgb=round(clamp(keyed,vec3f(0),vec3f(1))*255.0)/255.0;
  c=round(round(rgb*a)*255.0/max(1.0,a))/255.0;
  alpha=a/255.0;`;
const sampledSource = (paint = false) => `
var<private> fx_high:f32=0.0;
fn fx_painted(p:vec2f)->vec4f{return textureSampleLevel(guide,filtering,coord(p),0.0);}
fn fx_flowAt(p:vec2f)->vec4f{return textureSampleLevel(state,filtering,coord(p),0.0);}
fn fx_heading(p:vec2f)->f32{
  let t=fx_flowAt(p).rg*2.0-1.0;
  return 0.5*atan2(t.x,-t.y+1e-5)-0.25*3.14159265;
}
fn hasDepth()->bool{return arg(1)>0.5;}
fn fx_raw(p:vec2f)->vec4f{return textureSampleLevel(source,filtering,coord(p),0.0);}
fn fx_nearAt(p:vec2f)->f32{return nearAt(p);}
fn fx_normalAt(p:vec2f,extent:f32,strength:f32)->vec3f{
  let res=vec2f(dims());
  return normalAt(p,extent,strength,min(res.x,res.y));
}
@fragment fn effect(in:Quad)->@location(0) vec4f{
  let p=vec2f(in.uv.x,1.0-in.uv.y)*vec2f(dims());
  let color=fx_shade(p);
  return vec4f(color,${paint ? "fx_high" : "1.0"});
}
`;
let flowSource: string | null | undefined;
function directionField() {
  if (flowSource === undefined) {
    flowSource = emitFragment(FLOW_MAIN, new Map([["u_res", { text: "vec2f(dims())", width: 2 }]]));
  }
  return flowSource;
}
const helpers = `
var<private> fx_alpha:f32=-1.0;
fn fx_src(p:vec2f)->vec3f{return fx_raw(p).rgb;}
fn fx_area(p:vec2f,extent:f32)->vec3f{
  var total=vec3f(0);
  for(var y=0;y<4;y++){for(var x=0;x<4;x++){
    total+=fx_src(p+(vec2f(f32(x),f32(y))-1.5)*extent*0.25);
  }}
  return total*0.0625;
}
fn fx_hash(p:vec2f)->f32{
  var q=fract(p.xyx*0.1031);
  q+=dot(q,q.yzx+33.33);
  return fract((q.x+q.y)*q.z);
}
fn fx_hash2(p:vec2f)->vec2f{return vec2f(fx_hash(p),fx_hash(p+57.31));}
fn fx_noise(p:vec2f)->f32{
  let i=floor(p);
  let t=fract(p);
  let f=t*t*(3.0-2.0*t);
  return mix(mix(fx_hash(i),fx_hash(i+vec2f(1,0)),f.x),
             mix(fx_hash(i+vec2f(0,1)),fx_hash(i+vec2f(1,1)),f.x),f.y);
}
fn fx_fbm(p:vec2f)->f32{
  return 0.53*fx_noise(p)+0.27*fx_noise(p*2.03+7.1)+0.2*fx_noise(p*4.01+3.7);
}
fn fx_turn(a:f32)->mat2x2f{
  let c=cos(a);let s=sin(a);return mat2x2f(c,s,-s,c);
}
fn fx_inside(d:f32)->f32{return clamp(0.5-d,0.0,1.0);}
`;

type Build = (options: FilterOptionValues, w: number, h: number, frame: number) => Pass[] | null;
function fixed(name: string): Build {
  // Compile each registered source once on first use. Uniforms and elapsed
  // time travel as data and never modify the program or its cache key.
  let extra: string | null | undefined;
  let render: ReturnType<typeof textureShader> | undefined;
  return (options, w, h, frame) => {
    const source = fixedSource(filterIndex[name].func);
    if (!source) return null;
    const sampled = source.shape || source.flow || !!source.finish || rasterEffects.has(name);
    const shape = source.shape && (name === "Depth Map" || options.surface === SURFACE.SHAPE);
    if (source.shape && !shape && options.surface !== SURFACE.BRIGHTNESS) return null;
    // The host has already applied the flash limit to Strobe's period.
    // Read the same beat clock as the WebGL path, including its fallback.
    const clock = name === "Strobe";
    const elapsed = frame * 0.04;
    const args = [
      clock
        ? numberOr(options._beats, elapsed * 2)
        : elapsed * numberOr(options.speed, source.speed),
      +shape,
    ];
    if (extra === undefined) {
      const inputs = new Map([
        ["u_res", { text: "vec2f(dims())", width: 2 }],
        [clock ? "u_beats" : "u_time", { text: "arg(0)", width: 1 }],
        ["u_hasShape", { text: "arg(1)", width: 1 }],
      ]);
      let i = 2;
      for (const [key, definition] of source.uniforms) {
        const width = definition.type === COLOR ? 3 : 1;
        inputs.set("u_" + key, { text: (width === 3 ? "triple(" : "arg(") + i + ")", width });
        i += width;
      }
      const code = emitShade(source.shader, inputs);
      extra = code
        ? (sampled ? sampledSource(!!source.finish) : computeSource) + helpers + code
        : null;
      if (sampled && extra) {
        const flow = source.flow ? directionField() : null;
        const finish = source.finish
          ? emitShade(source.finish.replace(/\bfinish(?=\s*\()/, "shade"), inputs)
          : null;
        if ((source.flow && !flow) || (source.finish && !finish)) extra = null;
        else
          render = textureShader(extra, {
            ...(flow && { field: { source: flow, scale: 3 } }),
            ...(finish && { finish: sampledSource() + helpers + finish }),
          });
      }
    }
    if (!extra) return null;
    for (const [key, definition] of source.uniforms) {
      const value = uniformValue(definition, options[key]);
      if (typeof value === "number") args.push(value);
      else args.push(...value);
    }
    if (!args.every((v) => Number.isFinite(Math.fround(v)))) return null;
    if (render) {
      return [{ args, body: "", render: render(w, h, shape) }];
    }
    return [
      { native: true, extra, args, body: name === "Chroma key" ? keyed : "c=fx_shade(pos);" },
    ];
  };
}

const rasterEffects = new Set([
  "Macroblock Smear",
  "Iron Filings",
  "Plasma Display",
  "Broken Screen",
  "Bubble Wrap",
  "Chladni Plate",
  "Circuit Board",
  "Crayon",
  "Cubist",
  "Deband",
  "Ferrofluid",
  "Fire",
  "Fluted Glass",
  "Folded Poster",
  "Fresco",
  "Frost",
  "Gold Leaf",
  "Heat Haze",
  "Hologram",
  "LED Wall",
  "Linocut",
  "Fine Print",
  "Retro Pattern",
  "Neoplastic Grid",
  "Mirror Ball",
  "Ocean",
  "Page Curl",
  "Perforated Metal",
  "Pin Art",
  "Pinhole Camera",
  "Pointillism",
  "Print Gallery",
  "Rain on Glass",
  "Seven-Segment",
  "Slide Projector",
  "Speed Lines",
  "Spiral Line",
]);
const names = [
  "Pencil Sketch",
  "Watercolor",
  "Brush Strokes",
  "Impasto",
  "Soft Pastel",
  "Sumi-e",
  "Starry Swirls",
  "Ukiyo-e",
  "Anime Sparkles",
  "Aurora",
  "Autostereogram",
  "Broken Screen",
  "Bubble Wrap",
  "Chalkboard",
  "Chladni Plate",
  "Circuit Board",
  "Color E-Paper",
  "Crayon",
  "Cubist",
  "Deband",
  "Depth Map",
  "Ferrofluid",
  "Fire",
  "Fluted Glass",
  "Folded Poster",
  "Fresco",
  "Frost",
  "Gold Leaf",
  "Guilloché",
  "Handheld LCD",
  "Heat Haze",
  "Hologram",
  "Iron Filings",
  "Kintsugi",
  "Knitted",
  "LED Wall",
  "Linocut",
  "Survey Map",
  "Autochrome",
  "Film Stock",
  "CCD Camera",
  "Wet Plate",
  "Satellite Radar",
  "City Map",
  "Retro Pattern",
  "Fine Print",
  "Byzantine Mosaic",
  "Neoplastic Grid",
  "Macroblock Smear",
  "Manga Page",
  "Mirror Ball",
  "Normal Map",
  "Ocean",
  "Page Curl",
  "Perforated Metal",
  "Pin Art",
  "Pinhole Camera",
  "Plasma Display",
  "Pointillism",
  "Print Gallery",
  "Rain on Glass",
  "Raked Sand",
  "Rolling Fog",
  "Sequins",
  "Seven-Segment",
  "Slide Projector",
  "Snowfall",
  "Speed Lines",
  "Spiral Line",
  "Split-Flap Board",
  "Stencil Spray",
  "Technicolor",
  "Thunderstorm",
  "Toy Bricks",
  "Truchet Tiles",
  "Underwater",
  "Volumetric Clouds",
  "Woven Cloth",
];
export const stained = glassRenderer(() => sampledSource() + helpers);
const shading = {
  ...Object.fromEntries(names.map((name) => [name, fixed(name)])),
  ...materials,
  ...generatorEffects,
  ...cameraEffects,
  ...instrumentEffects,
  ...retroDisplays,
  "Liquid Glass": liquidGlass,
  "Stained Glass": stained.pass,
};
export const fixedEffects: Record<string, Build> = {
  ...shading,
  ...textureEffects,
  "Amiga HAM6": ham6,
  "Data Bend": dataBend,
  "Chroma key": fixed("Chroma key"),
  Strobe: fixed("Strobe"),
};
export const proceduralEffects = new Set(Object.keys(shading));
