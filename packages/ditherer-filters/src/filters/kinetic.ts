import { ENUM, RANGE } from "../constants/controlTypes";
import { createEntryState } from "../utils/entryState";
import { cloneCanvas, takePooledCanvas, releasePooledCanvas } from "../utils/index";
import { shaderFilter } from "../utils/shaderFilter";
import { defineFilter, type FilterOptionValues } from "./types";
const range = (low: number, high: number, value: number, desc: string, step = 1) => ({
  type: RANGE,
  range: [low, high],
  default: value,
  step,
  desc,
});

function trail(name: string, description: string, flow: boolean) {
  const brush =
    "vec3 old=past(p,1);return fade(mix(mix(c,old,u_retention*0.01),c,motion*0.48),old,c);";
  const filter = shaderFilter({
    name,
    description,
    optionTypes: {
      ...(flow
        ? {
            mode: {
              type: ENUM,
              default: "flow",
              options: [
                { name: "Optical flow", value: "flow" },
                { name: "Motion Brush", value: "brush" },
              ],
              desc: "Carry trails with motion or paint moving edges in place",
            },
          }
        : {}),
      retention: range(0, 100, flow ? 88 : 98, "How much paint survives each frame"),
      sensitivity: range(1, 100, 55, "Higher values pick up smaller changes"),
      ...(flow
        ? {
            travel: {
              ...range(0, 4, 1.4, "Carry trails along the estimated motion", 0.1),
              visibleWhen: (o: FilterOptionValues) => o.mode !== "brush",
            },
          }
        : {}),
    },
    table(input, options) {
      const { width, height } = input;
      const before = options._prevInput as Uint8ClampedArray | undefined;
      const paint = options._prevOutput as Uint8ClampedArray | undefined;
      const size = width * height * 4;
      if (before?.length !== size || paint?.length !== size)
        return { width: 1, height: 1, data: new Uint8Array(4) };
      const data = new Uint8Array(size * 2);
      data.set(before);
      data.set(paint, size);
      return { width, height: height * 2, data };
    },
    shader: `
vec3 past(vec2 p,int layer){
 ivec2 t=ivec2(clamp(p,vec2(0),u_res-1.0));
 return texelFetch(u_flow,t+ivec2(0,int(u_res.y)*layer),0).rgb;
}
// Rounding to bytes would leave the last levels of a trail forever. Move those by one.
vec3 fade(vec3 next,vec3 old,vec3 goal){
 if(u_retention>=100.0)return next;
 vec3 stuck=step(abs(next-old),vec3(0.5/255.0))*step(vec3(0.75/255.0),abs(goal-old));
 return mix(next,old+sign(goal-old)/255.0,stuck);
}
vec3 shade(vec2 p){
 // Use the exact pixel center before displacing a nearest history tap.
 p=floor(p)+0.5;
 vec3 c=src(p);
 if(textureSize(u_flow,0).y==1)return c;
 float delta=length(c-past(p,0));
 float low=0.002+(100.0-u_sensitivity)*0.002;
 float motion=smoothstep(low,low+0.12,delta);
 ${
   flow
     ? `
 if(u_mode>0.5){${brush}}
 // Solve the two-dimensional brightness constraint in a 3x3 window.
 mat2 structure=mat2(0.002);
 vec2 rhs=vec2(0);
 for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){
 vec2 q=p+vec2(x,y)*2.0;
 vec2 g=vec2(lum(src(q+vec2(1,0)))-lum(src(q-vec2(1,0))),lum(src(q+vec2(0,1)))-lum(src(q-vec2(0,1))))*0.5;
 structure+=outerProduct(g,g);
 rhs+=g*(lum(past(q,0))-lum(src(q)));
 }
 vec2 v=clamp(inverse(structure)*rhs,vec2(-5),vec2(5));
 vec3 trail=past(p-v*u_travel*motion,1);
 return fade(mix(c,trail,u_retention*0.01*(1.0-0.3*motion)),trail,c);
 `
     : brush
 }
}`,
  });
  return defineFilter({
    ...filter,
    history: { prevInput: true, prevOutput: true },
    temporal: true,
  });
}
export const opticalTrails = trail(
  "Optical Flow Trails",
  "Carry fading color along the motion between frames",
  true,
);
export const motionBrush = trail(
  "Motion Brush",
  "Paint moving subjects over the last frame",
  false,
);

