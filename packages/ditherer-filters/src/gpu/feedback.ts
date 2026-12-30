import type { Pass, Stage } from "./device";
import type { WorkerFilterRequest } from "../workers/types";
import type { FilterOptionValues } from "../filters/types";
import { freezeBlocks } from "../filters/freezeFrameGlitch";
import { phosphorRetention } from "../filters/phosphorDecay";
import { opaqueRGBA } from "../utils/opaque";

export const feedbackEffects = new Set([
  "Phosphor Decay",
  "Video Feedback",
  "Motion Analysis",
  "Freeze Frame Glitch",
]);

// Bind the same seeded grid the canvas filter uses. The flags fit three
// bits per block, including independently frozen channels.
export function bindBlocks(req: WorkerFilterRequest, stage: Stage, trial: boolean) {
  const { index } = stage;
  const entry = req.chain[index];
  const grid = freezeBlocks(
    req.width,
    req.height,
    { ...entry.options, _chainEntryId: entry.id },
    req.frameIndex,
    entry.place ?? index,
    trial,
  );
  const { cells, channelIndependent } = grid;
  const args = stage.passes[0].args;
  if (channelIndependent) {
    for (let i = 0; i < cells.length; i += 3)
      args.push(cells[i] | (cells[i + 1] << 1) | (cells[i + 2] << 2));
  } else {
    for (const flag of cells) args.push(flag * 7);
  }
  return grid.commit;
}

function feedback(
  req: WorkerFilterRequest,
  o: FilterOptionValues,
  output?: ArrayBuffer,
): Pass | null {
  if (output && !opaqueRGBA(output)) return null;
  const angle = (Number(o.rotation) * Math.PI) / 180;
  const zoom = Number(o.zoom);
  const a = Math.cos(angle) / zoom,
    b = Math.sin(angle) / zoom;
  const { width: w, height: h } = req;
  return {
    args: [
      +!!output,
      a,
      (b * h) / w,
      (-b * w) / h,
      0.5 + Number(o.offsetX),
      0.5 + Number(o.offsetY),
      Number(o.mix),
      Number(o.colorShift) / 60,
    ],
    native: true,
    extra: `
    fn prior(point:vec2i)->vec3f{return unpack4x8unorm(tmp[indexAt(point)]).rgb;}
    // The largest and smallest channel stay, as in videoFeedback.ts.
    fn turnHue(v:vec3f,by:f32)->vec3f{
      let hi=max(max(v.r,v.g),v.b);
      let lo=min(min(v.r,v.g),v.b);
      let spread=hi-lo;
      if(by<=0.0||spread<=0.0){return v;}
      var hue=0.0;
      if(hi==v.r){hue=(v.g-v.b)/spread;}
      else if(hi==v.g){hue=(v.b-v.r)/spread+2.0;}
      else{hue=(v.r-v.g)/spread+4.0;}
      let turned=fract((hue-by+vec3f(0,4,2))/6.0)*6.0;
      return lo+spread*clamp(abs(turned-3.0)-1.0,vec3f(0),vec3f(1));
    }
    fn feedbackAt(q:vec2f)->vec3f{
      let origin=vec2i(floor(q));
      let f=fract(q);
      let row0=mix(prior(origin),prior(origin+vec2i(1,0)),f.x);
      let row1=mix(prior(origin+vec2i(0,1)),prior(origin+vec2i(1,1)),f.x);
      return mix(row0,row1,f.y);
    }`,
    body: `
    if(arg(0)>0.0){
      let uv=vec2f(pos.x/res.x,1.0-pos.y/res.y)-vec2f(arg(4),arg(5));
      let q=mat2x2f(arg(1),arg(3),arg(2),arg(1))*uv+0.5;
      let prev=feedbackAt(vec2f(q.x,1.0-q.y)*res-0.5);
      c=mix(c,turnHue(prev,arg(7)),arg(6))+2e-5;
    }`,
  };
}

