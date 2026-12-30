import { vhs } from "./tape";
import { filterIndex, getFilterHistory } from "../filters/index";
import { einkSettings } from "../filters/eink";
import { staticSettings } from "../filters/analogStatic";
import type { FilterOptionValues } from "../filters/types";
import type { WorkerFilterRequest } from "../workers/types";
import { opaqueRGBA } from "../utils/opaque";
import type { Stage, Pass } from "./device";

function eink(
  req: WorkerFilterRequest,
  o: FilterOptionValues,
  have: boolean,
  haveInput: boolean,
): Pass {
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
      +haveInput,
    ],
    extra: `
fn pageAt(at:vec2i,old:bool)->vec3f{
  let q=clamp(at,vec2i(0),dims()-1);
  if(old){return unpack4x8unorm(tmp[indexAt(q)]).rgb;}
  return sampleAt(q).rgb;
}
fn inkLevel(color:vec3f,channel:i32)->f32{
  var value=dot(color,vec3f(0.2126,0.7152,0.0722));
  if(channel>=0){value=color[channel];}
  return arg(4)+floor(clamp(0.5+(value-0.5)*arg(2),0.0,1.0)*15.0+0.5)/15.0*(arg(5)-arg(4));
}
fn toLight(v:f32)->f32{if(v<=0.04045){return v/12.92;}return pow((v+0.055)/1.055,2.4);}
fn toByte(v:f32)->f32{if(v<=0.0031308){return v*12.92;}return 1.055*pow(v,1.0/2.4)-0.055;}
fn dotLight(at:vec2i,old:bool)->vec3f{
  let pick=(at.x+at.y+3)%3;
  var tint=vec3f(1.0-arg(6));
  tint[pick]=1.0;
  return toLight(inkLevel(pageAt(at,old),pick))*tint;
}
fn paperColor(at:vec2i,grain:f32,old:bool)->vec3f{
  if(arg(0)==0.0){return vec3f(clamp(inkLevel(pageAt(at,old),-1)+grain,0.0,1.0));}
  var light=dotLight(at,old);
  if(arg(1)==0.0){
    light=light/3.0+(dotLight(at+vec2i(1,0),old)+dotLight(at-vec2i(1,0),old)
      +dotLight(at+vec2i(0,1),old)+dotLight(at-vec2i(0,1),old))/6.0;
  }
  return clamp(vec3f(toByte(light.r),toByte(light.g),toByte(light.b))+grain,vec3f(0),vec3f(1));
}`,
    body: `
 if(arg(8)<2.0){c=vec3f(select(arg(4),arg(5),arg(8)==0.0));}
 else{
   var hash=u32(p.x)*374761393u+u32(p.y)*668265263u+2246822519u;
   hash=(hash^(hash>>13u))*1274126177u;
   hash=hash^(hash>>16u);
   let grain=(f32(hash&0xffffffu)/16777215.0-0.5)*arg(3);
   c=paperColor(p,grain,false);
   if(arg(7)>0.0){
     // The last input comes first in this buffer, then the last output.
     let last=unpack4x8unorm(tmp[u32(size.x*size.y)+i]).rgb;
     let shown=select(vec3f(dot(last,vec3f(0.2126,0.7152,0.0722))),last,arg(0)>0.0);
     var before=shown;
     if(arg(9)>0.0){before=paperColor(p,grain,true);}
     let t=clamp((abs(c-before)-0.01)/0.24,vec3f(0),vec3f(1));
     let direction=select(vec3f(0.85),vec3f(1.15),c>=before+0.00001);
     let keep=clamp(arg(7)*t*direction,vec3f(0),vec3f(1));
     let trace=clamp(shown-before,vec3f(-0.3*arg(7)),vec3f(0.3*arg(7)));
     let kept=sign(trace)*max(vec3f(0),abs(trace)*0.95-1.0/255.0);
     c=clamp(c+(before-c)*keep+kept,vec3f(0),vec3f(1));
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
    roll,
    total,
    grainX,
    grainY,
    seed,
  } = staticSettings({ ...o, _frameIndex: req.frameIndex }, req.width, req.height);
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
      roll,
      seed,
      total,
      grainX,
      grainY,
    ],
    extra: `
 fn snowHash(p:vec2f,s:f32)->f32{
   var q=fract(p.xyx*0.1031+s);
   q+=dot(q,q.yzx+33.33);
   return fract((q.x+q.y)*q.z);
 }
 fn grain(at:f32,line:f32,s:f32)->f32{
   return snowHash(vec2f(at,line),s)+snowHash(vec2f(at+31.0,line+57.0),s)-1.0;
 }
 fn snow(x:f32,y:f32,s:f32)->f32{
   let at=x*arg(11);
   let line=floor(y*arg(12));
   return mix(grain(floor(at),line,s),grain(floor(at)+1.0,line,s),fract(at))*1.73;
 }`,
    body: `
 let y=(p.y-i32(arg(8))+i32(arg(10)))%i32(arg(10));
 let origin=vec2i(p.x,min(y,size.y-1));
 c=sampleAt(origin).rgb;
 if(arg(3)>0.0){
   let offset=vec2i(i32(arg(4)),0);
   let g=arg(3)*vec3f(0.5,0.25,0.125);
   c=c*(1.0-(g.r+g.g+g.b))+sampleAt(origin-offset).rgb*g.r+
     sampleAt(origin-2*offset).rgb*g.g+sampleAt(origin-3*offset).rgb*g.b;
 }
 if(y>=size.y){c=vec3f(0.0);}
 let band=floor((f32(p.y)+arg(7)*1.5)/arg(1));
 let amp=arg(0)+arg(2)*clamp((snowHash(vec2f(band,7.0),1.0)-0.6)/0.4,0.0,1.0);
 if(amp>0.0){
   let point=vec2f(p);
   if(arg(5)>0.0){
     let iq=vec2f(snow(point.x*0.2,point.y,arg(9)+0.43),snow(point.x*0.2,point.y,arg(9)+0.71))*0.6;
     c+=(snow(point.x,point.y,arg(9)+0.17)+vec3f(0.956*iq.x+0.621*iq.y,-0.272*iq.x-0.647*iq.y,-1.106*iq.x+1.703*iq.y))*amp;
   }else{c+=snow(point.x,point.y,arg(9))*amp;}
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
     if(any(base<vec2i(0))||any(base>=size)){continue;}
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
  (
    req: WorkerFilterRequest,
    o: FilterOptionValues,
    have: boolean,
    haveInput: boolean,
  ) => Pass[] | Pass | null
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
  // A page that is always fully refreshed keeps nothing of the last one.
  const reads = getFilterHistory(filterIndex[filterName], o);
  const last = reads.prevOutput ? req.prevOutputs[id] : undefined;
  const output = last?.byteLength === req.width * req.height * 4 ? last : undefined;
  if (output && !opaqueRGBA(output)) return null;
  const needsInput = filterName === "E-ink" && !!reads.prevInput;
  const before = req.prevInputs[id];
  const input =
    needsInput && before?.byteLength === req.width * req.height * 4 ? before : undefined;
  const pass = effects.get(filterName)?.(req, o, !!output, !!input);
  return pass
    ? {
        index,
        ...(reads.prevOutput && { history: { id, output, input, needsInput } }),
        passes: Array.isArray(pass) ? pass : [pass],
      }
    : null;
}
