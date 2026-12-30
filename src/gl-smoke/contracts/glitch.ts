import { filterIndex } from "@gyng/ditherer-filters";
import { canvasPixels, runtimeOptions } from "../fixtures";
import type { FilterLike } from "../types";

type Result = { ok: true } | { ok: false; reason: string };

// X and Y are encoded separately to detect row leaks and bad wrapping.
const coordinates = (side: number) => {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = side;
  const ctx = canvas.getContext("2d")!;
  const image = ctx.createImageData(side, side);
  for (let y = 0; y < side; y++)
    for (let x = 0; x < side; x++) {
      image.data.set([x + 1, y + 1, 135, 255], 4 * (x + y * side));
    }
  ctx.putImageData(image, 0, 0);
  return (name: string, options: Record<string, unknown>) => {
    const filter = filterIndex[name] as FilterLike;
    return canvasPixels(
      filter.func(canvas, {
        ...filter.defaults,
        ...runtimeOptions(),
        _webglAcceleration: true,
        ...options,
      }) as HTMLCanvasElement,
    );
  };
};

export const runJitterWrap = (): Result => {
  const side = 17;
  const out = coordinates(side)("Jitter", {
    jitterX: 100,
    jitterY: 100,
    jitterXSpread: 5,
    jitterYSpread: 5,
    _frameIndex: 17,
  });
  if (!out) return { ok: false, reason: "Jitter readback failed" };
  for (let i = 0; i < out.length; i += 4) {
    if (
      out[i] < 1 ||
      out[i] > side ||
      out[i + 1] < 1 ||
      out[i + 1] > side ||
      out[i + 2] !== 135 ||
      out[i + 3] !== 255
    ) {
      return { ok: false, reason: `Jitter read outside the image at ${i / 4}` };
    }
  }
  return { ok: true };
};

export const runInterlaceFields = (): Result => {
  const side = 17;
  const out = coordinates(side)("Interlace Tear", { tearOffset: 0, fieldShift: 2 });
  if (!out) return { ok: false, reason: "Interlace readback failed" };
  for (let y = 0; y < side; y++)
    for (let x = 0; x < side; x++) {
      const i = 4 * (x + y * side);
      if (out[i] !== 1 + ((x + side - 2 * (y % 2)) % side) || out[i + 1] !== y + 1) {
        return { ok: false, reason: `Unexpected field displacement at ${x},${y} with no tear` };
      }
    }
  return { ok: true };
};

export const runCrcBoundary = (): Result => {
  // The picture holds exactly one packet. A one-pixel jitter can move
  // its edges but can never change whether the center is concealed.
  const run = coordinates(8);
  for (const pattern of ["STRIPE", "TILE"])
    for (let frame = 0; frame < 6; frame++) {
      const opts = {
        pattern,
        conceal: "BLACK",
        stripeHeight: 8,
        tileSize: 8,
        rejectChance: 0.5,
        _frameIndex: frame,
      };
      const unshifted = run("CRC Stripe Reject", { ...opts, jitter: 0 });
      const shifted = run("CRC Stripe Reject", { ...opts, jitter: 1 });
      const middle = 4 * (4 + 4 * 8);
      if (!shifted || !unshifted || shifted[middle] !== unshifted[middle]) {
        return {
          ok: false,
          reason: `${pattern} jitter introduced a packet outside the picture on frame ${frame}`,
        };
      }
    }
  return { ok: true };
};

const luma = (px: Uint8ClampedArray, i: number): number =>
  0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2];

export const runIndexDriftLuma = (): Result => {
  const filter = filterIndex["Palette Index Drift"] as FilterLike;
  const source = document.createElement("canvas");
  source.width = 2;
  source.height = 1;
  const ctx = source.getContext("2d")!;
  for (const ink of ["black", "red"]) {
    ctx.fillStyle = ink;
    ctx.fillRect(0, 0, 1, 1);
    ctx.fillStyle = "rgb(220,220,220)";
    ctx.fillRect(1, 0, 1, 1);
    const out = canvasPixels(
      filter.func(source, {
        ...filter.defaults,
        ...runtimeOptions(),
        _frameIndex: 0,
        _webglAcceleration: true,
        paletteSize: 2,
        driftMode: "ROTATE",
        driftRate: 1,
        ditherBeforeIndex: false,
        lockLuma: true,
      }) as HTMLCanvasElement,
    );
    if (!out || Math.abs(luma(out, 4) - 220) > 1 || (ink === "red" && out[4] <= out[5])) {
      return {
        ok: false,
        reason: `Palette Index Drift lost the locked brightness or tint with ${ink}`,
      };
    }
  }
  return { ok: true };
};

/**
 * Analog Static must (a) ghost via a delayed multipath echo — a bright feature
 * reappears a controllable delay to its right — and (b) preserve source alpha
 * (both paths previously forced opaque output).
 */
export const runAnalogStaticGhostAndAlpha = (): Result => {
  const filter = filterIndex["Analog Static"] as FilterLike | undefined;
  if (!filter) return { ok: false, reason: "Analog Static missing from registry" };
  const w = 80,
    h = 24,
    barX = 12,
    delay = 12;

  const source = document.createElement("canvas");
  source.width = w;
  source.height = h;
  const ctx = source.getContext("2d", { willReadFrequently: true });
  if (!ctx) return { ok: false, reason: "fixture has no 2d context" };
  const image = ctx.createImageData(w, h);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const o = (y * w + x) * 4;
      const bright = x >= barX && x < barX + 3; // a bright vertical bar
      const v = bright ? 255 : 0;
      image.data[o] = v;
      image.data[o + 1] = v;
      image.data[o + 2] = v;
      image.data[o + 3] = x < w / 2 ? 255 : 90; // varying alpha
    }
  }
  ctx.putImageData(image, 0, 0);
  const expectedAlpha = ctx.getImageData(0, 0, w, h).data;

  // Isolate the ghost: no snow, no bands, no roll, no persistence.
  const opts = {
    ...(filter.defaults ?? {}),
    ...runtimeOptions(),
    noiseAmount: 0,
    barIntensity: 0,
    verticalHold: 0,
    persistence: 0,
    ghosting: 1,
    ghostDelay: delay,
    _frameIndex: 0,
    _isAnimating: false,
    _prevOutput: null,
  };
  const out = canvasPixels(filter.func(source, opts) as HTMLCanvasElement);
  if (!out) return { ok: false, reason: "Analog Static readback failed" };

  // Ghost echo of the bar should appear ~delay px to its right.
  const midY = Math.floor(h / 2);
  const ghostX = barX + delay + 1;
  const ghostLuma = luma(out, (midY * w + ghostX) * 4);
  const bgLuma = luma(out, (midY * w + (w - 2)) * 4);
  if (!(ghostLuma > bgLuma + 20)) {
    return {
      ok: false,
      reason: `no multipath ghost at x=${ghostX} (luma ${ghostLuma.toFixed(1)} vs bg ${bgLuma.toFixed(1)})`,
    };
  }
  for (let i = 3; i < out.length; i += 4) {
    if (Math.abs(out[i] - expectedAlpha[i]) > 2) {
      return {
        ok: false,
        reason: `Analog Static altered alpha at ${i}: ${expectedAlpha[i]} -> ${out[i]}`,
      };
    }
  }
  return { ok: true };
};
