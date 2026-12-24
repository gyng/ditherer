// @vitest-environment node
import { describe, it, expect } from "vitest";
import { IMAGE_FORMATS, CAPTURE_MODES, EXPORT_RANGES } from "components/SaveAs/constants";

// These constants wire directly into saved-state + URL sharing — a rename or
// reordering here would silently invalidate older saved chains. Guard the
// value keys (not labels) so translation tweaks don't break the tests.

describe("SaveAs constants", () => {
  it("exposes the three still-image formats in stable order", () => {
    expect(IMAGE_FORMATS.map((o) => o.value)).toEqual(["png", "jpeg", "webp"]);
  });

  it("offers every frame first", () => {
    expect(CAPTURE_MODES.map((o) => o.value)).toEqual(["offline", "realtime"]);
  });

  it("keeps the reliable-scope option keys wired to the orchestrator", () => {
    expect(EXPORT_RANGES.map((o) => o.value)).toEqual(["loop", "range"]);
  });
});
