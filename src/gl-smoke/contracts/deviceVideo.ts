import { filterIndex } from "@gyng/ditherer-filters";
import { canvasPixels } from "../fixtures";
import type { CheckResult } from "../types";

type Picture = (x: number, y: number) => number | number[];
type Pixel = (x: number, y: number, channel?: number) => number;

function draw(
  name: string,
  [width, height]: [number, number],
  picture: Picture,
  options: Record<string, unknown> = {},
  frame = 0,
): Pixel {
  const filter = filterIndex[name];
  if (!filter) throw Error("missing from the registry");
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const image = new ImageData(width, height);
  for (let i = 0; i < width * height; i++) {
    const color = picture(i % width, Math.floor(i / width));
    image.data.set(typeof color === "number" ? [color, color, color, 255] : [...color, 255], i * 4);
  }
  canvas.getContext("2d", { willReadFrequently: true })!.putImageData(image, 0, 0);
  const out = canvasPixels(
    filter.func(canvas, {
      ...filter.defaults,
      ...options,
      _frameIndex: frame,
      _webglAcceleration: true,
    }) as HTMLCanvasElement,
  );
  if (!out || out.length !== image.data.length) throw Error("readback failed");
  return (x, y, channel = 1) => out[4 * (y * width + x) + channel];
}
const count = (n: number) => Array.from({ length: n }, (_, i) => i);
const near = (value: number[], wanted: number[], by: number) =>
  value.every((v, i) => Math.abs(v - wanted[i]) <= by);
const color = (at: Pixel, x: number, y: number) => [at(x, y, 0), at(x, y, 1), at(x, y, 2)];

/** The part of a sine of `cycles` across the picture that is left, of its detail or of its color. */
function response(
  name: string,
  cycles: number,
  options: Record<string, unknown>,
  width = 960,
  chroma = false,
): number {
  const angle = (x: number) => (2 * Math.PI * cycles * (x + 0.5)) / width;
  const picture: Picture = (x) => {
    const v = 50 * Math.sin(angle(x));
    // Red against green, at a constant luma.
    return chroma ? [128 + v, 128 - v * 0.509, 128] : 128 + v;
  };
  const at = draw(name, [width, 64], picture, options);
  let real = 0;
  let imaginary = 0;
  for (const x of count(width)) {
    // Two neighboring lines, as the color carrier turns by half a cycle between them.
    const v = (at(x, 32, chroma ? 0 : 1) + at(x, 33, chroma ? 0 : 1)) / 2;
    real += v * Math.cos(angle(x));
    imaginary += v * Math.sin(angle(x));
  }
  return (2 * Math.hypot(real, imaginary)) / width / 50;
}

const NTSC_LINE_US = 52.66;
const quietTape = {
  dropout: 0,
  headSwitching: 0,
  trackingNoise: 0,
  edgeWave: 0,
  snow: 0,
  compositeNoise: 0,
  lumaNoise: 0,
  chromaNoise: 0,
};

