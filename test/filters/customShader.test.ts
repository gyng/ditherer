// @vitest-environment node
import { it, expect } from "vitest";
import { fragment, knobLabels, shaderError, examples } from "filters/customShader";
import { blockedCode } from "@gyng/ditherer-filters";
it("keeps knob identities stable and rejects expensive or ambiguous input before compilation", () => {
  expect(knobLabels("// knob1: Warp amount\n// tint: Sky\n// x: No")).toEqual({
    knob1: "Warp amount",
    tint: "Sky",
  });
  expect(() => fragment("\nwhile(true){}")).toThrow(/line 2/i);
  expect(() => fragment("#define A 1")).toThrow(/line 1/i);
  expect(() => fragment("x".repeat(16385))).toThrow();
  expect(
    shaderError(new Error("shader compile failed: ERROR: 0:7: syntax error\n--- src ---\nsecret")),
  ).toMatch(/line 7.*syntax error/i);
  expect(fragment("void mainImage(out vec4 c, in vec2 p){ c=vec4(iTime); }")).toContain(
    "mainImage(",
  );
  for (const shader of Object.values(examples)) {
    expect(blockedCode({ name: "Custom shader", options: { shader } })).toBeNull();
    expect(blockedCode({ name: "Custom shader", options: { shader: shader + " " } })).toBeTruthy();
  }
});

it("keeps strobes on the selected beat grid while spacing both edges under the limit", async () => {
  const { strobePeriod } = await import("utils/shaderInputs");
  expect(strobePeriod(1, 120, 3)).toBe(2);
  expect(strobePeriod(4, 120, 3)).toBe(4);
  expect(strobePeriod(1, 120, 8)).toBe(1);
  expect(strobePeriod(0.5, 180, 3)).toBe(2);
});

it("maps the hue of each color as a numeric range and keeps grays neutral", async () => {
  const { rotateTint } = await import("filters/customShader");
  expect(rotateTint([255, 0, 0, 255], 120)).toEqual([0, 255, 0, 255]);
  expect(rotateTint([255, 0, 0, 255], -120)).toEqual([0, 0, 255, 255]);
  expect(rotateTint([116, 116, 116, 255], 44)).toEqual([116, 116, 116, 255]);
  expect(() => fragment("// comment\rwhile(true){}")).toThrow(/Line 2/);
});
