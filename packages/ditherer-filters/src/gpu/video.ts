import { fluidStage } from "./fluid";
import { bindSimulation } from "./simulation";
import { reactionStage } from "./reaction";
import { bindBeat, beatStage } from "./beat";
import { holdTiles, bindTiles } from "./tileHolds";
import { cellPass, bindCells } from "./cellular";
import { ringPass, ringEffects } from "./frameRing";
import type { Stage, Pass } from "./device";
import { stained } from "./fixedEffects";
import { pendingCommit } from "./pending";
import { bindInset } from "./pictureInPicture";
import { bindPanes } from "./callWindows";
import { cameraShakePass } from "./warpMaterials";
import { signalPass, signalEffects } from "./signalEffects";
import { damageEffects, damagePass, bindBurst } from "./streamDamage";
import { abaEffects, abaPass, bindAba } from "./aba";
import { stateEffects, statePass, bindState } from "./textureState";
import { stablePass, bindStable } from "./stableFlow";
import type { WorkerFilterRequest } from "../workers/types";
import type { FilterOptionValues } from "../filters/types";
import { shutterOffsets } from "../filters/rollingShutter";
import { feedbackEffects, feedbackPass, bindBlocks } from "./feedback";
import { heldKeyframe } from "../filters/keyframeSmear";
import { readTexture } from "../utils/temporalTextures";
import { heldSource } from "../filters/stopMotion";
import { frozenScene } from "../filters/backgroundSubtraction";
import { opaqueRGBA } from "../utils/opaque";

export const videoEffects = new Set([
  ...feedbackEffects,
  ...damageEffects,
  ...signalEffects,
  ...abaEffects,
  ...stateEffects,
  "Camera Shake",
  ...ringEffects,
  "Cellular Automata",
  "Reaction-Diffusion",
  "Stable Fluids",
  "Beat Slicer",
  "Rolling Shutter",
  "Stable Dither",
  "Stop Motion",
  "Keyframe Smear",
  "Scene Separation",
  "Echo Combiner",
  "After-Image",
  "Motion Pixelate",
  "Color Cycle",
]);

