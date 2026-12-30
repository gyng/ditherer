import { RGB_APPROX, RGB_NEAREST } from "../constants/color";
import { LEVEL_BYTE_WGSL } from "../palettes/nearest";
import { resolvePaletteColorAlgorithm } from "../utils/index";
import type { FilterOptionValues } from "../filters/types";
import { ROW_ALT, rowBits } from "../utils/diffusionRows";
import type { WorkerChainEntry } from "../workers/types";
import { diffusionKernels } from "./diffusion";
import { matchColors } from "./palette";
import type { Pass } from "./device";

// Only moving video uses independent sections of a sequential scan. Stills,
// offline exports and the existing fixed scan keep their original dot placement.
export const parallelFeedback = (e: WorkerChainEntry) =>
  e.filterName === "Riemersma"
    ? e.options?.errorStrength !== 0
    : diffusionKernels.has(e.filterName) && e.options?.serpentine !== false;

// Each Floyd pixel waits for the previous winner. Compare eight inks at
// once inside that dependency. Overlap the last block for odd palette
// sizes. Strict comparison keeps the first ink when distances tie.
function rgbPicker(count: number, approximate: boolean) {
  const stride = Math.min(8, count);
  const compare = Array.from(
    { length: stride },
    (_, i) => `
        {
          let k=block+${i}u;
          let v=triple(6u+6u*k);
          ${approximate ? "let score=paletteApprox(query,v);" : "let d=query-v;let score=dot(d,d);"}
          if(score<least){least=score;best=k;}
        }`,
  ).join("");
  // In linear mode round to a byte only once. A divide/multiply by 255
  // here can fuse into the distance expression, breaking exact ties.
  return `
    fn snap(want:vec3f)->vec3f {
      var query=want*255.0;
      if(params[2]>0.0){query=floor(shown(clamp(want,vec3f(0),vec3f(1)))*255.0+0.5);}
      var best=0u;var least=1e20;
      let n=u32(arg(0));
      for(var j=0u;j<n;j+=${stride}u){
        let block=min(j,n-${stride}u);
        ${compare}
      }
      return triple(3u+6u*best);
    }`;
}

function quantizer(name: string, o: FilterOptionValues, pixels: number) {
  const palette = o.palette as {
    name?: string;
    options?: { levels?: number; colors?: number[][] };
  };
  if (palette?.name === "nearest" && !palette.options?.colors) {
    const levels = palette.options?.levels ?? 2;
    if (!Number.isInteger(levels) || levels < 2 || levels > 256) return null;
    // In linear mode the palette is still specified in sRGB bytes.
    return {
      args: [levels - 1],
      extra:
        LEVEL_BYTE_WGSL +
        (levels === 2
          ? `
    fn snap(want:vec3f)->vec3f {
      let threshold=select(0.5,0.21404114,params[2]>0.0);
      return select(vec3f(0),vec3f(1),want>=vec3f(threshold));
    }`
          : `
    fn snap(want:vec3f)->vec3f {
      let v=shown(clamp(want,vec3f(0),vec3f(1)));
      return levelByte(floor(v*arg(0)+0.5),arg(0));
    }`),
    };
  }
  const match = matchColors(palette);
  const colors = palette?.options?.colors;
  if (
    !match ||
    !colors ||
    colors.some((c) => c.length === 4 && c[3] !== 255) ||
    colors.length > 64 ||
    colors.length * pixels > 64 * 1024 * 1024
  )
    return null;
  const guarded = name !== "Atkinson" && name !== "Riemersma";
  if (guarded) {
    const metric = resolvePaletteColorAlgorithm(palette);
    const neutral = (v: number) => colors.some((c) => c[0] === v && c[1] === v && c[2] === v);
    if (
      name !== "Floyd-Steinberg" ||
      (metric !== RGB_APPROX && metric !== RGB_NEAREST) ||
      !neutral(0) ||
      !neutral(255)
    )
      return null;
    return {
      guarded,
      args: match.args,
      extra: match.extra + rgbPicker(colors.length, metric === RGB_APPROX),
    };
  }
  return {
    guarded,
    args: match.args,
    extra:
      match.extra +
      `
    fn snap(want:vec3f)->vec3f {
      if(params[2]==0.0){return nearestColor(want,0u);}
      return nearestColor(rounded(shown(clamp(want,vec3f(0),vec3f(1)))),0u);
    }`,
  };
}

