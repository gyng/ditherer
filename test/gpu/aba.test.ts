// @vitest-environment node
import { describe, it, expect } from "vitest";
import { abaFrame, abaPhase } from "../../packages/ditherer-filters/src/utils/aba";

const draw = (frame: number, slot = 0, name = "ABA Bounce", trial = false) =>
  abaFrame(name, 1, 1, slot, frame, abaPhase(frame, 0), false, trial);
const pixel = (g: number) => new Uint8Array([0, g, 0, 255]).buffer;
describe("ABA cadence", () => {
  it("retains both sources for each entry independently", () => {
    draw(0).commit(pixel(21));
    draw(0, 1).commit(pixel(27));
    draw(1).commit(pixel(31));
    draw(1, 1).commit(pixel(37));
    const result = draw(2);
    expect(result.a).toEqual(pixel(21));
    expect(result.b).toEqual(pixel(31));
    expect(draw(2, 1).a).toEqual(pixel(27));
    expect(draw(2, 1).b).toEqual(pixel(37));
  });
  it("ignores a rejected capture and does not blend another triplet after a seek", () => {
    draw(6, 3).commit(pixel(41));
    draw(7, 3).commit(pixel(61));
    draw(9, 3, "ABA Bounce", true).commit(pixel(81));
    expect(draw(8, 3).a).toEqual(pixel(41));
    expect(draw(2, 3).a).toBeUndefined();
  });
  it("waits for both beats before a rebound", () => {
    const first = draw(1, 4, "ABA Rebound");
    first.commit(pixel(10));
    expect(draw(2, 4, "ABA Rebound").render).toBe(false);
    draw(3, 4, "ABA Rebound").commit(pixel(21));
    expect(draw(5, 4, "ABA Rebound").render).toBe(true);
  });
});
