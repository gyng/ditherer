// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { restoreFromFilter } from "../../packages/ditherer-filters/src/utils/resolution";
import { getFilterHistory } from "filters/index";
import crtDegauss from "filters/crtDegauss";
import { degaussPass } from "../../packages/ditherer-filters/src/gpu/crtDegauss";

// A pulse is the only path that needs the shader. Distinguish an actual
// draw request from the unmodified picture without needing a GL context.
const pulse = vi.hoisted(() => ({}));
vi.mock("gl/index", async (original) => ({
  ...(await original<typeof import("gl/index")>()),
  getGLCtx: () => null,
  glUnavailableStub: () => pulse,
}));

const width = 12;
const pixels = (offset: number) =>
  Uint8ClampedArray.from({ length: width * width * 4 }, (_, i) =>
    i % 4 === 3 ? 255 : ((i >> 2) * 79 + offset * 79) & 255,
  );
const current = pixels(0);
const input = {
  width,
  height: width,
  getContext: () => ({ getImageData: () => ({ data: current }) }),
} as unknown as HTMLCanvasElement;

const render = (_frameIndex: number, options: Record<string, unknown> = {}) =>
  crtDegauss.func(input, {
    ...crtDegauss.defaults,
    duration: 12,
    _frameIndex,
    _isAnimating: true,
    _webglAcceleration: false,
    ...options,
  });