// A frozen or held picture belongs to the filter slot. A failed submission
// or a discarded calibration must not advance it. Rendered bytes can be
// transferred to the editor immediately after these snapshots are taken.
export function bindVideo(req: WorkerFilterRequest, stages: Stage[], trial: boolean) {
  const { width, height, frameIndex } = req;
  let simulation: (() => boolean) | undefined;
  const commits: ((frames: ArrayBuffer[]) => void)[] = [];
  for (const stage of stages) {
    // An opaque picture can follow a transparent frame on the fallback
    // renderer. Only these two stages pass previous alpha to the next step.
    const name = req.chain[stage.index].filterName;
    if (name === "Rolling Shutter" && stage.history?.input && !opaqueRGBA(stage.history.input))
      return null;
    if (name === "PXL-2000" && stage.history?.output && !opaqueRGBA(stage.history.output))
      return null;
    if (req.chain[stage.index].filterName === "Picture in Picture" && !bindInset(req, stage))
      return null;
    if (req.chain[stage.index].filterName === "Infinite Call Windows" && !bindPanes(req, stage))
      return null;
    const pending = pendingCommit(stage);
    if (pending && !trial) commits.push(pending);
    if (req.chain[stage.index].filterName === "Stained Glass") {
      const commit = stained.bind(req, stage, trial);
      if (!commit) return null;
      commits.push(commit);
      continue;
    }
    if (abaEffects.has(req.chain[stage.index].filterName)) {
      const commit = bindAba(req, stage, trial);
      if (!commit) return null;
      commits.push(commit);
      continue;
    }
    if (req.chain[stage.index].filterName === "Beat Slicer") {
      const commit = bindBeat(req, stage, trial);
      if (!commit) return null;
      commits.push(commit);
      continue;
    }
    if (
      req.chain[stage.index].filterName === "Reaction-Diffusion" ||
      req.chain[stage.index].filterName === "Stable Fluids"
    ) {
      const check = bindSimulation(req, stage, trial);
      if (!check) return null;
      simulation = check;
      continue;
    }
    if (req.chain[stage.index].filterName === "Cellular Automata") {
      commits.push(bindCells(req, stage, trial));
      continue;
    }
    if (stage.snapshot && req.chain[stage.index].filterName === "Time Mosaic") {
      const commit = bindTiles(req, stage, trial);
      if (!commit) return null;
      commits.push(commit);
      continue;
    }
    if (stage.snapshot) {
      const commit =
        req.chain[stage.index].filterName === "Stable Dither"
          ? bindStable(req, stage, trial)
          : bindState(req, stage, trial);
      if (!commit) return null;
      commits.push(commit);
      continue;
    }
    if (req.chain[stage.index].filterName === "Bitplane Dropout") {
      commits.push(bindBurst(req, stage, trial));
      continue;
    }
    if (req.chain[stage.index].filterName === "Freeze Frame Glitch") {
      commits.push(bindBlocks(req, stage, trial));
      continue;
    }
    if (stage.hold === undefined && stage.frozen === undefined) continue;
    const { index } = stage;
    const slot = req.chain[index].place ?? index;
    if (stage.hold && req.chain[index].filterName === "Keyframe Smear") {
      const pass = stage.passes[0];
      const key = heldKeyframe(
        width,
        height,
        stage.hold,
        pass.args[0],
        frameIndex,
        slot,
        req.chain[index].id,
      );
      const held = key.image ? readTexture(key.image) : undefined;
      if (held === null || (held && !opaqueRGBA(held))) return null;
      if (held) {
        stage.uploads = [held];
        stage.passes[0] = {
          args: [key.weight, +key.topDown],
          native: true,
          body: `let k=select(indexAt(vec2i(p.x,size.y-1-p.y)),i,arg(1)>0.0);
            c=mix(c,unpack4x8unorm(tmp[k]).rgb,arg(0));`,
        };
      }
      if (!trial)
        commits.push((frames) =>
          key.commit(
            held ?? (index ? frames[index - 1] : req.imageData).slice(0),
            held ? key.topDown : true,
          ),
        );
      continue;
    }
    const frame =
      stage.hold !== undefined
        ? heldSource(width, height, stage.hold, frameIndex, slot, trial, req.chain[index].id)
        : frozenScene(width, height, !!stage.frozen, frameIndex, slot);
    if (frame.pixels && (stage.hold || stage.uploads?.length)) {
      if (!opaqueRGBA(frame.pixels.buffer)) return null;
      (stage.uploads ??= []).push(frame.pixels.buffer);
      if (stage.hold) stage.passes[0].body = "dst[i]=tmp[i];";
      else stage.passes[0].args[0] = 2;
    }
    if (!trial) {
      commits.push((out) =>
        frame.commit(new Uint8ClampedArray(index ? out[index - 1] : req.imageData)),
      );
    }
  }
  return (out: ArrayBuffer[], validate?: (check: () => boolean) => void) => {
    // Reading the reference texture solely to compare the two fields
    // belongs to validation. A direct trial verifies immediately.
    if (trial && simulation && validate) validate(simulation);
    else if (simulation && !simulation()) return false;
    for (const commit of commits) commit(out);
    return true;
  };
}

function shutter(req: WorkerFilterRequest, index: number, o: FilterOptionValues): Stage {
  const { id } = req.chain[index];
  const prior = req.prevInputs[id];
  const input =
    Number(o.readout) > 0 && prior?.byteLength === req.width * req.height * 4 ? prior : undefined;
  return {
    index,
    history: { id, needsInput: true, inputOnly: true, input, output: undefined },
    passes: [
      {
        args: [
          +!!input,
          +(o.axis === "COLUMNS"),
          +(o.direction === "REVERSE"),
          Number(o.readout),
          Number(o.exposureBlend),
          ...shutterOffsets(req.width, req.height, o, req.frameIndex),
        ],
        native: true,
        body: `
      let column=arg(1)>0.0;
      var scan=select(1.0-pos.y/res.y,pos.x/res.x,column);
      if(arg(2)>0.0){scan=1.0-scan;}
      let weight=arg(0)*clamp((1.0-scan)*arg(3),0.0,1.0);
      let shift=arg(5u+u32(select(size.y-1-p.y,p.x,column)));
      let axis=select(vec2i(1,0),vec2i(0,-1),column);
      let q=clamp(p+axis*i32(shift),vec2i(0),size-1);
      let current=sampleAt(q);
      var last=current;
      if(arg(0)>0.0){last=unpack4x8unorm(tmp[indexAt(q)]);}
      let soft=(sampleAt(q-axis)+current+sampleAt(q+axis))/3.0;
      let color=mix(mix(current,last,weight),soft,arg(4)*weight*(1.0-weight)*4.0);
      c=color.rgb;alpha=color.a;`,
      },
    ],
  };
}

const averageShader = `
fn mean255(j:u32)->vec3f{
  let at=j*4u;
  return bitcast<vec3f>(vec3u(tmp[at],tmp[at+1u],tmp[at+2u]));
}
fn average(j:u32)->vec3f{return mean255(j)*(1.0/255.0);}
`;

