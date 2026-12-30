// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import type { WorkerFilterRequest, WorkerFilterResult } from "@gyng/ditherer-filters/client";
import { VideoTransfers, sendWorkerFrame } from "context/videoTransfers";

describe("playback transfer selection", () => {
  it.each([
    [5, 2, true],
    [5, 5, false],
    [5, 4.9, false],
  ] as const)(
    "compares %s ms bytes with %s ms images after successful GPU frames",
    (pixels, bitmap, want) => {
      const policy = new VideoTransfers();
      const key = "1280x720";
      for (let i = 0; i < 12; i++) {
        expect(policy.next(key)).toBe(false);
        policy.record(key, false, false, false, 2);
      }
      let images = 0;
      for (let i = 0; i < 24; i++) {
        const image = policy.next(key);
        if (image) images++;
        policy.record(key, image, true, image, image ? (images === 1 ? 60 : bitmap) : pixels);
      }
      expect(images).toBeGreaterThan(1);
      expect(policy.next(key)).toBe(want);
      expect(policy.next("640x360")).toBe(false);
      if (want) {
        // After an edit the new worker configuration may still be calibrating.
        policy.record(key, true, false, false, 2);
        expect(policy.next(key)).toBe(false);
        policy.record(key, false, true, false, pixels);
        expect(policy.next(key)).toBe(true);
        policy.record(key, true, true, false, 2);
        expect(policy.next(key)).toBe(false);
      }
    },
  );
});

it.each([false, true])(
  "stops probing repeated bitmap rejections until worker recalibration (already selected: %s)",
  (selected) => {
    const policy = new VideoTransfers();
    const key = "720p";
    if (selected) {
      for (let i = 0; i < 12; i++) {
        const image = policy.next(key);
        policy.record(key, image, true, image, image ? 4 : 8);
      }
      expect(policy.next(key)).toBe(true);
    }
    // The byte route works, but each bitmap falls back to an ineligible frame.
    let attempts = 0;
    for (let i = 0; i < 80; i++) {
      const image = policy.next(key);
      if (image) attempts++;
      policy.record(key, image, !image, false, 8);
    }
    expect(attempts).toBe(2);
    expect(policy.next(key)).toBe(false);

    // A new setting can recalibrate without changing the transfer key.
    policy.record(key, false, false, false, 8);
    expect(policy.next(key)).toBe(false);
    policy.record(key, false, true, false, 8);
    expect(policy.next(key)).toBe(true);
  },
);

it("resumes an interrupted timing pair without collecting extra byte samples", () => {
  const policy = new VideoTransfers();
  const key = "720p";
  for (let i = 0; i < 6; i++) {
    expect(policy.next(key)).toBe(false);
    policy.record(key, false, true, false, 8);
    expect(policy.next(key)).toBe(true);
    policy.record(key, true, false, false, 9);
    expect(policy.next(key)).toBe(false);
    policy.record(key, false, true, false, 2);
    expect(policy.next(key)).toBe(true);
    policy.record(key, true, true, true, 4);
  }
  expect(policy.next(key)).toBe(true);
});

it.each([false, true])(
  "remeasures both transfers after the worker loses eligibility (images initially faster: %s)",
  (faster) => {
    const policy = new VideoTransfers();
    const key = "720p";
    const frame = (eligible: boolean, imagesWin: boolean) => {
      const image = policy.next(key);
      const elapsed = imagesWin ? (image ? 15 : 20) : image ? 6 : 2;
      policy.record(key, image, eligible, image && eligible, elapsed);
    };
    for (let i = 0; i < 20; i++) frame(true, faster);
    expect(policy.next(key)).toBe(faster);
    for (let i = 0; i < 7; i++) frame(false, !faster);
    for (let i = 0; i < 20; i++) frame(true, !faster);
    expect(policy.next(key)).toBe(!faster);
  },
);

it("rechecks a return to a warm worker setting even when all frames stay eligible", () => {
  const policy = new VideoTransfers();
  const frames = (sigma: number, pixels: number, images: number) => {
    const draws = [];
    for (let i = 0; i < 32; i++) {
      const name = "Gaussian Blur";
      const entry = { id: "a", filterName: name, displayName: name, options: { sigma } };
      const key = policy.key(1280, 720, [entry], false);
      const image = policy.next(key);
      policy.record(key, image, true, image, image ? images : pixels);
      draws.push(image);
    }
    return draws.slice(-12);
  };
  expect(frames(1, 2, 6).every((image) => !image)).toBe(true);
  expect(frames(18, 20, 15).every(Boolean)).toBe(true);
  expect(frames(1, 2, 6).every((image) => !image)).toBe(true);
});

