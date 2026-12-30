import { vhs } from "./tape";
import { einkSettings } from "../filters/eink";
import { staticSettings } from "../filters/analogStatic";
import type { FilterOptionValues } from "../filters/types";
import type { WorkerFilterRequest } from "../workers/types";
import { opaqueRGBA } from "../utils/opaque";
import type { Stage, Pass } from "./device";

function eink(req: WorkerFilterRequest, o: FilterOptionValues, have: boolean): Pass {
  const {
    isColor,
    pixelGrid,
    contrast,
    texture,
    inkBlack,
    paperWhite,
    colorSaturation,
    ghosting,
    phase,
    isFullRefresh,
  } = einkSettings({
    ...o,
    _frameIndex: req.frameIndex,
    _isAnimating: req.isAnimating,
    _hasVideoInput: !!req.hasVideoInput,
  });
  return {
    native: true,
    args: [
      +isColor,
      +pixelGrid,
      contrast,
      texture,
      inkBlack,
      paperWhite,
      colorSaturation,
      !isFullRefresh && have ? ghosting : 0,
      phase,
    ],
    body: `
 if(arg(8)<2.0){c=vec3f(select(arg(4),arg(5),arg(8)==0.0));}
 else{
   let color=arg(0)>0.0;
   let cell=p/3*3+1;
   let sample=select(c,sampleAt(cell).rgb,color);
   var hash=u32(p.x)*374761393u+u32(p.y)*668265263u+2246822519u;
   hash=(hash^(hash>>13u))*1274126177u;
   hash=hash^(hash>>16u);
   let grain=(f32(hash&0xffffffu)/16777215.0-0.5)*arg(3);
   let weights=vec3f(0.2126,0.7152,0.0722);
   let luma=dot(sample,weights);
   let gray=clamp(0.5+(luma-0.5)*arg(2)+grain,0.0,1.0);
   let span=arg(5)-arg(4);
   var optical=vec3f(gray);
   if(color){
     let base=arg(4)+gray*span;
     optical=clamp((base+(sample-luma)*arg(6)*span-arg(4))/span,vec3f(0),vec3f(1));
   }
   c=arg(4)+floor(optical*15.0+0.5)/15.0*span;
   if(color&&arg(1)>0.0&&(p.x%3==0||p.y%3==0)){c*=0.92;}
   if(arg(7)>0.0){
     let old=unpack4x8unorm(tmp[i]).rgb;
     let prev=select(vec3f(dot(old,weights)),old,color);
     let t=clamp((abs(c-prev)-0.01)/0.24,vec3f(0),vec3f(1));
     let direction=select(vec3f(0.85),vec3f(1.15),c>prev);
     c=mix(c,prev,clamp(arg(7)*t*direction,vec3f(0),vec3f(1)));
   }
 }`,
  };
}

function analog(req: WorkerFilterRequest, o: FilterOptionValues, have: boolean): Pass {
  const {
    noiseAmount,
    barHeight,
    barIntensity,
    ghosting,
    ghostDelay,
    colorNoise,
    persistence,
    frameIndex,
    vShift,
    seed,
  } = staticSettings({ ...o, _frameIndex: req.frameIndex });
  return {
    native: true,
    args: [
      noiseAmount,
      barHeight,
      barIntensity,
      ghosting,
      ghostDelay,
      +colorNoise,
      have ? persistence : 0,
      frameIndex,
      vShift,
      seed,
    ],
    extra: `
 fn snow(p:vec2f,s:f32)->f32{
   var q=fract(p.xyx*0.1031+s);
   q+=dot(q,q.yzx+33.33);
   return fract((q.x+q.y)*q.z);
 }`,
    body: `
 let y=((p.y-i32(arg(8)))%size.y+size.y)%size.y;
 let origin=vec2i(p.x,y);
 c=sampleAt(origin).rgb;
 if(arg(3)>0.0){
   let offset=vec2i(i32(arg(4)),0);
   let g=arg(3)*vec3f(0.5,0.25,0.125);
   c=c*(1.0-(g.r+g.g+g.b))+sampleAt(origin-offset).rgb*g.r+
     sampleAt(origin-2*offset).rgb*g.g+sampleAt(origin-3*offset).rgb*g.b;
 }
 let band=floor((f32(p.y)+arg(7)*1.5)/arg(1));
 let amp=arg(0)+arg(2)*clamp((snow(vec2f(band,7.0),1.0)-0.6)/0.4,0.0,1.0);
 if(amp>0.0){
   let point=vec2f(p);
   var n=vec3f(snow(point,arg(9)));
   if(arg(5)>0.0){
     n=vec3f(snow(point,arg(9)+0.17),snow(point,arg(9)+0.43),snow(point,arg(9)+0.71));
   }
   c+=((n-0.5)*amp)*2.0;
 }
 c=clamp(c,vec3f(0),vec3f(1));
 if(arg(6)>0.0){c=c*(1.0-arg(6))+unpack4x8unorm(tmp[i]).rgb*arg(6);}
 c=floor(c*255.0+0.5)/255.0;`,
  };
}

