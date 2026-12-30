// @vitest-environment node
import { it, expect } from "vitest";
import { planChain } from "../../packages/ditherer-filters/src/gpu/chain";
import { filterIndex } from "../../packages/ditherer-filters/src/filters";
import type { WorkerFilterRequest } from "../../packages/ditherer-filters/src/workers/types";

function spectrum(w: number, h: number, opts: Record<string, unknown> = {}, name = "FFT Bandpass") {
  const chain = [
    {
      filterName: name,
      displayName: name,
      id: "a",
      options: { ...filterIndex[name].defaults, ...opts },
    },
  ];
  return planChain({
    chain,
    width: w,
    height: h,
    stepOutputs: false,
    frameIndex: 0,
  } as WorkerFilterRequest);
}

it("plans a non-square spectrum and declines dimensions outside the supported lengths", () => {
  expect(spectrum(1193, 1081)).not.toBeNull();
  expect(spectrum(2048, 2048)).not.toBeNull();
  expect(spectrum(2049, 1024)).toBeNull();
  expect(spectrum(720, 2160)).toBeNull();
  expect(spectrum(77, 79, { mode: "unknown" })).toBeNull();
  expect(spectrum(257, 309, { gain: NaN })).toBeNull();
});

it("rejects unknown variants and invalid plot data rather than drawing a different spectrum", () => {
  expect(spectrum(195, 129, { colormap: "not-a-map" }, "FFT Magnitude Plot")).toBeNull();
  expect(spectrum(195, 129, { mode: "unknown" }, "FFT Butterfly Plot")).toBeNull();
  expect(spectrum(195, 129, { stage: NaN }, "FFT Butterfly Plot")).toBeNull();
  expect(spectrum(195, 129, { amount: 0.4 }, "FFT Dephase")).not.toBeNull();
  expect(spectrum(195, 129, { amount: NaN }, "FFT Dephase")).toBeNull();
  expect(spectrum(195, 129, { kernel: "unknown" }, "FFT Deconvolve")).toBeNull();
  expect(spectrum(195, 129, { rMin: 0 }, "FFT Log-Polar")).toBeNull();
  expect(spectrum(195, 129, { samples: -1 }, "FFT Radial Profile")).toBeNull();
  expect(spectrum(195, 129, { samples: 64 }, "FFT Radial Profile")).not.toBeNull();
});
