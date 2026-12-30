// @vitest-environment node
import { it, expect } from "vitest";
import {
  hilbertOrder,
  hilbertPoint,
  hilbertDistance,
} from "../../packages/ditherer-filters/src/utils/hilbertOrder";

it("locates real predecessors in a Hilbert scan, skipping padded cells on a rectangle", () => {
  expect([...hilbertOrder(3, 2)]).toEqual([0, 1, 4, 3, 5, 2]);
  for (const side of [2, 4, 16, 128]) {
    let last = 0;
    for (let d = 0; d < side * side; d++) {
      const at = hilbertPoint(d, side);
      const x = at % side,
        y = Math.floor(at / side);
      if (
        hilbertDistance(x, y, side) !== d ||
        (d && Math.abs((last % side) - x) + Math.abs(Math.floor(last / side) - y) !== 1)
      )
        throw Error(`Wrong Hilbert visit at ${d} / ${side * side}`);
      last = at;
    }
  }
});