const sandOptions = {
  threshold: range(0, 255, 90, "Pixels darker than this become empty space"),
  steps: range(1, 12, 3, "Gravity steps per frame"),
  direction: {
    type: ENUM,
    options: [
      { name: "Down", value: "down" },
      { name: "Up", value: "up" },
    ],
    default: "down",
    desc: "Direction of gravity",
  },
};
const sandDefaults = { threshold: 90, steps: 3, direction: "down" };
export const fallingSand = defineFilter({
  name: "Falling Sand",
  temporal: true,
  autoAnimate: true,
  autoAnimateFps: 24,
  history: { prevOutput: true },
  noGL: "Moving grains reserve empty neighbors in scan order",
  optionTypes: sandOptions,
  defaults: sandDefaults,
  options: sandDefaults,
  func(input, o: FilterOptionValues = sandDefaults) {
    const source = input.getContext("2d");
    if (!source) return input;
    const output = cloneCanvas(input, false),
      ctx = output.getContext("2d")!,
      { width: w, height: h } = output;
    const frame = source.getImageData(0, 0, w, h),
      d = frame.data;
    const old = o._prevOutput as Uint8ClampedArray | undefined;
    if (old?.length === d.length) d.set(old);
    const packed = new Uint32Array(d.buffer, d.byteOffset, d.length / 4),
      filled = new Uint8Array(packed.length);
    for (let k = 0; k < filled.length; k++)
      filled[k] = Number(
        d[k * 4 + 3] > 0 &&
          d[k * 4] + 2 * d[k * 4 + 1] + d[k * 4 + 2] >= 4 * Number(o.threshold ?? 90),
      );
    const down = o.direction !== "up",
      dy = down ? w : -w;
    for (let s = 0; s < Math.min(12, Number(o.steps ?? 3)); s++) {
      const dir = (Number(o._frameIndex ?? 0) + s) % 2 ? 1 : -1;
      for (let y = down ? h - 2 : 1; y >= 0 && y < h; y += down ? -1 : 1)
        for (let x = dir === 1 ? 0 : w - 1; x >= 0 && x < w; x += dir) {
          const i = y * w + x;
          if (!filled[i]) continue;
          let j = i + dy;
          if (filled[j]) {
            const side = (Math.imul(i + 31 * s, 2654435761) < 0 ? 1 : -1) * dir;
            if (x + side >= 0 && x + side < w && !filled[j + side]) j += side;
            else if (x - side >= 0 && x - side < w && !filled[j - side]) j -= side;
            else continue;
          }
          const temp = packed[i];
          packed[i] = packed[j];
          packed[j] = temp;
          filled[i] = 0;
          filled[j] = 1;
        }
    }
    ctx.putImageData(frame, 0, 0);
    return output;
  },
});

