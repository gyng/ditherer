// @vitest-environment node
import { describe, expect, it } from "vitest";
// Another project's reader, so that a mistake here cannot cancel out.
import { decodeFrames } from "modern-gif";
import { encodeGif } from "components/SaveAs/export/animatedGif";

type Rgba = [number, number, number, number];
const WHITE: Rgba = [255, 255, 255, 255];
const RED: Rgba = [255, 0, 0, 255];
const NONE: Rgba = [0, 0, 0, 0];
const frame = (width: number, height: number, color: (x: number, y: number) => Rgba) => ({
  width,
  height,
  delay: 100,
  data: Uint8ClampedArray.from(
    Array.from({ length: width * height }, (_, at) =>
      color(at % width, Math.floor(at / width)),
    ).flat(),
  ),
});
const read = async (frames: ReturnType<typeof frame>[]) => {
  const bytes = new Uint8Array(
    await new Blob((await encodeGif(frames)) as BlobPart[]).arrayBuffer(),
  );
  return { bytes, shown: decodeFrames(bytes) };
};
const expectSame = async (frames: ReturnType<typeof frame>[]) => {
  const { shown } = await read(frames);
  expect(shown.map(({ delay }) => delay)).toEqual(frames.map(({ delay }) => delay));
  shown.forEach(({ data }, index) =>
    expect(Buffer.from(data).equals(Buffer.from(frames[index].data)), `frame ${index}`).toBe(true),
  );
};

describe("animated GIF", () => {
  it("keeps a change of a single pixel, wherever it is", async () => {
    const places = [0, 3, 7].flatMap((x) => [0, 4, 8].map((y) => [x, y]));
    await expectSame([
      frame(8, 9, () => WHITE),
      ...places.map(([left, top]) =>
        frame(8, 9, (x, y) => (x === left && y === top ? RED : WHITE)),
      ),
    ]);
  });

  it("keeps up to 255 colors exactly, through every code length", async () => {
    let seed = 7;
    const chance = () => (seed = (seed * 48271) % 2147483647);
    const noise = () =>
      frame(160, 120, () => {
        const shade = chance() % 255;
        return [shade, 255 - shade, shade >> 1, 255];
      });
    await expectSame([noise(), noise()]);
    // Few enough colors to end at many different lengths of code.
    for (let width = 1; width < 40; width += 1)
      await expectSame([frame(width, 13, (x, y) => ((x * y) % 3 ? WHITE : RED))]);
  });

  it("clears what is see-through in the next frame", async () => {
    await expectSame([
      frame(6, 6, (x) => (x < 3 ? RED : NONE)),
      frame(6, 6, (x) => (x < 3 ? NONE : WHITE)),
    ]);
  });

  it("comes close to more colors than fit", async () => {
    const many = frame(64, 64, (x, y) => [x * 4, y * 4, 128, 255]);
    const { shown } = await read([many]);
    const off = shown[0].data.reduce((sum, value, at) => sum + Math.abs(value - many.data[at]), 0);
    expect(off / many.data.length).toBeLessThan(6);
  });

  it("holds only what changed", async () => {
    const still = (red: number) =>
      frame(200, 200, (x, y) => (x === red ? RED : [(x * y) % 200, 0, 0, 255]));
    const one = (await read([still(5)])).bytes.length;
    expect((await read([still(5), still(5), still(5)])).bytes.length).toBeLessThan(one + 100);
  });
});