// Read the same taps as the forward scatter. Each contributing row
// mirrored its own kernel, so it also determines the sign of each offset.
function gather(name: string) {
  const { kernel, offset } = diffusionKernels.get(name)!;
  const terms: string[] = [];
  kernel.forEach((row, y) =>
    row.forEach((weight, x) => {
      if (!weight) return;
      const dx = x + offset[0];
      const at =
        y === 0 ? (dx === 1 ? "carry" : "second") : `errors[lag${y} + j - (${dx}) * dir${y}]`;
      terms.push(`v+=${at}*${Math.fround(weight)};`);
    }),
  );
  return { terms: terms.join("\n"), rows: kernel.length };
}

// A thread walks a tile in scan order and only writes its central core.
// Stagger the joins by position, never by frame. Custom full-strength
// scans need aligned columns to check drift.
function rows(
  name: string,
  o: FilterOptionValues,
  w: number,
  h: number,
  picker: Picker,
): Pass[] | null {
  const vertical = o.scanOrder === "VERTICAL";
  const pattern = String(o.rowAlternation);
  if (
    !Object.prototype.hasOwnProperty.call(ROW_ALT, pattern) ||
    (!vertical && o.scanOrder !== "HORIZONTAL") ||
    o.serpentine !== true ||
    o.perceptual ||
    !(o.temporalMode === "OFF" || (o.temporalMode === "BLEED" && o.temporalBleed === 0))
  )
    return null;
  const guarded = !!picker.guarded;
  const core = guarded ? 16 : 32;
  const pad = guarded ? 2 : 4;
  const pitch = core + 2 * pad + 4;
  const cols = Math.ceil(((vertical ? h : w) + (guarded ? 0 : core - 1)) / core);
  const bands = Math.ceil((vertical ? w : h) / core);
  const { terms, rows } = gather(name);
  const base = picker.args.length;
  const levels = base === 1;
  // A fixed palette need not span the input gamut. Preserve the signed
  // difference, but do not forward more than one channel's range from
  // one pixel. Clipping v before subtraction would discard valid error.
  const residual = levels ? "delta" : "clamp(delta,vec3f(-1),vec3f(1))";
  const binary = levels && picker.args[0] === 1 && pattern === ROW_ALT.BOUSTROPHEDON;
  const lite = binary && name === "Sierra lite";
  const jarvis = binary && name === "Jarvis";
  // Half tones in Sierra lite depend on the odd/even phase of the scan.
  // Jarvis can settle into repeating thirds, especially in linear light.
  // Only vary the halo. Each core keeps two or more neighbours per side.
  const trim = lite ? "dimsXY.x&1" : jarvis ? "select(0,i32((phase>>15u)&2u),params[2]>0.0)" : "0";
  // Vary only the overlap, not the core. Otherwise a flat tint starts
  // with the same quantization decisions in every tile. Keep at least
  // one extra column on each side of Floyd and two on wider kernels.
  const lead = guarded
    ? "1+i32((phase>>12u)%3u)"
    : lite || jarvis || !levels
      ? "2+i32((phase>>12u)%u32(5-trim))"
      : pad;
  // Reuse a little of the last same-direction error at internal joins.
  // Without this carry, Sierra lite restarts its checkerboard on every
  // row. Longer scans need more carry, odd linear scans almost none.
  const carry = lite
    ? `hash=hash*1664525u+1013904223u;
     let span=select(448.0,select(192.0,8192.0,trim==1),params[2]>0.0);
     let chance=f32(dimsXY.y)/(f32(dimsXY.y)+span);
     let outside=select(x0<=lead,x0+${pitch - 4}-trim-lead>=dimsXY.x,dir<0);
     let reuse=f32(hash>>8u)*0.000000059604645<chance && !outside && r>=2;
     var carry=select(vec3f(0),errors[here+select(2,${pitch - 3}-trim,dir<0)],reuse);`
    : "var carry=vec3f(0);";
  // Around one-third coverage, the Jarvis kernel can lock a solid
  // field into a different pattern on a cut. The first invocation
  // samples the stage input, including on the bitmap path. A normal
  // picture exits on its first differing sample.
  const checkSolid = jarvis
    ? `
   if(i==0u && any(abs(working(unpack4x8unorm(src[0]).rgb)-1.0/3.0)<vec3f(2.0/255.0))){
     let n=u32(size.x*size.y);
     let stride=((n+255u)/256u)|1u;
     var flatColor=true;
     for(var j=stride;j<n;j+=stride){
       if(src[j]!=src[0]){flatColor=false;break;}
     }
     if(flatColor){uncertain();return;}
   }`
    : "";
  // The long Jarvis kernel can restart a repeated pattern on each band
  // of a flat fill. Estimate its missing error from the real preceding
  // row, half weighted since this row has no incoming error of its own.
  const priorRow = jarvis
    ? `
   if(y0>warmup){
     let y=y0-warmup-1;
     for(var j=2;j<${pitch - 2}-trim;j++){
       let x=x0+j-2-lead;
       if(x<0||x>=dimsXY.x){continue;}
       let at=${vertical ? "x*size.x+y" : "y*size.x+x"};
       let value=working(unpack4x8unorm(src[at]).rgb);
       errors[j+${pitch * (rows - 1)}]=(value-working(snap(value)))*0.5;
     }
   }`
    : "";
  const pass: Pass = {
    count: cols * bands,
    guard: jarvis,
    prepare: true,
    ...(guarded ? { scratch: cols * bands * 8 } : {}),
    args: [...picker.args, cols, ...rowBits(vertical ? w : h, pattern)],
    extra:
      picker.extra +
      `
   fn direction(row:i32)->i32{
     let y=u32(max(row,0));
     let bits=u32(arg(${base + 1}u+(y>>4u)));
     return select(1,-1,((bits>>(y&15u))&1u)==1u);
   }`,
    body: `
   ${checkSolid}
   let cols=i32(arg(${base}));
   let band=i32(i)/cols;
   let x0=(i32(i)%cols)*${core}${guarded ? "" : "-((band*19)&31)"};
   let y0=band*${core};
   let dimsXY=${vertical ? "size.yx" : "size"};
   if(x0>=dimsXY.x){return;}
   // Missing neighbours contribute zero. Even a small artificial seed
   // here would put stray ink onto an already quantized picture.
   var errors:array<vec3f,${pitch * rows}>;
   ${guarded ? "var drift=vec3f(0);var neutral=true;" : ""}
   let phase=i*2654435761u;
   let warmup=3+i32(phase>>29u);
   let trim=${trim};
   let lead=${lead};
   ${lite ? "var hash=i*971173u+44287u;" : ""}
   ${priorRow}
   for(var r=0;r<${core}+warmup;r++){
     let y=y0+r-warmup;
     if(y<0 || y>=dimsXY.y){continue;}
     let dir=direction(y);
     let dir1=direction(y-1);
     let here=(r % ${rows})*${pitch};
     let lag1=((r+${rows - 1}) % ${rows})*${pitch};
     ${rows > 2 ? `let dir2=direction(y-2);let lag2=((r+1) % 3)*${pitch};` : ""}
     ${carry}
     var second=vec3f(0);
     for(var k=0;k<${pitch - 4}-trim;k++){
       let j=select(k+2,${pitch - 3}-trim-k,dir<0);
       let x=x0+j-2-lead;
       if(x<0 || x>=dimsXY.x){continue;}
       let at=${vertical ? "x*size.x+y" : "y*size.x+x"};
       let pixel=unpack4x8unorm(src[at]);
       let value=working(pixel.rgb);
       var v=value;
       ${terms}
       let ink=snap(v);
       second=carry;
       let delta=v-working(ink);
       carry=${residual};
       errors[here+j]=carry;
       if(r>=warmup && x>=x0 && x<x0+${core}){
         dst[at]=pack4x8unorm(vec4f(ink,pixel.a));
         ${
           guarded
             ? `neutral=neutral&&all(pixel.rgb==pixel.rrr)&&all(ink==ink.rrr);
         drift+=carry-(v-value);`
             : ""
         }
       }
     }
   }
   ${guarded ? "storeFloat(i,vec4f(select(drift/16.0,vec3f(0),neutral),0.0));" : ""}`,
  };
  if (!guarded) return [pass];
  // Compare outgoing and incoming error. Their difference is the original
  // color minus the ink, less only the excess the bounded scan cannot
  // carry. Count it along each strip to detect a bias at repeated joins.
  // For a 16x16 tile divided by 16, 3/16 permits three levels of rounding
  // noise per sample. Keep the strict limit for nonlinear RGB_APPROX,
  // where a small red shift changes the distance weights themselves.
  return [
    pass,
    {
      count: cols,
      guard: "drift",
      prepare: true,
      args: [bands, Number(resolvePaletteColorAlgorithm(o.palette) === RGB_APPROX)],
      body: `
    let allowance=select(3.0/16.0,0.0,arg(1)>0.0 && params[2]==0.0);
    var total=vec3f(0);
    var low=total;var high=total;
    var rawLow=total;var rawHigh=total;
    for(var row=0u;row<u32(arg(0));row++){
      let residual=getFloat(row*u32(params[3])+i);
      total+=residual.rgb;
      low=min(low+allowance,total);high=max(high-allowance,total);
      rawLow=min(rawLow,total);rawHigh=max(rawHigh,total);
      if(any(high-low>vec3f(3.0))||any(rawHigh-rawLow>vec3f(8.0))){
        uncertain();return;
      }
    }`,
    },
  ];
}

