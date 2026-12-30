// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mapResult } from "../../packages/ditherer-filters/src/gpu/device";

const FIREFOX = "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:162.0) Gecko/20100101 Firefox/162.0";
const CHROME =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/161.0.0.0 Safari/537.36";

// Finished work is only noticed on a later submission or after 100 ms.
function lazyDevice(outcome: "ok" | "lost" = "ok") {
  let settle = () => {};
  const submit = vi.fn(() => settle());
  const buffer = {
    mapAsync: () =>
      new Promise<void>((resolve, reject) => {
        settle = outcome === "ok" ? resolve : () => reject(Error("lost"));
        setTimeout(settle, 100);
      }),
  };
  return {
    submit,
    device: { queue: { submit } } as unknown as GPUDevice,
    buffer: buffer as unknown as GPUBuffer,
  };
}

describe("GPU readback", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("GPUMapMode", { READ: 1 });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("does not wait for Firefox's 100 ms poll", async () => {
    vi.stubGlobal("navigator", { userAgent: FIREFOX });
    const { device, buffer, submit } = lazyDevice();
    const done = vi.fn();
    void mapResult(device, buffer).then(done);
    await vi.advanceTimersByTimeAsync(10);
    expect(done).toHaveBeenCalled();
    const calls = submit.mock.calls.length;
    await vi.advanceTimersByTimeAsync(200);
    expect(submit).toHaveBeenCalledTimes(calls);
  });

  it("stops submitting when the read fails", async () => {
    vi.stubGlobal("navigator", { userAgent: FIREFOX });
    const { device, buffer, submit } = lazyDevice("lost");
    const failed = expect(mapResult(device, buffer)).rejects.toThrow("lost");
    await vi.advanceTimersByTimeAsync(10);
    await failed;
    const calls = submit.mock.calls.length;
    await vi.advanceTimersByTimeAsync(200);
    expect(submit).toHaveBeenCalledTimes(calls);
  });

  it("adds no submissions in other browsers", async () => {
    vi.stubGlobal("navigator", { userAgent: CHROME });
    const { device, buffer, submit } = lazyDevice();
    const read = mapResult(device, buffer);
    await vi.advanceTimersByTimeAsync(100);
    await read;
    expect(submit).not.toHaveBeenCalled();
  });
});