describe("CRT Degauss", () => {
  it("plans only active stamped manual frames and replays their original timing", () => {
    const plan = (_crtBurstFrame: number, frame: number, options = {}) =>
      degaussPass({ _chainIndex: 12, duration: 12, _crtBurstFrame, ...options }, 83, 57, frame);
    const first = plan(0, 0);
    const last = plan(3, 14);
    expect(first).not.toBeNull();
    expect(last).not.toBeNull();
    expect(plan(5, 5, crtDegauss.defaults)?.[0].args).toEqual(first![0].args);
    expect(last![0].args).not.toEqual(first![0].args);
    expect(plan(0, 11)?.[0].args).toEqual(last![0].args);
    expect(plan(0, 0)?.[0].args).toEqual(first![0].args);
    expect(plan(3, 15)).toBeNull();
    expect(plan(3, 2)).toBeNull();
    expect(plan(-1, 2)).toBeNull();
    expect(plan(0.5, 2)).toBeNull();
    expect(degaussPass(crtDegauss.defaults, 83, 57, 0)).toBeNull();
    for (const triggerMode of ["MOTION", "FLOW", "SCENE_CUT", "LUMA_SPIKE"])
      expect(plan(0, 0, { triggerMode })).toBeNull();
    expect(plan(0, 0, { palette: { options: { colors: [[0, 0, 0]] } } })).toBeNull();
    expect(plan(0, 0, { palette: { name: "nearest", options: { levels: 8 } } })).toBeNull();
  });

  it("leaves pending legacy and automatic pulses for the reference renderer to reconcile", () => {
    const slot = { _chainIndex: 13 };
    const stamped = { ...slot, _crtBurstFrame: 3 };
    const plan = () => degaussPass(stamped, width, width, 3);
    crtDegauss.optionTypes.degauss.action({ triggerBurst: vi.fn() }, input, null, slot);
    expect(plan()).toBeNull();
    expect(render(2, slot)).toBe(pulse);
    expect(plan()).toBeNull();
    expect(render(3, stamped)).toBe(pulse);
    expect(plan()).not.toBeNull();

    const motion = { ...slot, triggerMode: "MOTION", _prevInput: pixels(1) };
    expect(render(2, motion)).toBe(pulse);
    expect(plan()).toBeNull();
    expect(render(3, stamped)).toBe(pulse);
    expect(plan()).not.toBeNull();
  });

  it("requests only the history used by the selected trigger", () => {
    expect(getFilterHistory(crtDegauss)).toEqual({ prevInput: true, ema: true });
    expect(getFilterHistory(crtDegauss, {})).toEqual({});
    expect(getFilterHistory(crtDegauss, crtDegauss.defaults)).toEqual({});
    for (const triggerMode of ["MOTION", "FLOW"])
      expect(getFilterHistory(crtDegauss, { triggerMode })).toEqual({ prevInput: true });
    for (const triggerMode of ["SCENE_CUT", "LUMA_SPIKE"])
      expect(getFilterHistory(crtDegauss, { triggerMode })).toEqual({ ema: true });
  });

  it("sends the command to the renderer without arming another draw on this page", () => {
    const triggerCrtDegauss = vi.fn();
    const triggerBurst = vi.fn();
    crtDegauss.optionTypes.degauss.action({ triggerCrtDegauss, triggerBurst }, input, null, {
      duration: 33,
    });
    expect(triggerCrtDegauss).toHaveBeenCalledWith(input, 33);
    expect(triggerBurst).not.toHaveBeenCalled();
    expect(render(1)).toBe(input);
  });

  it("keeps full-size pixels behind an idle low-resolution CRT step", () => {
    const full = { width: width * 2, height: width * 2 } as HTMLCanvasElement;
    const result = render(9);
    expect(restoreFromFilter(result, input, full, {})).toBe(full);
  });

  it("replays a bounded pulse from its frame stamp, including frame zero and retriggers", () => {
    const frame = (_frameIndex: number, _crtBurstFrame: number) =>
      render(_frameIndex, { _crtBurstFrame });
    expect(frame(0, 0)).toBe(pulse);
    expect(frame(11, 0)).toBe(pulse);
    expect(frame(12, 0)).toBe(input);
    expect(frame(11, 0)).toBe(pulse);
    expect(frame(11, 0)).toBe(pulse);
    expect(frame(12, 10)).toBe(pulse);
    expect(frame(21, 10)).toBe(pulse);
    expect(frame(22, 10)).toBe(input);
    expect(frame(7, 10)).toBe(input);
    expect(frame(7, -1)).toBe(input);
    expect(render(8)).toBe(input);
  });

  it("keeps direct callers' legacy action, including a retrigger on a repeated frame", () => {
    const triggerBurst = vi.fn();
    const trigger = () =>
      crtDegauss.optionTypes.degauss.action({ triggerBurst }, input, null, { duration: 12 });
    trigger();
    expect(triggerBurst).toHaveBeenCalledWith(input, 12, 20);
    expect(render(0)).toBe(pulse);
    expect(render(8)).toBe(pulse);
    trigger();
    expect(render(8)).toBe(pulse);
    expect(render(18)).toBe(pulse);
    expect(render(20)).toBe(input);
  });

  it("isolates two automatic triggers and replays a frame without resetting its pulse", () => {
    const frame = (_chainIndex: number, index: number, _prevInput = current) =>
      render(index, { triggerMode: "MOTION", _chainIndex, _prevInput });
    expect(frame(1, 0, pixels(1))).toBe(pulse);
    expect(frame(2, 0)).toBe(input);
    expect(frame(1, 1)).toBe(pulse);
    expect(frame(1, 1)).toBe(pulse);
    expect(frame(2, 1, pixels(1))).toBe(pulse);
    expect(frame(1, 12)).toBe(input);
    expect(frame(2, 12)).toBe(pulse);
    expect(frame(2, 0)).toBe(input);
  });

  it("respects automatic cooldown, and clears a pulse on pause or a trigger change", () => {
    const motion = {
      triggerMode: "MOTION",
      _chainIndex: 3,
      _prevInput: pixels(1),
      cooldownFrames: 15,
    };
    expect(render(0, motion)).toBe(pulse);
    expect(render(12, motion)).toBe(input);
    expect(render(15, motion)).toBe(pulse);
    expect(render(16, { ...motion, _isAnimating: false })).toBe(input);
    expect(render(17, { ...motion, _prevInput: current })).toBe(input);
    expect(render(18, motion)).toBe(pulse);
    expect(render(19, { ...motion, triggerMode: "MANUAL" })).toBe(input);
    expect(render(20, { ...motion, _prevInput: current })).toBe(input);
  });

  it("times the automatic cooldown from the latest manual press", () => {
    const motion = {
      triggerMode: "MOTION",
      _chainIndex: 6,
      _prevInput: pixels(1),
      cooldownFrames: 20,
    };
    expect(render(10, { ...motion, _crtBurstFrame: 10 })).toBe(pulse);
    expect(render(15, { ...motion, _crtBurstFrame: 15 })).toBe(pulse);
    expect(render(26, { ...motion, _crtBurstFrame: 15 })).toBe(pulse);
    expect(render(27, motion)).toBe(input);
    expect(render(34, motion)).toBe(input);
    expect(render(35, motion)).toBe(pulse);
  });

  it("drops a pulse when another entry occupies the slot or its history is reset", () => {
    const motion = { triggerMode: "MOTION", _chainIndex: 7, _chainEntryId: "a" };
    expect(render(1, { ...motion, _prevInput: pixels(1) })).toBe(pulse);
    const replacement = { ...motion, _chainEntryId: "b" };
    expect(render(2, { ...replacement, _prevInput: current })).toBe(input);
    expect(render(3, { ...replacement, _prevInput: pixels(1) })).toBe(pulse);
    expect(render(4, replacement)).toBe(input);
    expect(render(5, { ...replacement, _prevInput: current })).toBe(input);
  });

  it("can use the captured input to check for motion without another canvas readback", () => {
    const frame = { width, height: width, getContext: () => null } as unknown as HTMLCanvasElement;
    expect(
      crtDegauss.func(frame, {
        ...crtDegauss.defaults,
        triggerMode: "MOTION",
        _chainIndex: 8,
        _isAnimating: true,
        _prevInput: pixels(1),
        _inputPixels: current,
      }),
    ).toBe(pulse);
  });

  it("triggers on a matched shift in flow and an increase in brightness over the average", () => {
    expect(render(0, { triggerMode: "FLOW", _chainIndex: 4, _prevInput: pixels(-2) })).toBe(pulse);
    for (const triggerMode of ["SCENE_CUT", "LUMA_SPIKE"]) {
      const options = { triggerMode, _chainIndex: 5 };
      expect(render(0, { ...options, _ema: new Float32Array(current) })).toBe(input);
      expect(render(1, { ...options, _ema: new Float32Array(current.length) })).toBe(pulse);
    }
  });
});
