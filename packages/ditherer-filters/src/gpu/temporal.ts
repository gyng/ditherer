import { sandStage } from "./fallingSand";
import type { Pass, Stage } from "./device";
import { videoPass } from "./video";
import { opticalTrails } from "./opticalTrails";
import { scopeStage } from "./oscilloscope";
import { dioramaPass } from "./diorama";
import { callWindowsStage } from "./callWindows";
import { material } from "./fixedMaterials";
import { fragmentSource } from "../utils/fragmentFilter";
import { filterIndex } from "../filters/index";
import { clearFrameRing } from "../filters/frameRing";
import { afterDraw } from "./pending";
import type { FilterOptionValues } from "../filters/types";
import type { WorkerFilterRequest } from "../workers/types";

import type { FrameHistory } from "./history";

const capture = {
  "Apollo Slow-Scan TV": material("Apollo Slow-Scan TV"),
  "PXL-2000": material("PXL-2000"),
};

export function temporalPass(
  req: WorkerFilterRequest,
  index: number,
  o: FilterOptionValues,
): Stage | null {
  const { id, filterName } = req.chain[index];
  if (filterName === "Oscilloscope") return scopeStage(req, index, o);
  if (filterName === "Falling Sand") return sandStage(req, index, o);
  if (filterName === "Path-Traced Diorama") return dioramaPass(req, index, o);
  if (filterName === "Infinite Call Windows") return callWindowsStage(req, index, o);
  if (filterName === "Apollo Slow-Scan TV" || filterName === "PXL-2000") {
    const spec = fragmentSource(filterIndex[filterName].func);
    if (!spec?.previousOutput) return null;
    const { width, height, frameIndex } = req;
    const prev = req.prevOutputs[id];
    const output =
      spec.previousOutput(frameIndex, req.isAnimating !== false, o) &&
      prev?.byteLength === width * height * 4
        ? prev
        : undefined;
    const passes = capture[filterName](o, width, height, frameIndex, !!output);
    return passes
      ? { index, history: { id, needsInput: false, input: undefined, output }, passes }
      : null;
  }
  const trails = filterName === "Optical Flow Trails" || filterName === "Motion Brush";
  if (
    !trails &&
    filterName !== "Temporal Edge" &&
    filterName !== "Temporal AA" &&
    filterName !== "Long Exposure"
  )
    return videoPass(req, index, o);
  const bytes = req.width * req.height * 4;
  const input = req.prevInputs[id],
    output = req.prevOutputs[id];
  const history: FrameHistory = {
    id,
    needsInput: trails || filterName !== "Long Exposure",
    input: input?.byteLength === bytes ? input : undefined,
    output: output?.byteLength === bytes ? output : undefined,
  };
  const stage = (pass: Pass) => ({ history, index, passes: [pass] });
  if (trails) {
    if (req.inputBitmap) return null;
    return stage(
      opticalTrails(o, filterName === "Motion Brush", !!history.input && !!history.output),
    );
  }
  if (filterName === "Temporal Edge")
    return stage({
      args: [
        Number(o.threshold) / 255,
        Number(o.sensitivity),
        1 - Number(o.decayRate),
        +!!history.input,
        +(!!o.accumulate && !!history.output),
      ],
      native: true,
      body: `
    var edge=vec3f(0);
    if(arg(3)>0.0){edge=max(vec3f(0),abs(c-unpack4x8unorm(tmp[i]).rgb)-arg(0))*arg(1);}
    if(arg(4)>0.0){edge=max(edge,floor(unpack4x8unorm(tmp[i+u32(size.x*size.y)]).rgb*255.0*arg(2))/255.0);}
    c=edge;`,
    });
  if (filterName === "Temporal AA")
    return stage({
      args: [
        +!!history.output,
        Math.max(0, Math.min(0.95, Number(o.blend))),
        Math.max(0, Number(o.slack)) / 255,
        +!!history.input,
      ],
      native: true,
      body: `
    if(arg(0)>0.0){
      let current=c;
      var low=c;var high=c;
      var still=arg(3)>0.0;
      for(var y=-1;y<=1;y++){for(var x=-1;x<=1;x++){
        let j=indexAt(p+vec2i(x,y));
        let other=unpack4x8unorm(src[j]).rgb;
        still=still&&(src[j]&0xffffffu)==(tmp[j]&0xffffffu);
        low=min(low,other);
        high=max(high,other);
      }}
      let last=unpack4x8unorm(tmp[i+u32(size.x*size.y)]).rgb;
      c=mix(c,clamp(last,low-arg(2),high+arg(2)),arg(1));
      if(still){
        let stuck=(abs(c-last)<=vec3f(0.5/255.0))&(abs(current-last)>=vec3f(0.75/255.0));
        c=select(c,last+sign(current-last)/255.0,stuck);
      }
    }`,
    });
  const mode = ["BLEND", "MAX", "ADDITIVE", "RUNNING_AVERAGE"].indexOf(String(o.mode));
  if (filterName !== "Long Exposure" || mode < 0) return null;
  // Max and Additive make a hard decision at the brightness threshold.
  // A one-byte spatial difference upstream could erase an entire trail.
  if (
    (mode === 1 || mode === 2) &&
    req.chain
      .slice(0, index)
      .some(
        (e) =>
          !["Flip", "Invert", "Posterize"].includes(e.filterName) &&
          (req.linearize || e.filterName !== "Grayscale"),
      )
  )
    return null;
  const exposure = stage({
    args: [
      +!!history.output,
      mode,
      Number(o.blendFactor),
      Number(o.decay),
      Number(o.brightnessThreshold),
    ],
    native: true,
    extra: `
    fn settle(next:vec3f,last:vec3f,goal:vec3f)->vec3f{
      let stuck=abs(next-last)<=vec3f(0.5/255.0);
      return select(next,last+sign(goal-last)/255.0,stuck & (abs(goal-last)>=vec3f(0.75/255.0)));
    }`,
    body: `
    if(arg(0)>0.0){
      let last=unpack4x8unorm(tmp[i]).rgb;
      let prev=light(last);
      let cur=light(c);
      let decay=arg(3);
      let retained=prev*(1.0-decay);
      let codes=round(c*255.0);
      let above=codes.r+codes.g+codes.b>=3.0*arg(4);
      switch i32(arg(1)){
        case 0:{c=settle(screen(prev*arg(2)+cur*(1.0-arg(2))),last,c);}
        case 1:{
          var dec=screen(retained);
          if(decay>0.0){dec=settle(dec,last,vec3f(0));}
          c=select(dec,max(c,dec),above);
        }
        case 2:{
          let add=select(vec3f(0),cur*0.3,above);
          let sum=screen(clamp(retained+add,vec3f(0),vec3f(1)));
          let goal=screen(clamp(add/max(decay,0.0001),vec3f(0),vec3f(1)));
          c=select(sum,settle(sum,last,goal),decay>0.0);
        }
        default:{
          let average=screen(retained+cur*decay);
          c=select(average,settle(average,last,c),decay>0.0);
        }
      }
    }`,
  });
  return afterDraw(exposure, () =>
    clearFrameRing("Long Exposure", req.chain[index].place ?? index, id),
  );
}
