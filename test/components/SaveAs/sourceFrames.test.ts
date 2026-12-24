// @vitest-environment node
import { expect, it } from "vitest";
import { parseFrameRate } from "components/SaveAs/export/sourceFrames";

it("reads frame rates as files write them", () => {
  expect(parseFrameRate("30000/1001")).toBeCloseTo(29.97, 2);
  expect(parseFrameRate("25")).toBe(25);
  for (const unknown of ["0/0", "", undefined]) expect(parseFrameRate(unknown)).toBeNull();
});
