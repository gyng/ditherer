// @vitest-environment node
import { expect, it } from "vitest";
import { filterIndex } from "../../packages/ditherer-filters/src/filters";
import { heldKeyframe } from "../../packages/ditherer-filters/src/filters/keyframeSmear";
import { freezeBlocks } from "../../packages/ditherer-filters/src/filters/freezeFrameGlitch";
import { bitplaneBurst } from "../../packages/ditherer-filters/src/filters/bitplaneDropout";
import { bindVideo, videoPass } from "../../packages/ditherer-filters/src/gpu/video";
import type { WorkerFilterRequest } from "../../packages/ditherer-filters/src/workers/types";

const side = 8;
const slot = 9;
const pixels = (red: number) => {
  const bytes = new Uint8Array(side * side * 4).fill(255);
  for (let i = 0; i < bytes.length; i += 4) bytes[i] = red;
  return bytes.buffer;
};

// Use the compute bindings without a device. A deferred comparison can arrive
// on the same frame as the canvas renderer, or after an entry is replaced.
function gpu(filterName: string, id: string, frameIndex: number, trial: boolean, settings = {}) {
  const options = { ...filterIndex[filterName].defaults, ...settings, _chainEntryId: "stale" };
  const req: WorkerFilterRequest = {
    chain: [{ id, filterName, displayName: filterName, place: slot, options }],
    width: side,
    height: side,
    imageData: pixels(190),
    frameIndex,
    degaussFrame: -1,
    isAnimating: true,
    hasVideoInput: true,
    stepOutputs: false,
    webglAcceleration: true,
    wasmAcceleration: true,
    linearize: false,
    convertGrayscale: false,
    prevInputs: {},
    prevOutputs: {},
    emaMaps: {},
  };
  const stage = videoPass(req, 0, options)!;
  const finish = bindVideo(req, [stage], trial)!;
  return { stage, complete: () => finish([]) };
}

it("never smears a replaced entry's keyframe, including after a discarded comparison", () => {
  const canvas = (id: string, frame: number) => heldKeyframe(side, side, 8, 1, frame, slot, id);
  const name = "Keyframe Smear";
  canvas("old", 3).commit(pixels(30), true);
  expect(gpu(name, "old", 4, true).stage.uploads?.[0]).toEqual(pixels(30));
  const abandoned = gpu(name, "new", 4, true);
  expect(abandoned.stage.uploads).toBeUndefined();
  abandoned.complete();
  expect(canvas("old", 4).image).toEqual(pixels(30));
  gpu(name, "new", 4, false).complete();
  gpu(name, "old", 3, true).complete();
  expect(canvas("new", 5).image).toEqual(pixels(190));
  expect(canvas("old", 5).image).toBeUndefined();
});

it.each(["Freeze Frame Glitch", "Bitplane Dropout"])(
  "keeps %s damage with its entry across renderer changes",
  (name) => {
    const freeze = name === "Freeze Frame Glitch";
    const settings = (start: boolean) =>
      freeze
        ? { blockSize: side, freezeChance: start ? 0.5 : 0, thawRate: 0.01 }
        : { targetBits: 255, burstChance: start ? 1 : 0, burstLength: 6, recoverRate: 0 };
    const canvas = (id: string, frame: number, start = false) => {
      const opts = {
        ...settings(start),
        _frameIndex: frame,
        _chainIndex: slot,
        _chainEntryId: id,
        _isAnimating: true,
      };
      if (freeze) {
        const blocks = freezeBlocks(side, side, opts, frame, slot);
        return { active: !!blocks.cells[0], commit: blocks.commit };
      }
      const burst = bitplaneBurst(opts);
      return { active: !!burst.mask, commit: burst.commit };
    };
    const active = (run: ReturnType<typeof gpu>) => !!run.stage.passes[0].args[freeze ? 3 : 0];
    // Seeded frame 3 freezes the first block. Subsequent frames start no new damage.
    const old = canvas("old", 3, true);
    expect(old.active).toBe(true);
    old.commit();
    expect(active(gpu(name, "old", 3, true, settings(false)))).toBe(true);
    const discarded = gpu(name, "new", 3, true, settings(false));
    expect(active(discarded)).toBe(false);
    discarded.complete();
    expect(canvas("old", 4).active).toBe(true);
    expect(active(gpu(name, "new", 4, false, settings(false)))).toBe(false);
    expect(canvas("old", 4).active).toBe(true);
    gpu(name, "new", 3, false, settings(true)).complete();
    gpu(name, "old", 3, true, settings(false)).complete();
    expect(canvas("new", 4).active).toBe(true);
    expect(canvas("old", 4).active).toBe(false);
  },
);
