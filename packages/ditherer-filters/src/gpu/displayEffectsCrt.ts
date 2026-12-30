import { crtMask, crtUsesHistory, defaults, masks } from "../filters/rgbstripe";
import {
  CRT_PROFILE,
  crtProfileDefaults,
  resolveCrtProfileSetting,
  resolveVisibleScanlines,
} from "../filters/crtSimulationContracts";
import type { DisplayEffect } from "./displayEffectsPrint";
import type { Pass, Stage } from "./device";
import type { FilterOptionValues } from "../filters/types";
import type { WorkerFilterRequest } from "../workers/types";
import { opaqueRGBA } from "../utils/opaque";

// The GL driver unrolls the fixed Newton iterations. Keep the same multiply
// order, since an ulp at a pixel boundary can select another source texel.
const refine = `
    {
      let rr=r*r;
      let f=r*(1.0+k*rr)-targetRadius;
      let slope=1.0+3.0*k*rr;
      r-=f/slope;
    }`;

const raster = `
fn sampleTube(source:vec2f)->vec3f{
  let extent=vec2f(dims());
  let q=clamp(source,vec2f(0),extent-1.0);
  let uv=vec2f(q.x+0.5,extent.y-0.5-q.y)/extent;
  let t=nearestTexel(uv,dims());
  return sampleAt(vec2i(t.x,dims().y-1-t.y)).rgb;
}
fn normalArea(z:f32)->f32{
  return 1.0/(1.0+exp(-1.5976*z-0.070565992*z*z*z));
}
fn beamShare(away:f32,height:f32,sigma:f32)->f32{
  let width=max(0.01,sigma);
  return (normalArea((away+0.5*height)/width)-normalArea((away-0.5*height)/width))/height;
}
fn toLight(signal:vec3f)->vec3f{
  let voltage=clamp((signal-0.5)*exp2(arg(3)/20.0)+(0.5+arg(4)/255.0),vec3f(0),vec3f(1));
  return pow(voltage,vec3f(max(0.01,arg(5))))*max(0.0,arg(6));
}
fn emit(pixel:vec2i)->vec3f{
  let extent=vec2f(dims());
  let point=vec2f(pixel);
  let mid=extent*0.5;
  let delta=point-mid;
  let norm=sqrt(mid.x*mid.x+mid.y*mid.y);
  var source=point;
  var rasterY=point.y;
  if(arg(0)>0.0){
    let xy=delta/norm;
    let targetRadius=sqrt(xy.y*xy.y+xy.x*xy.x);
    let k=arg(0)*2.0;
    var r=targetRadius;
    ${refine.repeat(8)}
    var scale=1.0;
    if(targetRadius>0.0){scale=r/targetRadius;}
    let bent=mid+xy*scale*norm;
    rasterY=bent.y;
    source=floor(bent+0.5);
  }
  if(arg(1)>0.0){
    let zoom=1.0/max(0.5,1.0-arg(1));
    source=mid+(source-mid)*zoom;
  }
  if(any(source<vec2f(0))||any(source>=extent)){return vec3f(0);}
  var redAt=vec2f(0);
  var blueAt=vec2f(0);
  if(arg(2)>0.0){
    let d=delta/mid;
    let offset=floor(arg(2)*sqrt(d.y*d.y+d.x*d.x)+0.5);
    // Preserve the intermediate rounding before the vertical 30% scale.
    let shift=vec2f(d.x*offset,clamp(d.y*offset,-offset,offset)*0.3);
    redAt=floor(shift+0.5);
    blueAt=floor(-shift+0.5);
  }
  var lightOut=vec3f(0);
  if(arg(23)>0.0){
    let radial=clamp(length(delta/max(mid,vec2f(1))),0.0,1.5);
    let lines=arg(17);
    let pitch=lines/extent.y;
    let position=(rasterY+0.5)*pitch;
    let zoom=1.0/max(0.5,1.0-arg(1));
    for(var k=-2;k<=2;k++){
      let line=floor(position)+f32(k);
      if(line<0.0||line>=lines){continue;}
      var signal=vec3f(0);
      for(var j=-1;j<=1;j++){
        let at=(line+0.5+f32(j)/3.0)/pitch-0.5;
        let row=vec2f(source.x,floor(mid.y+(at-mid.y)*zoom+0.4983));
        signal+=vec3f(sampleTube(row+redAt).r,sampleTube(row).g,sampleTube(row+blueAt).b);
      }
      let emitted=toLight(signal/3.0);
      let current=sqrt(clamp(lum(emitted),0.0,1.0));
      let sigma=mix(arg(14),max(arg(14),arg(15)),current)+arg(16)*radial*radial;
      let away=position-line-0.5;
      lightOut+=emitted*mix(max(0.0,1.0-abs(away)),beamShare(away,pitch,sigma),clamp(arg(13),0.0,1.0));
    }
  }else{
    lightOut=toLight(vec3f(sampleTube(source+redAt).r,sampleTube(source).g,sampleTube(source+blueAt).b));
  }
  let maskSize=vec2i(i32(arg(8)),i32(arg(9)));
  let cell=(pixel/i32(arg(7)))%maskSize;
  let index=u32(cell.y*maskSize.x+cell.x);
  lightOut*=triple(24u+3u*index)*triple(10);
  if(arg(18)>0.0&&arg(19)>0.0){
    let y=(point.y+0.5)/extent.y;
    var distance=abs(y-0.5);
    if(arg(18)>=2.0){distance=min(abs(y-1.0/3.0),abs(y-2.0/3.0));}
    let wire=1.0-smoothstep(0.35/extent.y,1.35/extent.y,distance);
    lightOut*=1.0-wire*arg(19);
  }
  lightOut*=arg(20);
  if(arg(21)>0.0){
    let dist=length(delta)/norm;
    lightOut*=max(0.0,1.0-arg(21)*dist*dist);
  }
  return max(lightOut,vec3f(0));
}`;

