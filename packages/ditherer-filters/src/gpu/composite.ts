import { branchStart, sameTrack, type BranchBlend } from "../utils/branch";
import { validMix, MASK_KINDS, type FilterMix } from "../utils/mix";
import type { WorkerChainEntry } from "../workers/types";
import type { Pass, Stage } from "./device";

const blends: Record<BranchBlend, number> = {
  multiply: 1,
  screen: 2,
  darken: 3,
  lighten: 4,
  difference: 5,
  overlay: 6,
  "color-dodge": 7,
  "color-burn": 8,
  luminosity: 9,
  color: 10,
};

// At 90% strength, (1 - 0.9) * 255 is just below 25.5 in double
// precision. Canvas rounds the single-precision product to 26.
const opacityByte = (value: number) => Math.round(Math.fround(value * 255));

const needsLighter = (mix?: FilterMix) =>
  mix && !mix.mask && !mix.linearLight && mix.strength > 0 && mix.strength < 1;

// Canvas "lighter" can round byte * opacity / 255 to nearest or round
// byte * opacity / 256 up. Two successive joins can amplify this by two
// levels. A red value of 1 added to itself at 45% gives 1 or 2 respectively.
let roundsUp: boolean | undefined;
export function canvasLighterRoundsUp(chain: WorkerChainEntry[]) {
  if (roundsUp !== undefined) return roundsUp;
  if (!chain.some((e) => needsLighter(e.mix) || needsLighter(e.branch?.mix))) return false;
  roundsUp = false;
  try {
    const pixel = new OffscreenCanvas(1, 1);
    const ctx = pixel.getContext("2d", { willReadFrequently: true });
    if (!ctx) return false;
    ctx.fillStyle = "#010000";
    ctx.fillRect(0, 0, 1, 1);
    ctx.globalCompositeOperation = "lighter";
    ctx.globalAlpha = 0.45;
    ctx.drawImage(pixel, 0, 0);
    roundsUp = ctx.getImageData(0, 0, 1, 1).data[0] === 2;
  } catch {
    // Keep rounding to nearest if Canvas is unavailable.
  }
  return roundsUp;
}

// A filter mixes with its own input. The last one on a branch then
// composites over the main line and applies the branch mask to that blend.
function composite(
  over: "input" | "branch",
  mix: FilterMix | null,
  ceilLighter: boolean,
  blend?: BranchBlend,
): Pass {
  const mask = mix?.mask;
  const strength = mix?.strength ?? 1;
  return {
    over,
    native: true,
    args: [
      blend ? blends[blend] : 0,
      strength,
      +(mix?.linearLight ?? false),
      mask ? MASK_KINDS.indexOf(mask.by) : -1,
      mask?.at ?? 1,
      mask?.soft ?? 0,
      +(mask?.invert ?? false),
      ...(mask?.color ?? [0, 0, 0]).map((v) => v / 255),
      opacityByte(1 - strength) + 1,
      opacityByte(strength),
      +ceilLighter,
    ],
    // Nonseparable Canvas blend modes use different luma weights from the
    // filter masks. Bring the shifted color into gamut, preserving its luma.
    extra: `
    fn setLum(rgb:vec3f,reference:vec3f)->vec3f{
      let k=vec3f(0.30,0.59,0.11);
      let l=dot(reference,k);
      var v=rgb+(l-dot(rgb,k));
      let lo=min(v.r,min(v.g,v.b));
      let hi=max(v.r,max(v.g,v.b));
      if(lo<0.0){v=l+(v-l)*l/(l-lo);}
      if(hi>1.0){v=l+(v-l)*(1.0-l)/(hi-l);}
      return v;
    }`,
    body: `
    let base=unpack4x8unorm(tmp[i]).rgb;
    switch i32(arg(0)){
      case 1:{ c=base*c; }
      case 2:{ c=base+c-base*c; }
      case 3:{ c=min(base,c); }
      case 4:{ c=max(base,c); }
      case 5:{ c=abs(base-c); }
      case 6:{ c=select(2.0*base*c,1.0-2.0*(1.0-base)*(1.0-c),base>vec3f(0.5)); }
      case 7:{ c=select(min(vec3f(1),base/max(vec3f(0.00001),1.0-c)),vec3f(0),base==vec3f(0)); }
      case 8:{ c=select(max(vec3f(0),1.0-(1.0-base)/max(vec3f(0.00001),c)),vec3f(1),base==vec3f(1)); }
      case 9:{ c=setLum(base,c); }
      case 10:{ c=setLum(c,base); }
      default:{}
    }
    // A transparent inset is always the last branch step. Paint it onto
    // the main picture before applying the branch's strength and mask.
    if(alpha<1.0){c=mix(base,c,alpha);alpha=1.0;}
    c=rounded(c);
    var amount=arg(1);
    if(arg(3)>=0.0){
      var excess=lum(base)-arg(4);
      if(arg(3)==1.0){excess=-excess;}
      if(arg(3)==2.0){excess=distance(base,triple(7))/sqrt(3.0)-arg(4);}
      let inside=1.0-clamp(excess/max(arg(5),0.001),0.0,1.0);
      amount*=select(inside,1.0-inside,arg(6)>0.0);
    }
    if(arg(2)>0.0){
      c=screen(mix(light(base),light(c),amount));
    } else if(arg(3)>=0.0) {
      c=mix(base,c,amount);
    } else {
      // Canvas2D paints the first share over blank pixels, then adds
      // the second with "lighter". Each draw quantizes independently.
      let first=floor(round(base*255.0)*arg(10)/256.0);
      var second=round(c*arg(11));
      if(arg(12)>0.0){second=ceil(round(c*255.0)*arg(11)/256.0);}
      c=(first+second)/255.0;
    }`,
  };
}

// The compositor needs an unambiguous buffer at each split and join.
// The planner therefore keeps one stage per entry on a branched line.
export function attachComposites(chain: WorkerChainEntry[], stages: Stage[], ceilLighter: boolean) {
  for (const stage of stages) {
    const i = stage.index;
    const step = chain[i];
    const mix = validMix(step.mix);
    if (mix) stage.passes.push(composite("input", mix, ceilLighter));
    const branch = step.branch;
    if (!branch) continue;
    if (i === 0 || !sameTrack(step, chain[i - 1])) {
      const from = branch.from === "source" ? 0 : branchStart(chain, i);
      if (!Number.isInteger(from) || from > i || from < 0) return false;
      stage.from = from;
      if (from !== i) stages[from].save = true;
    }
    if (!sameTrack(step, chain[i + 1])) {
      if (branch.blend && !Object.prototype.hasOwnProperty.call(blends, branch.blend)) return false;
      stage.passes.push(composite("branch", validMix(branch.mix), ceilLighter, branch.blend));
    }
  }
  return true;
}