const heatMap = `
fn heat(t:f32,mode:i32)->vec3f{
  if(mode==1){
    if(t<0.33){return vec3f(68,1,84)+vec3f(-40,120,80)*(3.0*t);}
    if(t<0.66){return vec3f(28,121,164)+vec3f(60,70,-80)*(3.0*(t-0.33));}
    return vec3f(88,191,84)+vec3f(165,40,-40)*(3.0*(t-0.66));
  }
  if(mode==2){
    if(t<0.33){return vec3f(3.0*t,0,0)*255.0;}
    if(t<0.66){return vec3f(1,3.0*(t-0.33),0)*255.0;}
    return vec3f(1,1,3.0*(t-0.66))*255.0;
  }
  if(t<0.25){return vec3f(100,0,150)*(4.0*t);}
  if(t<0.5){return vec3f(100,0,150)+vec3f(155,50,-100)*(4.0*(t-0.25));}
  if(t<0.75){return vec3f(255,50,50)+vec3f(0,150,-50)*(4.0*(t-0.5));}
  return vec3f(255,200,0)+vec3f(0,55,200)*(4.0*(t-0.75));
}
`;

function analysis(o: FilterOptionValues, hasReference: boolean): Pass | null {
  // The accumulated heat map relies on noise seeded by GLSL sin.
  const mode = ["MASK", "HEATMAP", "SOURCE", "DIFFERENCE"].indexOf(String(o.renderMode));
  if (mode < 0) return null;
  const map = ["INFERNO", "VIRIDIS", "HOT"].indexOf(String(o.colorMap));
  const color = o.backgroundColor as number[];
  return {
    args: [
      +hasReference,
      mode,
      map,
      Number(o.threshold) / 255,
      Number(o.sensitivity),
      ...color.slice(0, 3).map((v) => v / 255),
    ],
    native: true,
    extra: heatMap,
    body: `
    if(arg(0)==0.0){c*=0.3;}else{
      let d=abs(c-unpack4x8unorm(tmp[i]).rgb);
      let diff=(d.r+d.g+d.b)/3.0;
      let moving=clamp((diff-arg(3))/(80.0/255.0)*arg(4),0.0,1.0);
      if(diff<arg(3)){c=triple(5u);}
      else if(arg(1)==0.0){c=vec3f(moving);}
      else if(arg(1)==1.0){c=heat(moving,i32(arg(2)))/255.0;}
      else if(arg(1)==3.0){c=vec3f(clamp(64.0/255.0+diff*3.0,0.0,1.0));}
    }`,
  };
}

export function feedbackPass(
  req: WorkerFilterRequest,
  index: number,
  o: FilterOptionValues,
): Stage | null {
  const { filterName, id } = req.chain[index];
  const bytes = req.width * req.height * 4;
  const last = req.prevOutputs[id];
  const output = last?.byteLength === bytes ? last : undefined;
  const average = filterName === "Motion Analysis";
  let input: ArrayBuffer | undefined;
  let pass: Pass | null;
  if (average) {
    if (o.source === "EMA") {
      const previous = req.emaMaps[id];
      if (previous?.byteLength === bytes * 4)
        input = new Uint8ClampedArray(new Float32Array(previous)).buffer;
    } else if (req.prevInputs[id]?.byteLength === bytes) input = req.prevInputs[id];
    pass = analysis(o, !!input);
  } else if (filterName === "Freeze Frame Glitch") {
    const side = Number(o.blockSize);
    if (!Number.isInteger(side) || side < 8 || side > 64) return null;
    pass = {
      args: [+!!output, side, Math.ceil(req.width / side)],
      prepare: true,
      body: `
      let block=p/i32(arg(1));
      let mask=u32(arg(3u+u32(block.y*i32(arg(2))+block.x)));
      let bits=select(0u,0xffu,(mask&1u)!=0u)|select(0u,0xff00u,(mask&2u)!=0u)|select(0u,0xff0000u,(mask&4u)!=0u);
      dst[i]=select(src[i], (src[i]&~bits)|(tmp[i]&bits),arg(0)>0.0);`,
    };
  } else if (filterName === "Video Feedback") pass = feedback(req, o, output);
  else {
    const { retain } = phosphorRetention(o);
    pass = {
      args: [+!!output, ...retain],
      native: true,
      body: `
      if(arg(0)>0.0){
        let previous=unpack4x8unorm(tmp[i]).rgb;
        let retain=triple(1u);
        let decay=screen(light(previous)*retain);
        c=max(c,select(decay,min(decay,previous-1.0/255.0),retain<=vec3f(0.99999)));
      }`,
    };
  }
  if (!pass) return null;
  return { index, history: { id, needsInput: average, input, output }, average, passes: [pass] };
}
