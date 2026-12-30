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
const near = (value: number, wanted: number, by = 1) => Math.abs(value - wanted) <= by;
const count = (n: number) => Array.from({ length: n }, (_, i) => i);
/** The mean of `of` over a box. */
const over = (x0: number, x1: number, y0: number, y1: number, of: Pixel) => {
  let sum = 0;
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) sum += of(x, y);
  return sum / ((x1 - x0) * (y1 - y0));
};
const flat = (value: number | number[]) => () => value;
const mean = (name: string, value: number, options: Record<string, unknown>) =>
  over(0, 120, 0, 120, draw(name, [120, 120], flat(value), options));

const checks: Record<string, () => string | undefined> = {
  // Ink on newsprint is a dark gray that covers all of a solid, and half-tones gain about a quarter.
  Newspaper: () => {
    const plain = { foldCrease: 0, yellowing: 0 };
    const solid = draw("Newspaper", [120, 120], flat(0), plain);
    const ink = solid(60, 60);
    if (count(120).some((i) => !near(solid(i, 60), ink, 4))) return "paper shows through black";
    if (ink < 60 || ink > 105) return `black prints as ${ink}`;
    const [black, half, white] = [0, 128, 255].map((v) => mean("Newspaper", v, plain));
    const cover = (white - half) / (white - black);
    return cover > 0.68 && cover < 0.84 ? undefined : `a 50% tint covers ${cover}`;
  },
  // Toner gathers where the charge changes, so a large solid is paler inside than at its edge.
  Photocopier: () => {
    const box: Picture = (x, y) => (x > 60 && x < 180 && y > 60 && y < 180 ? 20 : 250);
    const at = draw("Photocopier", [240, 240], box, { speckle: 0, edgeDarken: 0.5 });
    const [edge, inside] = [over(62, 64, 100, 140, at), over(110, 130, 110, 130, at)];
    return inside > edge + 20 ? undefined : `the edge is ${edge} and the inside ${inside}`;
  },
  // A 58 mm head has 384 dots, so a line of one dot survives.
  "Thermal Printer": () => {
    const at = draw("Thermal Printer", [384, 60], (x) => (x === 200 ? 0 : 255));
    return over(200, 201, 10, 50, at) + 100 < over(196, 199, 10, 50, at)
      ? undefined
      : "loses a line of one dot";
  },
  // Inks are transparent: white stays paper, and black gets every ink.
  "Risograph (multi-layer)": () => {
    const [black, gray, white] = [0, 128, 255].map((v) =>
      mean("Risograph (multi-layer)", v, { misregistration: 0 }),
    );
    if (white < 235) return `white prints as ${white}`;
    return black < gray - 20 && black < 90 ? undefined : `black ${black}, gray ${gray}`;
  },
  // Dots join into a solid, and dot gain does not put ink on bare paper.
  "Screen Print": () => {
    const options = { offset: 0, plates: 4, inkStrength: 1, dotGain: 0.1 };
    const white = draw("Screen Print", [120, 120], flat(255), options);
    const paper = white(0, 0);
    if (count(1600).some((i) => !near(white(i % 40, Math.floor(i / 40)), paper, 2)))
      return "prints dots on white";
    const black = draw("Screen Print", [120, 120], flat(0), options);
    const solid = black(0, 0);
    return count(1600).some((i) => !near(black(i % 40, Math.floor(i / 40)), solid, 2))
      ? "leaves holes in black"
      : undefined;
  },
  // Middle gray is a middle blue, halfway in lightness from paper to solid.
  Cyanotype: () => {
    const [black, gray, white] = [0, 110, 255].map((v) => mean("Cyanotype", v, {}));
    const rest = (gray - black) / (white - black);
    return rest > 0.2 && rest < 0.75 ? undefined : `middle gray keeps ${rest} of the paper`;
  },
  // The scan shows things where they are, with speckle of a Rayleigh curve that widens with depth.
  Ultrasound: () => {
    const quiet = { speckle: 0, shadow: 0, scanLines: false, markers: false };
    const block: Picture = (x, y) => (x >= 210 && x < 270 && y >= 150 && y < 210 ? 255 : 60);
    const at = draw("Ultrasound", [480, 360], block, quiet);
    if (at(240, 180) < at(240, 260) + 30 || at(240, 180) < at(180, 180) + 30)
      return "moves the picture away from its place";
    const rough = draw("Ultrasound", [480, 360], flat(128), { ...quiet, speckle: 1 });
    const echoes = count(4000).map(
      (i) => 1000 ** (rough(200 + (i % 80), 200 + Math.floor(i / 80)) / 255),
    );
    const middle = echoes.reduce((sum, v) => sum + v, 0) / echoes.length;
    const spread = Math.sqrt(echoes.reduce((sum, v) => sum + (v - middle) ** 2, 0) / echoes.length);
    const ratio = middle / spread;
    return ratio > 1.6 && ratio < 2.25 ? undefined : `speckle has a ratio of ${ratio}, not 1.91`;
  },
  // The beam is an angle, so the same small target is a longer arc farther out.
  "Radar PPI": () => {
    const dots: Picture = (x, y) =>
      Math.abs(x - 240) < 3 && (Math.abs(y - 300) < 3 || Math.abs(y - 220) < 3) ? 255 : 0;
    const bare = { clutter: 0, sweepSpeed: 0, persistence: 360, graticule: 0, gain: 3 };
    const at = draw("Radar PPI", [480, 360], dots, { ...bare, antennaBeam: 4 });
    const arc = (y: number) => count(80).filter((i) => at(200 + i, y) > 60).length;
    const [far, close] = [arc(300), arc(220)];
    return far > close + 4 && far > 10 ? undefined : `arcs of ${far} far and ${close} near`;
  },
  // Slopes give more electrons than level ground, whatever the tone.
  "Scanning Electron Micrograph": () => {
    const ball: Picture = (x, y) =>
      255 * Math.sqrt(Math.max(0, 1 - Math.hypot(x - 120, y - 120) ** 2 / 90 ** 2));
    const still = { shotNoise: 0, scanJitter: 0, charging: 0, detectorMix: 0 };
    const at = draw("Scanning Electron Micrograph", [240, 240], ball, still);
    const rim = Math.max(...count(12).map((i) => at(28 + i, 120)));
    return rim > at(120, 120) + 15 ? undefined : `the rim is ${rim}, the top ${at(120, 120)}`;
  },
  // Coefficients live on a grid of half the size, so losing one block changes a patch and no more.
  "Wavelet Codec": () => {
    const options = { channels: "RGB", quality: 100, detailLoss: 0, bitplaneDrop: 0, ringing: 0 };
    const step: Picture = (x) => (x < 101 ? 40 : 210);
    const whole = draw("Wavelet Codec", [200, 64], step, { ...options, codeblockLoss: 0 });
    if (count(200).some((x) => !near(whole(x, 30), x < 101 ? 40 : 210, 5)))
      return "does not rebuild the picture";
    // A coarse file keeps flat areas and leaves ripples beside an edge.
    const coarse = draw("Wavelet Codec", [200, 64], step, {
      ...options,
      quality: 1,
      codeblockLoss: 0,
    });
    const line = count(60).map((i) => coarse(41 + i, 30));
    const ripples = line.filter(
      (v, i) => i > 0 && i < 59 && (v - line[i - 1]!) * (line[i + 1]! - v) < 0,
    );
    if (ripples.length < 1) return "leaves no ripples beside an edge";
    return Math.max(...line) - Math.min(...line) > 4 ? undefined : "leaves the edge as it was";
  },
  // Color taken as left of where it lies moves half a pixel to the left.
  "Metadata Mismatch Decode": () => {
    const options = {
      gammaAssumption: 1,
      matrixAssumption: "REC601",
      rangeAssumption: "FULL",
      chromaPlacement: "LEFT",
      recoveryMix: 0,
    };
    const edge: Picture = (x) => (x < 20 ? [200, 40, 40] : [40, 60, 200]);
    const at = draw("Metadata Mismatch Decode", [40, 8], edge, options);
    if (at(19, 4, 2) < 90 || !near(at(20, 4, 2), 200, 2)) return "moves color to the right";
    const washed = draw("Metadata Mismatch Decode", [8, 8], flat(0), {
      ...options,
      encodedRange: "LIMITED",
    });
    return near(washed(4, 4), 16) ? undefined : `black read as full range is ${washed(4, 4)}`;
  },
};

export async function runInstrumentsDeviceContracts(): Promise<CheckResult> {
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