function tube(
  o: FilterOptionValues,
  w: number,
  h: number,
  frame: number,
  feedback: boolean,
): Pass[] | null {
  if (o.blur) return null;
  const profile = crtProfileDefaults(o.tubeProfile);
  const name = o.tubeProfile === CRT_PROFILE.CUSTOM ? String(o.shadowMask) : profile.mask;
  if (!Object.prototype.hasOwnProperty.call(masks, name)) return null;
  const { flat, mW, mH, maskCompensation } = crtMask(name, Number(o.strength));
  const setting = (
    key: "curvature" | "overscan" | "beamMinWidth" | "beamMaxWidth" | "cornerFocus",
    value: number,
  ) => resolveCrtProfileSetting(Number(o[key]), defaults[key], value);
  const curvature = setting("curvature", profile.curvature);
  // At larger sizes the rounded inverse radius for custom curvature can
  // move a source sample across a texel boundary on high-contrast edges.
  if (curvature > 0 && curvature !== profile.curvature && Math.max(w, h) > 1280) return null;
  const flicker = Number(o.flicker);
  const args = [
    curvature,
    setting("overscan", profile.overscan),
    Number(o.misconvergence),
    Number(o.contrast),
    Number(o.brightness),
    Number(o.gamma),
    Number(o.exposure),
    Math.max(1, Math.round(Number(o.phosphorScale))),
    mW,
    mH,
    ...maskCompensation,
    Number(o.scanlineStrength),
    setting("beamMinWidth", profile.beamMinSigma),
    setting("beamMaxWidth", profile.beamMaxSigma),
    setting("cornerFocus", profile.cornerFocus),
    resolveVisibleScanlines(o.tubeProfile, Number(o.visibleScanlines), h),
    profile.damperWires,
    Number(o.damperWireStrength),
    flicker > 0
      ? 1 - flicker + flicker * (Math.sin(frame * 7.3 + Math.cos(frame * 3.1)) * 0.5 + 0.5)
      : 1,
    Number(o.vignette),
    0,
    +!!o.includeScanline,
    ...Array.from(flat, (v) => Math.round(v * 255) / 255),
  ];
  // Reuse two RGBA16F planes. After beam spread, the first bloom pass
  // writes over the original raster. Encode only once.
  const spread = Math.min(16, Math.round(Number(o.beamSpread)));
  const scratch = feedback ? 0 : w * h * 16;
  const passes: Pass[] = [];
  const finish = o.bloom || feedback ? "writeLight(i,emitted);" : "c=screen(emitted.rgb);";
  // A previous RGBA8 frame occupies the beginning of the feedback buffer.
  // Start the 16-bit planes on a whole vec4 boundary even for odd sizes.
  const offset = feedback ? "(u32(dims().x*dims().y)+1u)/2u" : "0u";
  const planes = `
    fn readLight(i:u32)->vec4f{return getFloat(${offset}+i);}
    fn writeLight(i:u32,v:vec4f){storeFloat(${offset}+i,v);}
  `;
  passes.push({
    extra: planes + raster,
    args,
    half: true,
    native: true,
    prepare: spread > 0 || !!o.bloom || feedback,
    scratch: spread > 0 || o.bloom ? scratch : 0,
    body:
      "let emitted=asHalf(vec4f(emit(p),1));" +
      (spread > 0 ? "writeLight(u32(size.x*size.y)+i,emitted);" : finish),
  });
  if (spread > 0) {
    passes.push({
      extra: planes,
      args: [spread],
      scratch,
      native: true,
      half: true,
      prepare: !!o.bloom || feedback,
      body: `
    let n=u32(size.x*size.y);
    let r=i32(arg(0));
    var sum=vec3f(0);var weight=0.0;
    for(var j=-r;j<=r;j++){
      let k=1.0-abs(f32(j))/(arg(0)+1.0);
      sum+=readLight(n+indexAt(p+vec2i(j,0))).rgb*k;
      weight+=k;
    }
    let emitted=asHalf(vec4f(sum/weight,1));
    ${finish}`,
    });
  }
  if (!o.bloom) return passes;
  const radius = Math.trunc(Number(o.bloomRadius));
  if (radius < 0 || radius > 32) return null;
  return [
    ...passes,
    {
      extra: planes,
      args: [radius, Number(o.bloomThreshold)],
      scratch,
      prepare: true,
      half: true,
      body: `
    let n=u32(size.x*size.y);
    let radius=i32(arg(0));
    var sum=vec3f(0);
    for(var j=-radius;j<=radius;j++){
      let v=readLight(indexAt(p+vec2i(j,0))).rgb;
      let bright=max(v*255.0-arg(1),vec3f(0))/255.0;
      sum+=asHalf(vec4f(bright,1)).rgb;
    }
    writeLight(n+i,asHalf(vec4f(sum/f32(2*radius+1),1)));`,
    },
    {
      extra: planes,
      prepare: feedback,
      args: [radius, Number(o.bloomStrength)],
      scratch,
      native: true,
      half: true,
      body: `
    let n=u32(size.x*size.y);
    let radius=i32(arg(0));
    var sum=vec3f(0);
    for(var j=-radius;j<=radius;j++){
      sum+=readLight(n+indexAt(p-vec2i(0,j))).rgb;
    }
    let glow=asHalf(vec4f(sum/f32(2*radius+1),1));
    let combined=min(vec3f(1),readLight(i).rgb+glow.rgb*arg(1));
    let emitted=asHalf(vec4f(combined,1));
    ${feedback ? "writeLight(i,emitted);" : "c=screen(emitted.rgb);"}`,
    },
  ];
}

