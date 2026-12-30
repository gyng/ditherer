import { filterIndex, runFilterChain, user } from "@gyng/ditherer-filters";
import { canvasPixels, makeGradientCanvas } from "../fixtures";
import type { CheckResult } from "../types";

type ColorStep = { filter: string; options: Record<string, unknown> };
type Draw = (
  input: Uint8ClampedArray<ArrayBuffer>,
  chain: ColorStep[],
  linearize: boolean,
) => Promise<Uint8ClampedArray>;

// The GL smoke test and the WebGPU checks each render these ramps directly.
// An agreement between the two implementations would miss a shared rounding bug.
export async function checkColorRamps(draw: Draw): Promise<CheckResult> {
  const input = Uint8ClampedArray.from({ length: 256 * 4 }, (_, i) => (i % 4 === 3 ? 255 : i >> 2));
  const adjust = (options: Record<string, unknown>) => ({ filter: "Brightness/Contrast", options });
  const poster = { filter: "Posterize", options: { levels: 15 } };
  const cases: [ColorStep[], number[]][] = [
    [[poster], [15, 15, 15]],
    [
      [adjust({ highPrecision: true }), poster],
      [15, 15, 15],
    ],
    [
      [{ filter: "Chromatic Posterize", options: { levelsR: 15, levelsG: 29, levelsB: 7 } }],
      [15, 29, 7],
    ],
  ];
  const errors: string[] = [];
  for (const [chain, levels] of cases) {
    const out = await draw(input, chain, false);
    const wrong = out.findIndex((v, i) => {
      if (i % 4 === 3) return v !== 255;
      const steps = levels[i % 4] - 1;
      const band = Math.round(((i >> 2) * steps) / 255);
      return v !== Math.round((band * 255) / steps);
    });
    if (wrong >= 0)
      errors.push(
        `${chain.map((e) => e.filter).join(" → ")} gave ${out[wrong]} at byte ${wrong >> 2}`,
      );
  }

  // Byte coordinates and legacy normalized points both allow [0,1].
  for (const [points, black, white] of [
    ["[[0,1],[255,255]]", 1, 255],
    ["[[0,1],[1,0]]", 255, 0],
  ] as const) {
    const out = await draw(input, [{ filter: "Curves", options: { points } }], false);
    const wrong = out.findIndex((v, i) => {
      if (i % 4 === 3) return v !== 255;
      const x = i >> 2;
      return v !== Math.round(black + ((white - black) * x) / 255);
    });
    if (wrong >= 0) errors.push(`Curves ${points} gave ${out[wrong]} at byte ${wrong >> 2}`);
  }

  // Exposure and brightness put the endpoints at -0.2 and 1.4. Positive
  // contrast must keep them black and white, with no reversals in between.
  // Negative contrast can still recover the extra range at both ends.
  for (const linear of [false, true])
    for (const contrast of [40, -2]) {
      const out = await draw(input, [adjust({ brightness: -51, exposure: 1.6, contrast })], linear);
      const wrong = out.findIndex((v, i) => {
        if (i % 4 === 3) return v !== 255;
        if (i >= 4 && v < out[i - 4]) return true;
        const x = i >> 2;
        if (x !== 0 && x !== 255) return false;
        const tone = contrast > 0 ? x / 255 : x === 0 ? 0.15 : 0.95;
        const expected = linear && tone > 0 ? 1.055 * tone ** (1 / 2.4) - 0.055 : tone;
        return Math.abs(v - Math.round(255 * expected)) > 1;
      });
      if (wrong >= 0)
        errors.push(
          `Overexposed ramp (contrast ${contrast}, linear ${linear}) gave ${out[wrong]} at byte ${wrong >> 2}`,
        );
    }

  // A negative contrast must lift black and lower white monotonically.
  // At −2 the slope is 1/2. Check the exposure → offset → contrast →
  // gamma order, including the high-precision path followed by inversion.
  for (const linear of [false, true])
    for (const fused of [false, true]) {
      const chain = [
        adjust({ brightness: 32, exposure: 0.5, contrast: -2, gamma: 2, highPrecision: fused }),
      ];
      if (fused) chain.push({ filter: "Invert", options: {} });
      const out = await draw(input, chain, linear);
      const wrong = out.findIndex((v, i) => {
        if (i % 4 === 3) return v !== 255;
        const s = (i >> 2) / 255;
        const value = !linear ? s : s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
        const tone = Math.sqrt(0.25 + 0.5 * (0.5 * value + 32 / 255));
        const encoded = linear ? 1.055 * tone ** (1 / 2.4) - 0.055 : tone;
        return Math.abs(v - Math.round(255 * (fused ? 1 - encoded : encoded))) > 1;
      });
      if (wrong >= 0)
        errors.push(
          `Contrast (linear ${linear}, fused ${fused}) gave ${out[wrong]} at byte ${wrong >> 2}`,
        );
    }
  return errors.length ? { ok: false, reason: errors.join(", ") } : { ok: true };
}

