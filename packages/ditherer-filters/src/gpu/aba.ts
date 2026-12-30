import { abaFrame, abaPhase, ghostSettings } from "../utils/aba";
import { readTexture, textureFrame, type SavedTexture } from "../utils/temporalTextures";
import { opaqueRGBA } from "../utils/opaque";
import type { WorkerFilterRequest } from "../workers/types";
import type { FilterOptionValues } from "../filters/types";
import type { Stage } from "./device";

export const abaEffects = new Set(["ABA Bounce", "ABA Rebound", "ABA Ghost", "Flicker"]);

// Source 0 is the current frame. A positive plane number points at prior
// packed pixels, a negative one at a bottom-up WebGL texture readback.
const lookup = `
fn source(plane:f32,i:u32,flip:u32,n:u32)->vec3f{
 if(plane==0.0){return unpack4x8unorm(src[i]).rgb;}
 let j=(u32(abs(plane))-1u)*n+select(i,flip,plane<0.0);
 return unpack4x8unorm(tmp[j]).rgb;
}
`;
const beats = `
 let n=u32(params[3]);
 let flip=u32((size.y-1-p.y)*size.x+p.x);
 let a=source(arg(1),i,flip,n);
 let b=source(arg(2),i,flip,n);
`;
const bounce = `
 c=clamp(a-(b-a)*arg(4),vec3f(0),vec3f(1));`;
const rebound = `
 let d=b-a;
 let magnitude=(abs(d.r)+abs(d.g)+abs(d.b))/3.0;
 let overshoot=select(1.5+arg(4)*2.0,0.0,magnitude<=arg(5));
 c=clamp(b+d*overshoot,vec3f(0),vec3f(1));`;
const flicker = `
 let amount=arg(4);
 let flash=arg(5);
 let pulse=1.0+amount*(flash-1.0);
 if(arg(6)==0.0){c=(a*amount+c*(1.0-amount))*flash;}
 else if(arg(6)==1.0){c=c*pulse;}
 else{c=(a*amount+c*(1.0-amount*0.5))*pulse;}`;
const ghost = `
 let at=u32(arg(3))*n+flip;
 let injection=(a*(1.0-arg(4))+b*arg(4))*arg(6);
 var prior=c;
 var retention=arg(5)*arg(9);
 if(arg(10)>0.0){
   prior=unpack4x8unorm(tmp[at]).rgb;
   retention=arg(5);
 }
 let stored=pack4x8unorm(vec4f(prior*retention+injection*arg(7),1));
 tmp[at+n]=stored;
 c=c*(1.0-arg(8))+unpack4x8unorm(stored).rgb*arg(8);`;

export function abaPass(req: WorkerFilterRequest, index: number, o: FilterOptionValues): Stage {
  const { filterName } = req.chain[index];
  const phase = abaPhase(req.frameIndex, Math.min(1, Math.max(0, Number(o.cadenceDrift ?? 0))));
  const args = [phase, 0, 0, 0];
  const stage: Stage = { index, passes: [] };
  let body: string;
  if (filterName === "ABA Ghost") {
    const persistence = Math.max(0, Math.min(0.999, Number(o.persistence)));
    const flash = Math.max(0, Number(o.flash));
    const { write, carry, settled } = ghostSettings(phase, persistence, flash);
    args.push(
      Math.min(1, Math.max(0, Number(o.ghostMix))),
      persistence,
      flash,
      write,
      carry,
      settled,
      0,
    );
    stage.snapshot = { bytes: req.width * req.height * 4, scratch: 0 };
    body = ghost;
  } else if (filterName === "Flicker") {
    args.push(
      Math.max(0, Math.min(1, Number(o.amount))),
      Math.max(0, Number(o.flash)),
      o.mode === "STROBE" ? 1 : o.mode === "HOLD_FLASH" ? 2 : 0,
    );
    body = flicker;
  } else {
    args.push(Math.max(0, Number(o.strength)), Math.max(0, Number(o.threshold ?? 0)) / 255);
    body = filterName === "ABA Bounce" ? bounce : rebound;
  }
  stage.passes = [{ extra: lookup, body: beats + body, native: true, args }];
  return stage;
}

export function bindAba(req: WorkerFilterRequest, stage: Stage, trial: boolean) {
  const { width, height, frameIndex } = req;
  const { index, passes, snapshot } = stage;
  const { filterName, place } = req.chain[index];
  const slot = place ?? index;
  const args = passes[0].args;
  const memory =
    snapshot &&
    textureFrame(
      "abaGhost:ghost",
      width,
      height,
      { _frameIndex: frameIndex, _chainIndex: slot, _chainEntryId: req.chain[index].id },
      "",
      trial,
    );
  const frame = abaFrame(
    filterName,
    width,
    height,
    slot,
    frameIndex,
    args[0],
    !!memory && !memory.previous,
    trial,
    req.chain[index].id,
  );
  const uploads: ArrayBuffer[] = [];
  const source = (picture: SavedTexture | undefined, offset: number) => {
    if (!picture) return true;
    const buffer = readTexture(picture);
    if (!buffer || buffer.byteLength !== width * height * 4 || !opaqueRGBA(buffer)) return false;
    uploads.push(buffer);
    args[offset] = (picture instanceof ArrayBuffer ? 1 : -1) * uploads.length;
    return true;
  };
  if (frame.render) {
    if (!source(frame.a, 1) || !source(frame.b, 2)) return null;
    args[3] = uploads.length;
    if (uploads.length) stage.uploads = uploads;
  } else stage.passes = [{ args: [], body: "dst[i]=src[i];", prepare: true }];
  if (memory?.previous && snapshot && !frame.fresh) {
    const previous = readTexture(memory.previous);
    if (!previous) return null;
    snapshot.previous = previous;
    args[10] = 1;
  }
  stage.captureInput = frame.captureA || frame.captureB;
  return (frames: ArrayBuffer[]) => {
    if (trial) return;
    if (memory && snapshot?.next) memory.commit(snapshot.next);
    const input = stage.captureInput
      ? (index ? frames[index - 1] : req.imageData).slice(0)
      : undefined;
    frame.commit(input);
  };
}