const checks: Record<string, () => string | undefined> = {
  // S-VHS, Hi8 and LaserDisc keep detail at 4 MHz that VHS, Betamax and Video8 lose, a disc keeps
  // color that no tape can, and a format does not shift flat colors.
  "VHS / NTSC": () => {
    const tape = (tapeSpeed: string, megahertz: number, chroma = false) =>
      response(
        "VHS / NTSC",
        megahertz * NTSC_LINE_US,
        { ...quietTape, tapeSpeed, copies: 1 },
        754,
        chroma,
      );
    for (const [format, least, most] of [
      ["SP", 0, 0.3],
      ["BETAMAX", 0, 0.3],
      ["VIDEO8", 0, 0.4],
      ["SVHS", 0.5, 1.25],
      ["HI8", 0.5, 1.25],
      ["LASERDISC", 0.35, 0.8],
    ] as const) {
      const left = tape(format, 4);
      if (left < least || left > most) return `${format} passes ${left} at 4 MHz`;
    }
    const [vhs, disc] = [tape("SP", 0.5, true), tape("LASERDISC", 0.5, true)];
    if (vhs > 0.5 || disc < 0.65) return `color at 0.5 MHz: VHS ${vhs}, LaserDisc ${disc}`;
    const wanted = [150, 100, 100];
    const at = draw("VHS / NTSC", [754, 64], () => wanted, { ...quietTape, tapeSpeed: "SP" });
    if (!near(color(at, 400, 32), wanted, 3)) return `${wanted} became ${color(at, 400, 32)}`;
    return;
  },
  // Color-under leaves some 300 kHz for color, which is 16 cycles on a line.
  "VHS emulation": () => {
    const off = { tapeNoise: 0, ghosting: 0, tracking: 0, headSwitching: 0, dropout: 0 };
    const still = { ...off, verticalJitter: 0, flagging: 0, chromaDelay: 0, saturation: 1 };
    const [low, high] = [5, 26].map((cycles) =>
      response("VHS emulation", cycles, still, 960, true),
    );
    return low > 0.9 && high < 0.6 ? undefined : `color passes ${low} and ${high}`;
  },
  // 5 MHz of luma and 1.3 MHz of color, in cycles of a 52 µs line and at any width.
  "PAL / SECAM": () => {
    const off = { channelNoise: 0, crossColor: 0, crossLuma: 0, phaseError: 0, tuningError: 0 };
    for (const width of [960, 1440]) {
      const luma = response("PAL / SECAM", 160, { ...off, interlace: false }, width);
      const chroma = response("PAL / SECAM", 68, { ...off, interlace: false }, width, true);
      if (luma < 0.8 || chroma > 0.4) return `${width} px: luma ${luma}, color ${chroma}`;
    }
    return;
  },
  // Intensity adds a third of the full drive to every gun, and a composite pattern looks solid.
  "CGA Composite": () => {
    const plain = { scanlineStrength: 0 };
    const rgbi = draw("CGA Composite", [320, 200], () => [85, 85, 255], { ...plain, mode: "RGBI" });
    if (!near(color(rgbi, 160, 100), [85, 85, 255], 1))
      return `light blue is ${color(rgbi, 160, 100)}`;
    for (const wanted of [
      [0, 120, 110],
      [180, 70, 60],
    ]) {
      const at = draw("CGA Composite", [640, 200], () => wanted, plain);
      for (const channel of [0, 1, 2]) {
        const line = count(16).map((x) => at(312 + x, 100, channel));
        const ripple = Math.max(...line) - Math.min(...line);
        if (ripple > 3) return `${wanted} ripples by ${ripple}`;
      }
    }
    return;
  },
  // Colors of the artifact patterns fill in, instead of leaving black between the dots.
  "Apple II HGR": () => {
    const at = draw("Apple II HGR", [560, 192], () => [249, 93, 0], { dither: 0 });
    for (const x of count(28))
      if (!near(color(at, 280 + x, 96), [249, 93, 0], 12))
        return `orange: ${color(at, 280 + x, 96)}`;
    return;
  },
  // The camera records a small picture with a black border, at 90 kHz of bandwidth.
  "PXL-2000": () => {
    const at = draw("PXL-2000", [240, 180], () => 160, { cassetteNoise: 0, dropout: 0 });
    if (at(6, 90) > 20 || at(120, 90) < 60) return `border ${at(6, 90)}, picture ${at(120, 90)}`;
    const flat = { border: false, autoIris: false, contrast: 1 };
    const clean = { ...flat, cassetteNoise: 0, dropout: 0, tracking: 0 };
    const left = response("PXL-2000", 30, clean);
    return left > 0.6 ? undefined : `${left} of 45 kHz is left`;
  },
  // The bandwidth belongs to the line of the camera, so the width of the picture does not matter.
  "Apollo Slow-Scan TV": () => {
    const off = { vidiconBloom: 0, rfNoise: 0, syncError: 0, interlace: false };
    const [narrow, wide] = [960, 1920].map((width) =>
      response("Apollo Slow-Scan TV", 140, off, width),
    );
    return narrow > 0.55 && Math.abs(narrow - wide) < 0.05 ? undefined : `${narrow} and ${wide}`;
  },
  // Thirty continuous strips: nothing divides one from top to bottom.
  "Baird Televisor": () => {
    const options = { originalAspect: false, flicker: 0, syncDrift: 0 };
    const at = draw("Baird Televisor", [480, 360], () => 150, options);
    const strip = count(80).map((y) => at(248, 140 + y, 0));
    const step = Math.max(...strip) - Math.min(...strip);
    if (step > 12) return `a strip varies by ${step} along its length`;
    const line = count(160).map((x) => at(160 + x, 180, 0));
    return Math.max(...line) - Math.min(...line) > 40 ? undefined : "no gaps between the strips";
  },
  // Only the exposures of the scale have a color. All others stay gray.
  "Camera Monitor": () => {
    const at = draw("Camera Monitor", [256, 8], (x) => x, {
      mode: "FALSE_COLOR",
      overlayOpacity: 1,
    });
    const gray = count(256).filter((x) => {
      const rgb = color(at, x, 4);
      return Math.max(...rgb) - Math.min(...rgb) < 4;
    }).length;
    return gray > 100 && gray < 230 ? undefined : `${gray} of 256 levels are gray`;
  },
  // Snow is no finer than the picture band, and between two rolling pictures lies a black bar.
  "Analog Static": () => {
    const at = draw("Analog Static", [960, 480], () => 128, { noiseAmount: 0.15, barIntensity: 0 });
    let same = 0;
    let power = 0;
    for (let y = 0; y < 480; y += 9)
      for (let x = 0; x < 959; x++) {
        same += (at(x, y) - 128) * (at(x + 1, y) - 128);
        power += (at(x, y) - 128) ** 2;
      }
    if (same / power < 0.5) return `neighbors along a line agree by ${same / power}`;
    const quiet = { noiseAmount: 0, barIntensity: 0, verticalHold: 40 };
    const roll = draw("Analog Static", [64, 480], () => 200, quiet, 3);
    const dark = count(480).filter((y) => roll(32, y) < 5).length;
    return dark === 45 ? undefined : `${dark} black lines, not 45`;
  },
  // Slow tape has narrower tracks, and so more noise.
  "Tape speed": () => {
    const spread = (tapeSpeed: string) => {
      const options = { tapeSpeed, snow: 0, dropout: 0, randomSeed: 3 };
      const at = draw("VHS / NTSC", [754, 480], () => 128, options);
      const values = count(300).flatMap((y) => count(500).map((x) => at(x + 100, y + 60, 1)));
      const mean = values.reduce((sum, v) => sum + v, 0) / values.length;
      return Math.sqrt(values.reduce((sum, v) => sum + (v - mean) ** 2, 0) / values.length);
    };
    const [sp, lp, ep] = ["SP", "LP", "EP"].map(spread);
    return sp < lp && lp < ep ? undefined : `noise of ${[sp, lp, ep].map((v) => v.toFixed(2))}`;
  },
  // A color takes effect with a code that occupies a character, and the page is black behind it.
  Teletext: () => {
    const red = draw("Teletext", [400, 240], () => [255, 0, 0], { bitErrorRate: 0 });
    if (red(5, 100, 0) > 0) return "the row has a color before its first code";
    if (red(15, 100, 0) !== 255 || red(200, 105, 0) !== 255) return "red has gaps";
    const half: Picture = (x) => (x < 200 ? [255, 0, 0] : [0, 255, 0]);
    const at = draw("Teletext", [400, 240], half, { bitErrorRate: 0 });
    const black = count(40).filter((c) => color(at, c * 10 + 5, 100).every((v) => v === 0)).length;
    return black === 2 ? undefined : `${black} black characters for two colors`;
  },
  // A scanned line covers two rows of this picture, and its noise with it.
  "Fax Machine": () => {
    const options = { scanMode: "STANDARD", scanNoise: 1, bitErrorRate: 0, threshold: 128 };
    const at = draw("Fax Machine", [120, 80], () => 128, options);
    let ink = 0;
    for (let y = 0; y < 80; y += 2)
      for (const x of count(120)) {
        const [first, second] = [at(x, y) < 128, at(x, y + 1) < 128];
        if (first !== second) return `line ${y / 2} differs between its rows`;
        ink += +first;
      }
    return ink > 1000 && ink < 3800 ? undefined : `${ink} dots of 4800`;
  },
};

export async function runVideoDeviceContracts(): Promise<CheckResult> {
  const errors: string[] = [];
  for (const [name, check] of Object.entries(checks)) {
    try {
      const reason = check();
      if (reason) errors.push(`${name}: ${reason}`);
    } catch (error) {
      errors.push(`${name}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return errors.length ? { ok: false, reason: errors.join("; ") } : { ok: true };
}