function crc(req: WorkerFilterRequest, o: FilterOptionValues, have: boolean): Pass | null {
  const tile = o.pattern === "TILE";
  const cell = tile ? Math.round(Number(o.tileSize)) : Math.round(Number(o.stripeHeight));
  const jitter = Math.round(Number(o.jitter)),
    chance = Number(o.rejectChance);
  const conceal =
    o.conceal === "HOLD" && have
      ? 1
      : o.conceal === "PREV_ROW"
        ? 2
        : o.conceal === "NEAREST_VALID"
          ? 3
          : 0;
  if (
    cell < (tile ? 4 : 1) ||
    cell > (tile ? 160 : 96) ||
    jitter < 0 ||
    jitter > 32 ||
    chance < 0 ||
    chance > 1
  )
    return null;
  return {
    prepare: true,
    args: [+tile, cell, jitter, chance, conceal, ((req.frameIndex + 1) * 0.618034) % 1],
    extra: `
 fn choose(point:vec2f)->f32{
   return fract(sin(dot(point,vec2f(12.9898,78.233))+arg(5))*43758.5453);
 }
 fn jittered(point:vec2f)->i32{
   return i32(floor((choose(point)*2.0-1.0)*arg(2)+0.5));
 }`,
    body: `
 let tile=arg(0)>0.0;
 let cell=i32(arg(1));
 let reach=(i32(arg(2))+cell-1)/cell;
 let radius=select(0,reach,tile);
 var outPixel=src[i];
 for(var y= -reach;y<=reach;y++){
   for(var x= -radius;x<=radius;x++){
     let base=(p/cell+vec2i(x,y))*cell;
     if(any(base<vec2i(-cell))||any(base>=size)){continue;}
     let seed=select(vec2f(f32(base.y),0.0),vec2f(base),tile);
     if(choose(seed)>=arg(3)){continue;}
     let delta=jittered(seed+vec2f(0.0,1.0));
     let offset=select(vec2i(0,delta),vec2i(delta,jittered(seed+vec2f(0.0,2.0))),tile);
     let start=clamp(base+offset,vec2i(0),size-1);
     let end=min(size,start+cell);
     if(any(p<start)||any(p>=end)){continue;}
     outPixel=0xff000000u;
     if(arg(4)==1.0){outPixel=tmp[i];}
     if(arg(4)==2.0){outPixel=src[indexAt(p-vec2i(0,1))];}
     if(arg(4)==3.0){
       if(tile){
          let left=select(select(p.x,end.x,end.x<size.x),start.x-1,start.x>0);
          let right=select(left,end.x,end.x<size.x);
          let q=select(right,left,abs(p.x-left)<=abs(right-p.x));
          outPixel=src[indexAt(vec2i(q,p.y))];
       }else{
          outPixel=src[indexAt(vec2i(p.x,select(end.y,start.y-1,start.y>0)))];
       }
     }
     dst[i]=outPixel;return;
   }
 }
 dst[i]=outPixel;`,
  };
}

const effects = new Map<
  string,
  (req: WorkerFilterRequest, o: FilterOptionValues, have: boolean) => Pass[] | Pass | null
>([
  ["VHS emulation", vhs],
  ["CRC Stripe Reject", crc],
  ["E-ink", eink],
  ["Analog Static", analog],
]);
export const signalEffects = new Set(effects.keys());

export function signalPass(
  req: WorkerFilterRequest,
  index: number,
  o: FilterOptionValues,
): Stage | null {
  const { id, filterName } = req.chain[index];
  const last = req.prevOutputs[id];
  const output = last?.byteLength === req.width * req.height * 4 ? last : undefined;
  if (output && !opaqueRGBA(output)) return null;
  const pass = effects.get(filterName)?.(req, o, !!output);
  return pass
    ? {
        index,
        history: { id, output, input: undefined, needsInput: false },
        passes: Array.isArray(pass) ? pass : [pass],
      }
    : null;
}
