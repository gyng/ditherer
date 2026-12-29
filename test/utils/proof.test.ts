// @vitest-environment node
import { expect, it } from "vitest";
import { proofPixels, exactPng } from "utils/proof";
import { unzlibSync } from "fflate";
it("encodes exact inks even for translucent pixels", async () => {
  const pixels = Uint8ClampedArray.of(10, 20, 40, 67, 240, 250, 245, 255, 13, 55, 123, 0);
  const inks = [
    [4, 15, 23],
    [255, 246, 235],
  ];
  proofPixels(pixels, inks);
  expect([...pixels]).toEqual([4, 15, 23, 67, 255, 246, 235, 255, 13, 55, 123, 0]);
  const png = new Uint8Array(await exactPng(pixels, 3, 1).arrayBuffer());
  const at = Buffer.from(png).indexOf("IDAT");
  expect([
    ...unzlibSync(png.slice(at + 4, at + 4 + new DataView(png.buffer).getUint32(at - 4))),
  ]).toEqual([2, ...pixels]);
});
it("simulates ink spread and keeps unprinted paper", () => {
  const p = Uint8ClampedArray.of(125, 125, 125, 255, 255, 255, 255, 255, 0, 0, 0, 0);
  proofPixels(p, undefined, 20);
  expect(p[0]).toBeLessThan(125);
  expect(p[4]).toBeGreaterThan(230);
  expect(p.slice(8)).toEqual(p.slice(4, 8));
});
