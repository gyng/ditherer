// @vitest-environment node
import { describe, expect, it } from "vitest";
import { createRestartCheck } from "../../packages/ditherer-filters/src/utils/simulation";

const picture = (value: number) => () => new Uint8ClampedArray(16 * 16 * 4).fill(value);

describe("simulation restart check", () => {
  it("restarts for a new size, for frames that start over and for another still picture", () => {
    const check = createRestartCheck();
    expect(check({ _frameIndex: 0 }, 16, 16, picture(10))).toBe(true);
    expect(check({ _frameIndex: 1 }, 16, 16, picture(10))).toBe(false);
    expect(check({ _frameIndex: 2 }, 16, 16, picture(200))).toBe(true);
    expect(check({ _frameIndex: 3 }, 32, 8, picture(200))).toBe(true);
    expect(check({ _frameIndex: 0 }, 32, 8, picture(200))).toBe(true);
  });

  it("goes on while a video or an animation changes the picture", () => {
    const check = createRestartCheck();
    check({ _frameIndex: 0, _hasVideoInput: true }, 16, 16, picture(10));
    expect(check({ _frameIndex: 1, _hasVideoInput: true }, 16, 16, picture(200))).toBe(false);
    expect(check({ _frameIndex: 2, _isAnimating: true }, 16, 16, picture(90))).toBe(false);
  });

  it("follows two entries of one chain separately", () => {
    const check = createRestartCheck();
    for (const _chainIndex of [0, 1]) {
      expect(check({ _chainIndex, _frameIndex: 0 }, 16, 16, picture(10))).toBe(true);
    }
    for (const _chainIndex of [0, 1]) {
      expect(check({ _chainIndex, _frameIndex: 1 }, 16, 16, picture(10))).toBe(false);
    }
  });
});