type Slice = {
  frame: number;
  previous: ImageData[];
  captured: boolean;
  beat: number;
  size: string;
  frames: ImageData[];
  last: number;
};
const slices = createEntryState<Slice>(() => ({
  frame: -1,
  previous: [],
  captured: false,
  beat: -1,
  size: "",
  frames: [],
  last: -1,
}));
const beatOptions = {
  bpm: { ...range(30, 240, 120, "Fallback tempo when no show clock is running"), rate: true },
  divisions: range(1, 8, 2, "Slices per beat"),
  pattern: {
    type: ENUM,
    options: [
      { name: "Repeat", value: "repeat" },
      { name: "Backwards", value: "reverse" },
      { name: "Shuffle", value: "shuffle" },
    ],
    default: "repeat",
    desc: "Replay pieces of the previous beat",
  },
};
const beatDefaults = { bpm: 120, divisions: 2, pattern: "repeat" };
// Share the beat clock and frame selection. A delayed renderer comparison
// may read the completed beat, but only a successful frame records a slot.
export function beatTurn(
  width: number,
  height: number,
  o: FilterOptionValues,
  hasInput: boolean,
  trial = false,
) {
  const state = slices(o),
    frame = Number(o._frameIndex ?? 0);
  const size = width + "x" + height;
  const t = Number(
    o._beats ?? (Number(o._playbackTime ?? o._mediaTime ?? frame / 30) * Number(o.bpm ?? 120)) / 60,
  );
  const beat = Math.floor(t),
    phase = t - beat;
  // Two independent beats share 48 MiB. For large frames, sample a
  // smaller history so that even a 4K source can play back eight slices.
  const pixelsPerBeat = (48 * 1024 * 1024) / 8;
  const scale = Math.min(1, Math.sqrt(pixelsPerBeat / (8 * width * height)));
  const sw = Math.max(1, Math.floor(width * scale)),
    sh = Math.max(1, Math.floor(height * scale));
  const slots = Math.min(48, Math.floor(pixelsPerBeat / (sw * sh)));
  const replay = trial && frame === state.frame && size === state.size && t === state.last;
  const restart =
    !replay &&
    (!hasInput ||
      frame <= state.frame ||
      size !== state.size ||
      t < state.last ||
      beat > state.beat + 1);
  const previous = restart ? [] : beat === state.beat ? state.previous : state.frames;
  const frames = restart || beat !== state.beat ? [] : state.frames;
  const n = Math.max(1, Math.min(8, Number(o.divisions ?? 2)));
  const slot = Math.min(slots - 1, Math.floor(phase * slots));
  const piece = Math.floor(phase * n);
  // Read only the completed beat. Hold a sample across gaps at low frame rates.
  const at =
    o.pattern === "reverse"
      ? 1 - phase
      : o.pattern === "shuffle"
        ? (((n - 1 - piece + beat) % n) + phase * n - piece) / n
        : (phase * n - piece) / n;
  const reverse = o.pattern === "reverse";
  let read = Math.min(slots - 1, reverse ? Math.ceil(at * slots) - 1 : Math.floor(at * slots));
  while (read >= 0 && !previous[read]) read--;
  const prior = previous[read] ?? previous.find(Boolean);
  const capture = replay ? state.captured : !frames[slot];
  return {
    prior,
    scaled: scale !== 1,
    sw,
    sh,
    capture,
    commit(current?: ImageData) {
      if (trial) return;
      if (current && capture) frames[slot] = current;
      Object.assign(state, { size, frame, beat, last: t, previous, frames, captured: capture });
    },
  };
}

export const beatSlicer = defineFilter({
  name: "Beat Slicer",
  temporal: true,
  noGL: "Chronological sample buffer and frame selection",
  history: { prevInput: true },
  optionTypes: beatOptions,
  defaults: beatDefaults,
  options: beatDefaults,
  func(input, o: FilterOptionValues = beatDefaults) {
    const source = input.getContext("2d");
    if (!source) return input;
    const { width, height } = input;
    const turn = beatTurn(width, height, o, !!o._prevInput);
    const { prior, scaled, sw, sh, capture } = turn;
    let current: ImageData | undefined;
    const result = prior ? cloneCanvas(input, false) : input,
      ctx = result.getContext("2d")!;
    if (!scaled) {
      if (capture) current = source.getImageData(0, 0, width, height);
      if (prior) ctx.putImageData(prior, 0, 0);
    } else {
      const small = takePooledCanvas(sw, sh);
      try {
        // This surface is read back on each captured slot. A CPU canvas
        // keeps the same sampling precision from the first beat onward.
        const sample = small.getContext("2d", { willReadFrequently: true })!;
        if (capture) {
          sample.drawImage(input, 0, 0, sw, sh);
          current = sample.getImageData(0, 0, sw, sh);
        }
        if (prior) {
          sample.putImageData(prior, 0, 0);
          ctx.drawImage(small, 0, 0, width, height);
        }
      } finally {
        releasePooledCanvas(small);
      }
    }
    turn.commit(current);
    return result;
  },
});