// A bitmap renderer owns its canvas. Asking it for another context returns
// null, but handing it to a filter must give the same result as a 2D source.
async function checkColorInputs(): Promise<CheckResult> {
  const source = makeGradientCanvas(24, 16);
  const target = document.createElement("canvas");
  target.width = source.width;
  target.height = source.height;
  const bitmap = target.getContext("bitmaprenderer");
  if (!bitmap) return { ok: false, reason: "Missing bitmap renderer in color contract" };
  bitmap.transferFromImageBitmap(await createImageBitmap(source));
  const checks: Record<string, Record<string, unknown>> = {
    Grayscale: {},
    "Channel Mixer": { rr: 0, rb: 1, br: 1, bb: 0 },
    "Color balance": { midtoneR: 50 },
    "Color Threshold": {},
    "Color Cycle": { _frameIndex: 25, baseSpeed: 2 },
    Blend: {},
    "Dodge / Burn": {},
    "Palette Mapper": {},
    "Anime Ink Lines": {},
    "Contour Map": {},
    Vignette: {},
    CLAHE: {},
    "Histogram equalization": {},
  };
  for (const [name, options] of Object.entries(checks)) {
    const filter = filterIndex[name];
    const draw = async (input: HTMLCanvasElement) =>
      canvasPixels(
        (await filter.func(input, {
          ...filter.defaults,
          ...options,
          _webglAcceleration: false,
        })) as HTMLCanvasElement,
      );
    const ref = await draw(source),
      fromBitmap = await draw(target);
    if (!ref || !fromBitmap || ref.some((v, i) => v !== fromBitmap[i]))
      return { ok: false, reason: `${name} failed on a bitmap-backed source` };
  }
  source.getContext("2d")!.clearRect(0, 0, 4, 4);
  const palette = {
    ...user,
    options: {
      ...user.options,
      colors: [
        [0, 0, 0, 255],
        [255, 255, 255, 255],
      ],
    },
  };
  for (const name of ["Color balance", "Anime Ink Lines"]) {
    const filter = filterIndex[name];
    const out = canvasPixels(
      (await filter.func(source, {
        ...filter.defaults,
        palette,
        renderMode: "OVERLAY",
        _webglAcceleration: false,
      })) as HTMLCanvasElement,
    );
    if (!out || out[3] !== 0 || out[out.length - 1] !== 255)
      return { ok: false, reason: `${name} changed the source alpha` };
  }
  return { ok: true };
}

export async function runColorContracts(): Promise<CheckResult> {
  const inputCheck = await checkColorInputs();
  if (!inputCheck.ok) return inputCheck;
  return checkColorRamps(async (input, chain, linearize) => {
    const source = document.createElement("canvas");
    source.width = input.length / 4;
    source.height = 1;
    source.getContext("2d")!.putImageData(new ImageData(input, source.width, 1), 0, 0);
    const result = await runFilterChain(
      source,
      chain.map((step, i) => ({ ...step, id: String(i) })),
      { linearize },
      { retainStepCanvases: false },
    );
    if (chain.length > 1 && result.steps[0].backend !== "Fused")
      throw Error("Color steps did not fuse");
    const bytes = canvasPixels(result.canvas as HTMLCanvasElement);
    if (!bytes || bytes.length !== input.length) throw Error("Color ramp readback failed");
    return bytes;
  });
}
