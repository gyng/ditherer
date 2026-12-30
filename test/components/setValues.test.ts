// @vitest-environment node
import { expect, it, vi } from "vitest";
import { setValues } from "components/ChainColumn/setValues";

const drag = (time: number | null) => {
  const actions = { chainSetKeys: vi.fn(), setFilterOption: vi.fn() };
  const entry = { id: "a", keys: { yaw: [{ t: 1, v: 5 }] } };
  setValues(actions as never, entry as never, { yaw: 0 }, { yaw: 30 }, time, 2);
  return actions;
};

it("sets a keyframe over a video, and the setting itself over a still", () => {
  const video = drag(3);
  expect(video.chainSetKeys).toHaveBeenCalledOnce();
  expect(video.setFilterOption).not.toHaveBeenCalled();
  const still = drag(null);
  expect(still.chainSetKeys).not.toHaveBeenCalled();
  expect(still.setFilterOption).toHaveBeenCalledWith("yaw", 30, 2);
});