export const crt: DisplayEffect = (o, w, h, frame) =>
  crtUsesHistory(o) ? null : tube(o, w, h, frame, false);

export function crtHistory(
  req: WorkerFilterRequest,
  index: number,
  o: FilterOptionValues,
): Stage | null {
  const { width, height, frameIndex } = req;
  if (req.inputBitmap) return null;
  const passes = tube(o, width, height, frameIndex, true);
  if (!passes) return null;
  const { id } = req.chain[index];
  const prior = req.prevOutputs[id];
  const output = prior?.byteLength === width * height * 4 ? prior : undefined;
  if (output && !opaqueRGBA(output)) return null;
  const profile = crtProfileDefaults(o.tubeProfile);
  const interlace = o.tubeProfile === CRT_PROFILE.CUSTOM ? !!o.interlace : profile.interlaced;
  const field = interlace && req.isAnimating ? frameIndex % 2 : -1;
  const lines = resolveVisibleScanlines(o.tubeProfile, Number(o.visibleScanlines), height);
  passes.push({
    args: [
      +!!output,
      field,
      lines,
      Number(o.persistence),
      resolveCrtProfileSetting(Number(o.curvature), defaults.curvature, profile.curvature),
    ],
    half: true,
    native: true,
    body: `
   let n=u32(size.x*size.y);
   var emitted=getFloat((n+1u)/2u+i).rgb;
   if(arg(0)>0.0){
     let previous=light(unpack4x8unorm(tmp[i]).rgb);
     let middle=res*0.5;
     let n2=(vec2f(p)-middle)/length(middle);
     let targetRadius=length(n2);
     let k=arg(4)*2.0;
     var r=targetRadius;
     for(var j=0;j<8;j++){r-=(r*(1.0+k*r*r)-targetRadius)/(1.0+3.0*k*r*r);}
     var y=f32(p.y);
     if(targetRadius>0.0){y=middle.y+n2.y*(r/targetRadius)*length(middle);}
     let line=floor((y+0.5)*arg(2)/res.y);
     if(arg(1)>=0.0&&i32(line)%2!=i32(arg(1))){
       emitted=asHalf(vec4f(previous,1)).rgb;
     }
     if(arg(3)>0.0){
       emitted=asHalf(vec4f(max(emitted,previous*arg(3)),1)).rgb;
     }
   }
   c=screen(emitted);`,
  });
  return {
    index,
    passes,
    history: { id, output, input: undefined, needsInput: false },
    feedbackScratch: width * height * 16 + 4,
  };
}
