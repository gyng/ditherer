// @vitest-environment node
import { expect, it } from "vitest";
import { deepPng } from "components/SaveAs/export/deepPng";
import { unzlibSync } from "fflate";
it.each([false, true])("encodes 16-bit RGB and linear coverage, PQ %s", async (hdr) => {
  const bytes = Buffer.from(
    await deepPng(new Float32Array([1, 1, 1, 0.5]), 1, 1, hdr).arrayBuffer(),
  );
  expect(bytes[24]).toBe(16);
  const p = bytes.indexOf("IDAT");
  const row = Buffer.from(unzlibSync(bytes.subarray(p + 4, p + 4 + bytes.readUInt32BE(p - 4))));
  expect(row.readUInt16BE(7)).toBe(32768);
  if (hdr) {
    const t = (row.readUInt16BE(1) / 65535) ** (32 / 2523);
    const nits = 10000 * ((t - 0.8359375) / (18.8515625 - 18.6875 * t)) ** (16384 / 2610);
    expect(nits).toBeCloseTo(203, 1);
  } else expect(row.readUInt16BE(1)).toBe(65535);
  if (hdr) expect(bytes.includes(Buffer.from([9, 16, 0, 1]))).toBe(true);
});
