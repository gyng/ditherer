// @vitest-environment node
import { unzlibSync } from "fflate";
import { describe, expect, it } from "vitest";
import { createAnimatedPng } from "components/SaveAs/export/animatedPng";
import { createGifFrames } from "components/SaveAs/export/gifFrames";

/** Frames of one pixel, `fps` a second, each a different color. */
const frameTimes = (count: number, fps: number) =>
  Array.from({ length: count }, (_, index) => {
    const at = Math.round((index * 1e6) / fps);
    return { index, at, length: Math.round(((index + 1) * 1e6) / fps) - at };
  });
const pixel = (value: number) => new Uint8ClampedArray([value, value, value, 255]);

describe("createGifFrames", () => {
  const collect = (count: number, fps: number) => {
    const gif = createGifFrames();
    for (const { index, at, length } of frameTimes(count, fps))
      gif.addPixels({ data: pixel(index), width: 1, height: 1 }, at, length);
    const { frames, leftOut } = gif.finish();
    const delays = frames.map(({ delay }) => delay!);
    return { delays, leftOut, total: delays.reduce((sum, delay) => sum + delay, 0) };
  };

  it("keeps the length of the video, although GIF times are coarse", () => {
    const { delays, leftOut, total } = collect(90, 30);
    expect(delays).toHaveLength(90);
    expect(delays.slice(0, 3)).toEqual([30, 40, 30]);
    expect([leftOut, total]).toEqual([0, 3000]);
  });

  it("leaves out frames too short for a GIF, and says how many", () => {
    const { delays, leftOut, total } = collect(120, 60);
    expect(Math.min(...delays)).toBeGreaterThanOrEqual(20);
    expect(delays.length + leftOut).toBe(120);
    expect(total).toBe(2000);
  });
});

describe("createAnimatedPng", () => {
  const read = async (blob: Blob) => {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const view = new DataView(bytes.buffer);
    const chunks: { type: string; data: DataView; bytes: Uint8Array }[] = [];
    for (let at = 8; at < bytes.length;) {
      const length = view.getUint32(at);
      const data = bytes.slice(at + 8, at + 8 + length);
      const type = String.fromCharCode(...bytes.slice(at + 4, at + 8));
      chunks.push({ type, bytes: data, data: new DataView(data.buffer) });
      at += length + 12;
    }
    return chunks;
  };

  it("stores every frame with its exact color and a time that never drifts", async () => {
    const png = createAnimatedPng(1, 1);
    for (const { index, at, length } of frameTimes(90, 30000 / 1001))
      png.addPixels(pixel(index), at, length);
    const chunks = await read(png.finish());

    expect(chunks.map(({ type }) => type).slice(0, 5)).toEqual([
      "IHDR",
      "acTL",
      "fcTL",
      "IDAT",
      "fcTL",
    ]);
    expect(chunks[1].data.getUint32(0)).toBe(90);
    const controls = chunks.filter(({ type }) => type === "fcTL");
    const ticks = controls.map(({ data }) => data.getUint16(20));
    expect(controls[0].data.getUint16(22)).toBe(10_000);
    expect(ticks.reduce((sum, value) => sum + value, 0)).toBe(30_030);

    // Decoders reject a file whose frames are numbered out of order.
    const numbers = chunks
      .filter(({ type }) => type === "fcTL" || type === "fdAT")
      .map(({ data }) => data.getUint32(0));
    expect(numbers).toEqual(numbers.map((_, index) => index));
    const last = chunks[chunks.length - 2];
    expect([...unzlibSync(last.bytes.slice(4))]).toEqual([2, 89, 89, 89, 255]);
  });

  it("stores a picture that does not change as one longer frame", async () => {
    const png = createAnimatedPng(1, 1);
    for (const { index, at, length } of frameTimes(4, 10))
      png.addPixels(pixel(index < 3 ? 7 : 8), at, length);
    const controls = (await read(png.finish())).filter(({ type }) => type === "fcTL");
    expect(controls.map(({ data }) => data.getUint16(20))).toEqual([3000, 1000]);
  });

  it("keeps the length of a frame that is held for a minute", async () => {
    const png = createAnimatedPng(1, 1);
    png.addPixels(pixel(1), 0, 60e6);
    png.addPixels(pixel(2), 60e6, 1e6);
    const [first] = (await read(png.finish())).filter(({ type }) => type === "fcTL");
    expect(first.data.getUint16(20) / first.data.getUint16(22)).toBe(60);
  });
});