it("shares transfer timings across moving uniforms", () => {
  const policy = new VideoTransfers();
  const name = "Brightness/Contrast";
  for (let i = 0; i < 48; i++) {
    const options = { brightness: Math.floor(i / 2) };
    const key = policy.key(
      1280,
      720,
      [{ id: "a", filterName: name, displayName: name, options }],
      false,
    );
    const image = policy.next(key);
    policy.record(key, image, true, image, image ? 3 : 7);
    if (i >= 20) expect(image).toBe(true);
  }
});

it("stops trying expensive transfers early but tolerates a cold image and one slow frame", () => {
  for (const staysSlow of [true, false]) {
    const policy = new VideoTransfers();
    const key = "1280x720";
    let images = 0;
    for (let i = 0; i < 16; i++) {
      const image = policy.next(key);
      if (image) images++;
      const time = image ? (images <= 2 || staysSlow ? 65 : 5) : 12;
      policy.record(key, image, true, image, time);
    }
    expect(policy.next(key)).toBe(!staysSlow);
    if (staysSlow) expect(images).toBeLessThan(6);
  }
});

it("measures full-scale branches and masks independently from simple playback", () => {
  const policy = new VideoTransfers();
  const first = { id: "a", filterName: "Invert", displayName: "Invert", options: {} };
  const second = { ...first, id: "b" };
  const line = [first, second];
  const branch = [first, { ...second, branch: { id: "branch", from: "source" as const } }];
  const masked = [first, { ...second, mix: { strength: 0.5 } }];
  const key = policy.key(1280, 720, line, false);
  for (const chain of [branch, masked]) {
    const other = policy.key(1280, 720, chain, false);
    expect(other).not.toBe("");
    expect(other).not.toBe(key);
    expect(policy.key(1280, 720, [...chain, { ...first, resolution: 0.5 }], false)).toBe("");
  }
});

describe("video snapshots", () => {
  afterEach(() => vi.unstubAllGlobals());
  const request = { width: 640, height: 480 } as WorkerFilterRequest;
  const result = {} as WorkerFilterResult;
  const pixels = new Uint8ClampedArray(4);
  const context = {
    canvas: {},
    getImageData: () => ({ data: pixels }),
  } as unknown as CanvasRenderingContext2D;
  it.each(["throw", "reject"])(
    "replays the pixel route if snapshot creation fails (%s)",
    async (mode) => {
      const send = vi.fn(async () => result);
      vi.stubGlobal("createImageBitmap", () => {
        if (mode === "throw") throw Error("unsupported canvas");
        return Promise.reject(Error("no frame"));
      });
      expect(await sendWorkerFrame(context, request, [], send, () => true)).toBe(result);
      expect(send).toHaveBeenCalledWith({ ...request, imageData: pixels.buffer }, [pixels.buffer]);
    },
  );
  it("discards a snapshot after the source changes", async () => {
    const image = { close: vi.fn() };
    const send = vi.fn(async () => result);
    vi.stubGlobal("createImageBitmap", () => Promise.resolve(image));
    let current = true;
    const response = sendWorkerFrame(context, request, [], send, () => current);
    current = false;
    await expect(response).rejects.toThrow();
    expect(send).not.toHaveBeenCalled();
    expect(image.close).toHaveBeenCalledOnce();
  });
});

it.each([6, 18])("recovers from slow bitmap transfers when byte frames now take %i ms", (bytes) => {
  const policy = new VideoTransfers();
  const key = "720p";
  function tick(pixels: number, bitmap: number) {
    const image = policy.next(key);
    policy.record(key, image, true, image, image ? bitmap : pixels);
    return image;
  }
  for (let i = 0; i < 18; i++) tick(10, 5);
  for (let i = 0; i < 12; i++) expect(tick(10, i % 4 === 0 ? 35 : 5)).toBe(true);
  let samples = 0;
  for (let i = 0; i < 24; i++) if (!tick(bytes, 13)) samples++;
  expect(samples).toBeGreaterThan(0);
  expect(policy.next(key)).toBe(bytes > 13);
});

it("stops using bitmap transfers if most frames become slower than bytes", () => {
  const policy = new VideoTransfers();
  const key = "camera";
  for (let i = 0; i < 44; i++) {
    const image = policy.next(key);
    const duration = i < 18 ? 3 : i % 4 === 0 ? 4 : 6;
    policy.record(key, image, true, image, image ? duration : 5);
  }
  expect(policy.next(key)).toBe(false);
});