type Picker = NonNullable<ReturnType<typeof quantizer>>;

// Consecutive blocks of 256 visits are aligned Hilbert squares. Launch
// only squares intersecting the image, even on very wide or tall frames.
const hilbert = `
fn turnSquare(p:vec2i,s:i32,rx:i32,ry:i32)->vec2i {
  if(ry!=0){return p;}
  return select(p.yx,vec2i(s-1)-p.yx,rx==1);
}
fn distanceAt(pos:vec2i,side:i32)->i32 {
  var q=pos;
  var t=0;
  for(var s=side/2;s>0;s/=2){
    let rx=select(0,1,(q.x&s)!=0);
    let ry=select(0,1,(q.y&s)!=0);
    t+=s*s*((3*rx)^ry);
    q=turnSquare(q,s,rx,ry);
  }
  return t;
}
fn pointAt(distance:i32,side:i32)->vec2i{
  var q=vec2i(0);
  var d=distance;
  for(var s=1;s<side;s*=2){
    let rx=(d/2)&1;
    let ry=(d^rx)&1;
    q=turnSquare(q,s,rx,ry)+s*vec2i(rx,ry);
    d/=4;
  }
  return q;
}`;

// A zero error at each new square takes hundreds of visits to build up
// the first dot on a near-black fill. Prime the missing history toward
// the local quantization threshold. Offset the phase by position, never
// by frame or channel, so flat grays do not repeat a 16-pixel pattern.
const primeLevels = `
    if(pending){
      let steps=arg(0);
      let position=pixel.rgb*steps;
      let lower=min(floor(position),vec3f(steps-1.0));
      let threshold=working((lower+0.5)/steps);
      let gap=working(levelByte(lower+1.0,steps))-working(levelByte(lower,steps));
      let phase=f32(hash>>8u)/16777216.0-0.5;
      let weight=(1.0-decay)/(1.0-expired);
      let initial=threshold-value+phase*3.0*weight*gap;
      // An exact level should have no error, including pure black and white.
      let exact=abs(position-round(position))<=vec3f(steps*(0.5/255.0));
      let seeded=select(initial,vec3f(0),exact);
      carry=seeded/weight;
      for(var j=0;j<memory;j++){prior[j]=seeded;}
      pending=false;
    }`;

