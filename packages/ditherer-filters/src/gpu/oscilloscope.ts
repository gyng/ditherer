import { optionTypes, phosphorColors } from "../filters/oscilloscope";
import { displayIds } from "../filters/oscilloscopeGL";
import type { FilterOptionValues } from "../filters/types";
import type { WorkerFilterRequest } from "../workers/types";
import type { Pass, Stage } from "./device";
import { hardDecisions, matchesPalette } from "./registry";

// One workgroup per output column. Share the signal samples across
// the full height. Each row evaluates only nearby beams in the waveform
// and parade modes. Trace uses a single column mean.
const beams = `
var<workgroup> levels:array<f32,512>;
var<workgroup> bands:array<atomic<u32>,2048>;
var<workgroup> traceCenter:f32;
fn beam(dist:f32)->f32{
  let normal=dist/arg(1);
  return exp(-0.5*normal*normal);
}
fn noise(q:vec2f)->f32{
  return fract(sin(dot(q,vec2f(12.9898,78.233))+arg(4))*43758.5453);
}
`;
const exposure = `
 let x=i/256u;
 let lane=i%256u;
 let h=u32(size.y);
 let count=min(h,512u);
 let trace=arg(0)==1.0;
 let parade=arg(0)==2.0;
 let w=u32(size.x);
 let column=select(x,(x*3u)%w,parade);
 let channel=(x*3u)/w;
 // Each of 128 bands has one bit per sample. A Gaussian tail
 // beyond eight sigma contributes less than 2e-12 to density.
 let span=(h+127u)/128u;
 for(var k=lane;k<count;k+=256u){
   // Texture uploads flip Y. A source pixel tie takes the row above.
   let cy=(f32(k)+0.5)*res.y/f32(count)-0.5;
   let y=size.y-1-i32((1.0-(cy+0.5)/res.y)*res.y);
   let color=sampleAt(vec2i(i32(column),y)).rgb;
   let value=select(lum(color),color[channel],parade);
   if(trace){ levels[k]=value; }
   else{
     let center=(1.0-value)*(res.y-1.0);
     // Defer the final scale until the subtraction, as in the GL
     // beam. Rounding to pixels here can brighten the halo twice.
     levels[k]=1.0-value;
     let lo=u32(max(0.0,center-8.0*arg(1)))/span;
     let hi=u32(min(res.y-1.0,center+8.0*arg(1)))/span;
     for(var band=lo;band<=hi;band++){
       atomicOr(&bands[band*16u+k/32u],1u<<(k%32u));
     }
   }
 }
 workgroupBarrier();
 if(lane==0u && trace){
   var sum=0.0;
   for(var k=0u;k<count;k++){sum+=levels[k];}
   traceCenter=1.0-sum/f32(count);
 }
 workgroupBarrier();
 for(var row=lane;row<h;row+=256u){
   var density=0.0;
   if(trace){density=4.0*beam(f32(row)-traceCenter*(res.y-1.0));}
   else{
     let band=(row/span)*16u;
     let weight=96.0/f32(count);
     for(var base=0u;base<count;base+=32u){
       var mask=atomicLoad(&bands[band+base/32u]);
       // Summing in source order preserves ties at half a byte.
       while(mask!=0u){
         let k=base+firstTrailingBit(mask);
         density+=beam(f32(row)-levels[k]*(res.y-1.0))*weight;
         mask &= mask-1u;
       }
     }
   }
   let value=1.0-exp(-density*arg(2))+noise(vec2f(f32(x),f32(row)))*arg(3);
   dst[row*w+x]=pack4x8unorm(vec4f(value,0,0,1));
 }
 `;

// Preserve the two RGBA8 rounding boundaries of the instrument. The
// exposure lives in dst until the last pass reads its own pixel. Keep
// the horizontal halo separate from the previous display in tmp.
const horizontal = `
 let r=i32(arg(0));
 var sum=0.0;
 for(var dx=-r;dx<=r;dx++){
   sum+=unpack4x8unorm(dst[indexAt(p+vec2i(dx,0))]).r;
 }
 tmp[i+u32(size.x*size.y)]=pack4x8unorm(vec4f(sum/f32(2*r+1),0,0,1));`;
