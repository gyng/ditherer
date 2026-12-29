// @vitest-environment node
import { it, expect } from "vitest";
import { chart, inspectColors, printChart } from "utils/pattern";
const picture = { width: 41, height: 1, data: new Uint8ClampedArray(41 * 4) };
picture.data.set([255, 0, 0, 255, 0, 0, 255, 255, 255, 0, 0, 255]);
it("counts visible colors and flags pixels outside the chosen palette", () => {
  const stats = inspectColors(picture, [[255, 0, 0]]);
  expect(stats.visible).toBe(3);
  expect(stats.outside).toBe(1);
  expect(stats.rows[0].count).toBe(2);
});
it("keeps gaps and uses one key across sheets", () => {
  const pattern = chart(picture, 8);
  expect(pattern.key.length).toBe(2);
  expect(pattern.cells[0]).toBe(pattern.cells[2]);
  expect(pattern.cells[40]).toBe("");
  expect(printChart(pattern, "Stitches").match(/<table/g)).toHaveLength(2);
});
it("counts channel endpoints once per visible pixel and bins luminance", () => {
  const report = inspectColors(picture);
  expect([report.low, report.high]).toEqual([3, 3]);
  expect(report.histogram.reduce((a, b) => a + b)).toBe(3);
  expect(report.histogram[6]).toBe(2);
});