function curve(o: FilterOptionValues, w: number, h: number, picker: Picker): Pass | null {
  const memory = Number(o.memoryLength),
    ratio = Number(o.falloffRatio),
    strength = Number(o.errorStrength);
  const levels = !(o.palette as { options?: { colors?: unknown } })?.options?.colors;
  // Nonuniform inks have no per-channel threshold to prime a long
  // memory. Feedback above unity can amplify even a tiny initial error.
  if (
    !Number.isInteger(memory) ||
    memory < 4 ||
    memory > 96 ||
    !(ratio >= 0.01 && ratio <= 0.5) ||
    !(strength > 0 && strength <= 1) ||
    (!levels && (memory > 32 || (memory > 16 && ratio > 0.125)))
  )
    return null;
  const side = 2 ** Math.ceil(Math.log2(Math.max(16, w, h)));
  const decay = ratio ** (1 / (memory - 1)),
    expired = decay ** memory;
  const start = picker.args.length;
  // The geometric weights allow an exact rolling recurrence within a
  // segment. For arbitrary inks, warm up on more real samples and vary
  // the starting point so flat fills do not repeat the same pattern.
  return {
    count: Math.ceil(w / 16) * Math.ceil(h / 16),
    prepare: true,
    args: [...picker.args, side, decay, expired, (strength * (1 - decay)) / (1 - expired), memory],
    extra: picker.extra + hilbert,
    body: `
  let side=i32(arg(${start}));
  let decay=arg(${start + 1});
  let expired=arg(${start + 2});
  let gain=arg(${start + 3});
  let memory=i32(arg(${start + 4}));
  let cols=(size.x+15)/16;
  let origin=vec2i(i32(i)%cols,i32(i)/cols)*16;
  let first=distanceAt(origin,side)&(-256);
  var prior:array<vec3f,96>;
  var carry=vec3f(0);
  var slot=0;
  var hash=u32(first)>>8u;
  hash=(hash^(hash>>15u))*2246822519u;
  hash=(hash^(hash>>13u))*3266489917u;
  hash^=hash>>16u;
  ${levels ? "var pending=first>0;let warm=2*memory;" : "let warm=4*memory+i32(hash%u32(6*memory));"}
  for(var t=max(0,first-warm);t<first+256;t++){
    let q=pointAt(t,side);
    if(any(q>=size)){continue;}
    let at=q.x+size.x*q.y;
    let pixel=unpack4x8unorm(src[at]);
    let value=working(pixel.rgb);${levels ? primeLevels : ""}
    let want=clamp(value+gain*carry,vec3f(0),vec3f(1));
    let ink=snap(want);
    let residual=want-working(ink);
    carry=decay*carry+residual-expired*prior[slot];
    prior[slot]=residual;
    slot=(slot+1)%memory;
    if(t>=first){dst[at]=pack4x8unorm(vec4f(ink,pixel.a));}
  }`,
  };
}

export function parallelDiffusion(
  name: string,
  o: FilterOptionValues,
  w: number,
  h: number,
): Pass[] | null {
  if (w < 16 || h < 16 || Math.max(w, h) > 8192 || w * h > 4096 * 2160) return null;
  const picker = quantizer(name, o, w * h);
  if (!picker) return null;
  if (name !== "Riemersma") return rows(name, o, w, h, picker);
  const pass = curve(o, w, h, picker);
  return pass ? [pass] : null;
}
