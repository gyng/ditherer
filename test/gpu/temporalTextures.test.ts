// @vitest-environment node
import { describe, expect, it } from "vitest";
import { textureFrame } from "../../packages/ditherer-filters/src/utils/temporalTextures";

const next = (frame: number, index = 0, levels = 5, width = 1, trial = false) =>
  textureFrame(
    "poster",
    width,
    1,
    { _chainIndex: index, _frameIndex: frame },
    String(levels),
    trial,
  );
const bytes = (value: number) => new Uint8Array([value, 0, 0, 255]).buffer;
describe("per-entry state textures", () => {
  it("keeps a comparison of another entry from inheriting or replacing the current image", () => {
    const frame = (n: number, entry: string, trial = false) =>
      textureFrame(
        "ink",
        1,
        1,
        { _frameIndex: n, _chainIndex: 52, _chainEntryId: entry },
        "",
        trial,
      );
    frame(3, "first").commit(bytes(60));
    const replacement = frame(4, "second", true);
    expect(replacement.previous).toBeUndefined();
    replacement.commit(bytes(180));
    expect(frame(4, "first").previous).toEqual(bytes(60));
    frame(4, "second").commit(bytes(130));
    expect(frame(5, "second").previous).toEqual(bytes(130));
    expect(frame(5, "first").previous).toBeUndefined();
  });

  it("holds the previous color across a repeat and discarded trial", () => {
    next(1).commit(bytes(10));
    const frame = next(2);
    expect(frame.previous).toEqual(bytes(10));
    frame.commit(bytes(20));
    const trial = next(2, 0, 5, 1, true);
    expect(trial.previous).toEqual(bytes(10));
    trial.commit(bytes(90));
    expect(next(3).previous).toEqual(bytes(20));
    const repeated = next(2);
    expect(repeated.previous).toEqual(bytes(10));
    repeated.commit(bytes(23));
    expect(next(4).previous).toEqual(bytes(23));
  });
  it("starts fresh after a backward seek, level change or resize", () => {
    next(20, 5).commit(bytes(7));
    for (const frame of [next(17, 5), next(21, 6), next(21, 5, 8), next(21, 5, 5, 2)]) {
      expect(frame.previous).toBeUndefined();
    }
    const restarted = next(0, 5);
    restarted.commit(bytes(9));
    expect(next(0, 5).previous).toBeUndefined();
    expect(next(1, 5).previous).toEqual(bytes(9));
  });
});