// One invocation owns a complete block, including partial border blocks.
function pixelate(w: number, h: number, o: FilterOptionValues): Pass | null {
  const block = Number(o.blockSize);
  if (!Number.isInteger(block) || block < 1 || block > 32) return null;
  const cols = Math.ceil(w / block);
  return {
    args: [block, cols, +!!o.invert, Number(o.threshold)],
    count: cols * Math.ceil(h / block),
    prepare: true,
    extra: averageShader,
    body: `
    let side=i32(arg(0));
    let cols=i32(arg(1));
    let start=vec2i(i32(i)%cols,i32(i)/cols)*side;
    let end=min(start+side,size);
    let count=(end.x-start.x)*(end.y-start.y);
    var diff=0.0;
    var sum=vec3u(0);
    for(var y=start.y;y<end.y;y++){
      for(var x=start.x;x<end.x;x++){
        let at=u32(y*size.x+x);
        let pixel=src[at];
        let rgb=vec3u(pixel&255u,(pixel>>8u)&255u,(pixel>>16u)&255u);
        sum+=rgb;
        // Accumulate distance from the boundary. A tiny EMA change can
        // disappear when added to a block-wide total of thousands.
        let d=abs(vec3f(rgb)-mean255(at))-vec3f(arg(3));
        diff+=d.r+d.g+d.b;
      }
    }
    let apply=select(diff>0.0,(diff<0.0),arg(2)>0.0);
    let rgb=(sum+u32(count/2))/u32(count);
    let packed=0xff000000u|rgb.r|(rgb.g<<8u)|(rgb.b<<16u);
    for(var y=start.y;y<end.y;y++){
      for(var x=start.x;x<end.x;x++){
        let at=u32(y*size.x+x);
        dst[at]=select(src[at],packed,apply);
      }
    }`,
  };
}

function separation(o: FilterOptionValues): Pass {
  const color = o.bgColor as number[];
  const mode = o.mode === "BACKGROUND" ? 1 : o.mode === "FREEZE_STILL" ? 2 : 0;
  const background = o.background === "SOLID" ? 1 : o.background === "SOURCE_DIM" ? 2 : 0;
  return {
    args: [
      1,
      mode,
      background,
      Number(o.threshold) / 255,
      Number(o.feather) / 255,
      Math.min(1, Math.max(0, Number(o.learnRate) * 12)),
      ...color.slice(0, 3).map((v) => v / 255),
      +(o.frozenFrame === "FIRST"),
    ],
    native: true,
    extra: averageShader,
    body: `
    let avg=average(i);
    let d=abs(c-avg);
    let low=max(0.0,arg(3)-arg(4));
    let high=max(arg(3)+arg(4),low+1e-4);
    let moving=smoothstep(low,high,(d.r+d.g+d.b)/3.0);
    let still=1.0-moving;
    if(arg(1)==1.0){
      c=avg*still+mix(avg,c,arg(5))*moving;
    }else if(arg(1)==2.0){
      var frozen=avg;
      if(arg(9)>0.0){
        frozen=c;
        if(arg(0)==2.0){frozen=unpack4x8unorm(tmp[4u*u32(size.x*size.y)+i]).rgb;}
      }
      c=frozen*still+c*moving;
    }else if(arg(2)==0.0){
      // The canvas reference exports straight RGBA from premultiplied bytes.
      let a=round(moving*255.0);
      c=round(round(c*a)*255.0/max(1.0,a))/255.0;
      alpha=a/255.0;
    }else{
      let bg=select(triple(6u),c*0.2,arg(2)==2.0);
      c=c*moving+bg*still;
    }`,
  };
}

