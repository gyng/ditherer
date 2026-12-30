import { defaults, glyphsOf } from "../filters/ascii";
import { drawTextAtlas, paintOf, SHADES } from "../filters/asciiGL";
import type { FilterOptionValues } from "../filters/types";
import { releasePooledCanvas } from "../utils/index";
import type { Stage } from "./device";

// Reduce a cell once to its ink and glyph. Keep both in the same temporary
// buffer after the atlas, preserving the order of overlapping glyphs.
export function asciiStage(
  index: number,
  o: FilterOptionValues,
  width: number,
  height: number,
): Stage | null {
  const size = Math.round(Number(o.cellSize));
  if (
    !(size >= 4 && size <= 32) ||
    !(Number(o.characterSizeVariation) <= 0) ||
    !(Number(o.characterFlip) <= 0) ||
    (o.classicGreen && o.greenPhosphorGlow) ||
    typeof o.charset !== "string" ||
    typeof o.background !== "string"
  )
    return null;
  const count = Math.ceil(width / size) * Math.ceil(height / size);
  return {
    index,
    feedbackScratch: count * 8,
    passes: [
      {
        count,
        prepare: true,
        args: [
          size,
          Number(o.sourceInfluence),
          Number(o.textDensity),
          o.classicGreen ? 2 : o.color ? 1 : 0,
        ],
        body: `
  let side=i32(arg(0));
  let columns=(size.x+side-1)/side;
  let start=vec2i(i32(i)%columns,i32(i)/columns)*side;
  let end=min(size,start+side);
  var sum=vec3f(0);
  for(var y=start.y;y<end.y;y++){
    for(var x=start.x;x<end.x;x++){
      sum+=round(sampleAt(vec2i(x,y)).rgb*255.0);
    }
  }
  let mean=sum/f32((end.x-start.x)*(end.y-start.y));
  let lightness=lum(mean);
  let level=lightness/255.0*arg(1)+(1.0-arg(1));
  var ink=vec3f(floor(lightness+0.5));
  if(arg(3)==1.0){ink=floor(mean+0.5);}
  if(arg(3)==2.0){
    let green=floor(level*220.0+0.5);
    let edge=floor(green*0.05+0.5);
    ink=vec3f(edge,green,edge);
  }
  let density=clamp(1.0-pow(max(1.0-level,0.0),arg(2)),0.0,1.0);
  let glyph=u32(floor(density*(arg(4)-1.0)+0.5));
  let shade=u32(floor(lum(ink)+0.5))*${SHADES}u/256u;
  let at=u32(arg(5))+i*2u;
  tmp[at]=pack4x8unorm(vec4f(ink/255.0,1.0));
  tmp[at+1u]=glyph*${SHADES}u+shade;`,
      },
      {
        args: [size],
        native: true,
        body: `
  let side=i32(arg(0));
  let cell=p/side;
  let cells=(size+side-1)/side;
  let before=vec2i(i32(arg(1)),i32(arg(3)));
  let after=vec2i(i32(arg(2)),i32(arg(4)));
  let tileSize=before+side+after;
  let columns=u32(arg(5));
  let first=max(cell-vec2i(after>vec2i(0)),vec2i(0));
  let last=min(cell+vec2i(before>vec2i(0)),cells-1);
  c=triple(7);
  for(var y=first.y;y<=last.y;y++){
    for(var x=first.x;x<=last.x;x++){
      let q=p-vec2i(x,y)*side+before;
      if(any(q<vec2i(0))||any(q>=tileSize)){continue;}
      let at=u32(arg(6))+u32(y*cells.x+x)*2u;
      let tile=tmp[at+1u];
      let place=vec2u(tile%columns,tile/columns)*vec2u(tileSize)+vec2u(q);
      let pixel=place.y*columns*u32(tileSize.x)+place.x;
      let coverage=f32((tmp[pixel/4u]>>((pixel%4u)*8u))&255u)/255.0;
      c=mix(c,unpack4x8unorm(tmp[at]).rgb,coverage);
    }
  }`,
      },
    ],
  };
}

let cache: { key: string; count: number; pixels: ArrayBuffer; layout: number[] } | undefined;
// No text or DOM work during planning. Reuse the same atlas across frames,
// keeping only coverage (one byte per texel) and a single recent size.
export function bindAscii(stage: Stage, options: FilterOptionValues) {
  const [cell, paint] = stage.passes;
  const size = cell.args[0];
  const charset = String(options.charset ?? defaults.charset);
  const key = size + " " + charset;
  const color = paintOf(String(options.background ?? defaults.background));
  if (color[3] !== 1) return false;
  if (cache?.key !== key) {
    const glyphs = glyphsOf(charset);
    const atlas = drawTextAtlas(glyphs, size, 8192, 4 * 1024 * 1024);
    if (!atlas) return false;
    const { reach, data, columns } = atlas;
    const coverage = new Uint8Array(Math.ceil(data.length / 16) * 4);
    for (let i = 0; i < data.length / 4; i++) coverage[i] = data[i * 4 + 3];
    releasePooledCanvas(atlas.context.canvas);
    cache = {
      key,
      count: glyphs.length,
      pixels: coverage.buffer,
      layout: [reach.left, reach.right, reach.up, reach.down, columns],
    };
  }
  const offset = cache.pixels.byteLength / 4;
  cell.args.push(cache.count, offset);
  paint.args.push(...cache.layout, offset, color[0], color[1], color[2]);
  stage.uploads = [cache.pixels];
  return true;
}
