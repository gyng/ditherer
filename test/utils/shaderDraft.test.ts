// @vitest-environment node
import { expect, it } from "vitest";
import { inspectDraft } from "utils/shaderDraft";
it("checks drafts without compiling or granting approval", () => {
  expect(() => inspectDraft("// vec3 shade(vec2 p)")).toThrow();
  expect(() => inspectDraft("vec3 shade(vec2 p){while(true){} return src(p);}")).toThrow(/loops/);
  expect(inspectDraft("// knob1: Ripple\nvec3 shade(vec2 p){return src(p);}").labels.knob1).toBe(
    "Ripple",
  );
});