function averagePass(
  req: WorkerFilterRequest,
  o: FilterOptionValues,
  name: string,
  have: boolean,
): Pass | null {
  const noop = { args: [], prepare: true, body: "dst[i]=src[i];" };
  if (name === "Echo Combiner") {
    if (!have) return o.baseline === "BLACK" ? { args: [], body: "c=vec3f(0);" } : noop;
    return {
      args: [Number(o.gain), +(o.baseline === "ORIGINAL")],
      native: true,
      extra: averageShader,
      body: "c=clamp(c*arg(1)+abs(c-average(i))*arg(0),vec3f(0),vec3f(1));",
    };
  }
  if (name === "Color Cycle")
    return {
      args: [
        (req.frameIndex * Number(o.baseSpeed)) % 360,
        Number(o.motionMultiplier),
        Number(o.saturationBoost),
        +have,
      ],
      native: true,
      extra: averageShader,
      body: `
    var motion=0.0;
    if(arg(3)>0.0){let d=abs(c-average(i));motion=(d.r+d.g+d.b)/3.0;}
    let hi=max(max(c.r,c.g),c.b);
    let lo=min(min(c.r,c.g),c.b);
    let l=(hi+lo)*0.5;
    var hue=0.0;
    var saturation=0.0;
    if(hi!=lo){
      let spread=hi-lo;
      saturation=spread/select(hi+lo,2.0-hi-lo,l>0.5);
      if(hi==c.r){hue=(c.g-c.b)/spread+select(0.0,6.0,c.g<c.b);}
      else if(hi==c.g){hue=(c.b-c.r)/spread+2.0;}
      else{hue=(c.r-c.g)/spread+4.0;}
    }
    let h=fract((hue*60.0+arg(0)+motion*arg(1)*30.0)/360.0);
    let s=clamp(saturation+motion*arg(2),0.0,1.0);
    let channels=clamp(abs(fract(h+vec3f(0,2.0/3.0,1.0/3.0))*6.0-3.0)-1.0,vec3f(0),vec3f(1));
    c=l+(channels-0.5)*s*(1.0-abs(2.0*l-1.0));`,
    };
  if (!have) return noop;
  if (name === "Motion Pixelate") return pixelate(req.width, req.height, o);
  if (name === "Scene Separation") return separation(o);
  if (name === "After-Image")
    return {
      args: [Number(o.strength), Number(o.threshold)],
      native: true,
      extra: averageShader,
      body: `
    let avg=round(mean255(i));
    let d=avg-c*255.0;
    let ghost=clamp(((d.r+d.g+d.b)/3.0-arg(1))/80.0,0.0,1.0)*arg(0)*0.5;
    c=clamp(c+(1.0-avg/255.0-c)*ghost,vec3f(0),vec3f(1));`,
    };
  return null;
}

export function videoPass(
  req: WorkerFilterRequest,
  index: number,
  o: FilterOptionValues,
): Stage | null {
  const { filterName, id } = req.chain[index];
  if (filterName === "Camera Shake") return cameraShakePass(req, index, o);
  if (!videoEffects.has(filterName) || req.inputBitmap) return null;
  // A cutout can finish a chain. Later compute stages assume fully opaque
  // samples, including in blocks averaged by Motion Pixelate.
  if (
    filterName === "Scene Separation" &&
    index + 1 < req.chain.length &&
    o.mode !== "BACKGROUND" &&
    o.mode !== "FREEZE_STILL" &&
    o.background !== "SOLID" &&
    o.background !== "SOURCE_DIM"
  )
    return null;
  if (signalEffects.has(filterName)) return signalPass(req, index, o);
  if (damageEffects.has(filterName)) return damagePass(req, index, o);
  if (abaEffects.has(filterName)) return abaPass(req, index, o);
  if (filterName === "Stable Dither") return stablePass(req, index, o);
  if (feedbackEffects.has(filterName)) return feedbackPass(req, index, o);
  if (stateEffects.has(filterName)) return statePass(req, index, o);
  if (filterName === "Beat Slicer") return beatStage(req, index);
  if (filterName === "Stable Fluids") return fluidStage(req, index, o);
  if (filterName === "Reaction-Diffusion") return reactionStage(req, index, o);
  if (filterName === "Cellular Automata") return cellPass(req, index, o);
  if (filterName === "Time Mosaic" && o.behavior === "STABILIZER") return holdTiles(req, index, o);
  if (ringEffects.has(filterName)) return ringPass(req, index, o);
  if (filterName === "Rolling Shutter") return shutter(req, index, o);
  if (filterName === "Stop Motion" || filterName === "Keyframe Smear") {
    const smear = filterName === "Keyframe Smear";
    const hold = Number(smear ? o.keyframeInterval : o.holdFrames);
    const args = smear ? [Math.max(0, Math.min(1, Number(o.smear)))] : [];
    if (!Number.isInteger(hold) || hold < 2 || hold > 30) return null;
    return { index, hold, passes: [{ args, body: "dst[i]=src[i];", prepare: true }] };
  }
  const ema = req.emaMaps[id];
  const have = ema?.byteLength === req.width * req.height * 16;
  const pass = averagePass(req, o, filterName, have);
  if (!pass) return null;
  const stage: Stage = { index, average: true, passes: [pass] };
  if (have) stage.uploads = [ema];
  if (filterName === "Scene Separation")
    stage.frozen = o.mode === "FREEZE_STILL" && o.frozenFrame === "FIRST";
  return stage;
}