const paint = `
 let r=i32(arg(0));
 var exposure=unpack4x8unorm(dst[i]).r;
 if(r>0){
   var sum=0.0;
   for(var dy=-r;dy<=r;dy++){
     let k=u32(size.x*size.y)+indexAt(p+vec2i(0,dy));
     sum+=unpack4x8unorm(tmp[k]).r;
   }
   let halo=sum/f32(2*r+1);
   exposure=min(1.0,exposure+halo*arg(1));
 }
 let color=triple(2)/255.0;
 c=mix(vec3f(2,3,2)/255.0,color,exposure);
 if(arg(5)>0.0){
   let point=vec2f(p);
   let cell=res/arg(6);
   let major=any(point-cell*floor(point/cell)<vec2f(1))||any(p==size-1);
   let center=any(abs(point-res*0.5)<vec2f(1));
   if(major||center){c+=color*select(0.065,0.10,center);}
 }
 if(arg(7)>0.0){
   let last=unpack4x8unorm(tmp[i]).rgb;
   // Fade by at least one byte, or a faint trace can stick forever.
   let after=select(last,min(last*arg(7),last-1.0/255.0),arg(7)<1.0);
   c=max(c,after);
 }`;

export function scopeStage(
  req: WorkerFilterRequest,
  index: number,
  o: FilterOptionValues,
): Stage | null {
  const { width, height, frameIndex } = req;
  if (
    req.inputBitmap ||
    width > 65535 ||
    height > 8192 ||
    width * height > 8388608 ||
    !Number.isFinite(frameIndex)
  )
    return null;
  // One byte of rounding can move a beam several rows at video sizes.
  // Feed it only byte-exact transforms and keep its halo out of later
  // thresholds. Calibration alone could miss this on a dim opening frame.
  if (
    req.chain
      .slice(0, index)
      .some((e) => (e.filterName !== "Invert" && e.filterName !== "Flip") || matchesPalette(e)) ||
    req.chain.slice(index + 1).some((e) => hardDecisions.has(e.filterName) || matchesPalette(e))
  )
    return null;
  const mode = displayIds[String(o.display)];
  const phosphor = phosphorColors[String(o.phosphor) as keyof typeof phosphorColors];
  if (!Number.isInteger(mode) || !Array.isArray(phosphor) || typeof o.graticule !== "boolean")
    return null;
  for (const key of [
    "beamWidth",
    "intensity",
    "bloom",
    "bloomStrength",
    "persistence",
    "graticuleDivs",
    "noiseFloor",
  ] as const) {
    const value = o[key];
    const [min, max] = optionTypes[key].range;
    if (typeof value !== "number" || !(value >= min && value <= max)) return null;
  }
  const id = req.chain[index].id;
  const prev = req.prevOutputs[id];
  const bytes = width * height * 4;
  const output = prev?.byteLength === bytes && Number(o.persistence) > 0 ? prev : undefined;
  const radius = Number(o.bloomStrength) > 0 ? Math.round(Number(o.bloom)) : 0;
  const seed = (Math.min(Number.MAX_SAFE_INTEGER, Math.max(0, frameIndex)) % 256) * 3571 + 41;
  const passes: Pass[] = [
    {
      count: width * 256,
      group: true,
      args: [mode, Number(o.beamWidth) * 0.5, Number(o.intensity), Number(o.noiseFloor), seed],
      extra: beams,
      body: exposure,
    },
  ];
  if (radius) passes.push({ args: [radius], prepare: true, body: horizontal });
  passes.push({
    args: [
      radius,
      Number(o.bloomStrength),
      ...phosphor,
      +o.graticule,
      Math.round(Number(o.graticuleDivs)),
      output ? Number(o.persistence) : 0,
    ],
    native: true,
    body: paint,
  });
  return {
    index,
    history: { id, input: undefined, needsInput: false, output },
    feedbackScratch: radius ? bytes : 0,
    passes,
  };
}
