// @vitest-environment node
import { expect, it } from "vitest";
import { bitplaneBurst } from "../../packages/ditherer-filters/src/filters/bitplaneDropout";
it("commits only accepted bursts, including a comparison on their last frame", () => {
  const burst = (frame: number, trial = false, chance = 0) =>
    bitplaneBurst(
      {
        targetBits: 255,
        burstChance: chance,
        burstLength: 2,
        recoverRate: 0,
        perChannel: true,
        _chainIndex: 32,
        _frameIndex: frame,
        _isAnimating: true,
      },
      trial,
    );
  const first = burst(0, false, 1);
  expect(first.mask).toBe(0xffffff);
  first.commit();
  burst(1, true).commit();
  const next = burst(1);
  expect(next.mask).toBe(0xffffff);
  next.commit();
  expect(burst(1, true).mask).toBe(0xffffff);
  expect(burst(2).mask).toBe(0);
  expect(burst(0).mask).toBe(0);
});
