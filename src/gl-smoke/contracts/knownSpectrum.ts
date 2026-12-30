import { filterIndex, getGLCtx } from "@gyng/ditherer-filters";
import { canvasPixels } from "../fixtures";
import type { CheckResult } from "../types";

type Options = Record<string, unknown>;
type Value = (x: number, y: number) => number;

const TAU = 2 * Math.PI;

function picture(width: number, height: number, value: Value, green = value) {
  const image = new ImageData(width, height);
  for (let i = 0; i < width * height; i++) {
    const x = i % width;
    const y = Math.floor(i / width);
    image.data.set([value(x, y), green(x, y), value(x, y), 255], i * 4);
  }
  return image;
}

async function draw(name: string, image: ImageData, options: Options = {}) {
  const input = document.createElement("canvas");
  input.width = image.width;
  input.height = image.height;
  input.getContext("2d")!.putImageData(image, 0, 0);
  const filter = filterIndex[name];
  const out = canvasPixels(
    (await filter.func(input, {
      ...filter.defaults,
      _frameIndex: 0,
      _webglAcceleration: true,
      ...options,
    })) as HTMLCanvasElement,
  );
  if (!out || out.length !== image.data.length) throw Error(`${name} readback failed`);
  return (x: number, y: number, channel = 0) => out[4 * (y * image.width + x) + channel];
}

/** Where the red channel is more than `tolerance` off, or null. */
function miss(out: Value, width: number, height: number, want: Value, tolerance: number) {
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++)
      if (Math.abs(out(x, y) - want(x, y)) > tolerance)
        return `${x},${y}: ${out(x, y)}, not ${want(x, y).toFixed(1)}`;
  return null;
}

// All spectra here are of 64 x 32 or 64 x 64 pictures, which need no padding, so
// that a wave with whole periods is one conjugate pair. Inputs are rounded to
// bytes and so are results: 2 levels cover both, unless a gain widens them.
const W = 64;
const H = 32;
const wave = (kx: number, ky: number, amplitude: number, turn = 0) => {
  return (x: number, y: number) => amplitude * Math.cos(TAU * ((kx * x) / W + (ky * y) / H) + turn);
};

async function spectrum(fail: (name: string, reason: string | null) => void) {
  const gray = (value: Value) => picture(W, H, (x, y) => Math.round(128 + value(x, y)));
  const filtered = async (name: string, options: Options, input: Value, want: Value, near = 2) => {
    const out = await draw(name, gray(input), options);
    fail(
      name,
      miss(out, W, H, (x, y) => 128 + want(x, y), near),
    );
  };
  const slow = wave(4, 0, 40);
  const fast = wave(24, 0, 30);
  const upright = wave(0, 5, 30);
  const both: Value = (x, y) => slow(x, y) + fast(x, y);

  const low = { mode: "LOW", cutoff: 0.2, gain: 1 };
  await filtered("FFT Bandpass", low, both, slow);
  // Low-pass keeps the lowest frequency there is, however soft its edge.
  const flat = () => 0;
  await filtered("FFT Bandpass", { ...low, cutoff: 0.05, softness: 1 }, flat, flat, 1);
  // The ring lies on the fast wave: 24 of 32 cycles, as a share of the corner.
  const ring = { radius: 0.75 / Math.SQRT2, width: 0.1 };
  await filtered("FFT Radial Notch", ring, both, slow);
  const weak: Value = (x, y) => slow(x, y) + wave(24, 0, 3)(x, y);
  await filtered("FFT Spectral Gate", { threshold: 0.05 }, weak, slow);
  const crossed: Value = (x, y) => slow(x, y) + upright(x, y);
  await filtered("FFT Angular Wedge", { angle: 0 }, crossed, slow);
  await filtered("FFT Angular Wedge", { angle: 90 }, crossed, upright);
  // Half a turn to both sides is everything.
  await filtered("FFT Angular Wedge", { angle: 0, wedge: 90 }, crossed, crossed);

  // Wiener: a wave whose blur left H of it comes back as H / (H^2 + noise).
  for (const [options, blur] of [
    [{ sigma: 1.5 }, Math.exp(-2 * (Math.PI * 1.5 * (4 / W)) ** 2)],
    [
      { kernel: "MOTION", motionLen: 8, motionAngle: 0 },
      Math.sin((Math.PI * 8 * 4) / W) / ((Math.PI * 8 * 4) / W),
    ],
  ] as const) {
    const gain = blur / (blur * blur + 0.01);
    await filtered(
      "FFT Deconvolve",
      { ...options, noise: 0.01 },
      slow,
      (x, y) => gain * slow(x, y),
      3,
    );
  }

  // Homomorphic gains act on log(light + 0.01), here a mean and one wave.
  const light = (mean: number, swing: number) => (x: number, y: number) =>
    255 * (Math.exp(mean + wave(24, 0, swing)(x, y)) - 0.01);
  fail(
    "FFT Homomorphic",
    miss(
      await draw("FFT Homomorphic", picture(W, H, light(-1.2, 0.2)), {
        lowGain: 0.5,
        highGain: 2,
      }),
      W,
      H,
      light(-0.6, 0.4),
      3,
    ),
  );

  // A turned wave keeps its amplitude and shape, so half a period on it is
  // opposite, a quarter on it is the sine of the same size.
  const turned = await draw("FFT Phase Scramble", gray(slow));
  const cos = turned(0, 0) - 128;
  const sin = turned(4, 0) - 128;
  if (Math.abs(Math.hypot(cos, sin) - 40) > 2) fail("FFT Phase Scramble", "lost energy");
  fail(
    "FFT Phase Scramble",
    miss(
      turned,
      W,
      H,
      (x) => 128 + cos * Math.cos((TAU * x) / 16) + sin * Math.sin((TAU * x) / 16),
      3,
    ),
  );

  // Plots: DC in the center, x to the right and y down. `level` is the log scale.
  const level = (size: number, range: number) => Math.log(1 + size * range) / Math.log(1 + range);
  const slanted = gray(wave(5, 3, 60));
  const share = 60 / 2 / 255;
  const magnitude = await draw("FFT Magnitude Plot", slanted, { colormap: "GRAYSCALE", scale: 1 });
  for (const [x, y, size] of [
    [32, 16, 128 / 255],
    [37, 19, share],
    [27, 13, share],
    [37, 13, 0],
  ])
    if (Math.abs(magnitude(x, y) - 255 * level(size, 1000)) > 6)
      fail("FFT Magnitude Plot", `${x},${y} is ${magnitude(x, y)}`);

  // A sine is odd: imaginary only, negative at the positive frequency (blue).
  const odd = gray(wave(5, 3, 60, -Math.PI / 2));
  const imaginary = await draw("FFT Component Plot", odd, { component: "IMAGINARY", scale: 1 });
  const real = await draw("FFT Component Plot", odd, { component: "REAL", scale: 1 });
  const strength = level(share, 1000);
  if (
    Math.abs(imaginary(37, 19) - (220 - 187 * strength)) > 3 ||
    Math.abs(imaginary(27, 13, 2) - (220 - 187 * strength)) > 3 ||
    Math.abs(real(37, 19, 2) - 220) > 9 ||
    real(32, 16, 2) > 90
  )
    fail("FFT Component Plot", "drew a sine as something else than an odd, imaginary pair");

  // A point one pixel from the origin turns bin k by -2 pi k / 64.
  const point = (at: number) => picture(W, H, (x, y) => (x === at && y === 0 ? 255 : 0));
  const phase = { weightByMagnitude: false };
  const still = await draw("FFT Phase Plot", point(0), phase);
  const quarter = await draw("FFT Phase Plot", point(1), phase);
  if (Math.abs(still(48, 9) - 25) > 2 || still(48, 9, 2) < 253)
    fail("FFT Phase Plot", "phase 0 is not cyan");
  if (Math.abs(quarter(48, 9) - 140) > 3 || Math.abs(quarter(48, 9, 2) - 25) > 3)
    fail("FFT Phase Plot", "a shifted point has another phase than -90 degrees");

  // Six stages are the transform of each row, all eleven that of the picture.
  const rows = gray(wave(5, 0, 60));
  for (const [stage, bright, dark] of [
    [
      6,
      [
        [37, 2],
        [27, 30],
        [32, 9],
      ],
      [
        [38, 2],
        [42, 16],
      ],
    ],
    [
      32,
      [
        [37, 16],
        [27, 16],
        [32, 16],
      ],
      [
        [37, 2],
        [32, 9],
      ],
    ],
  ] as const) {
    const out = await draw("FFT Butterfly Plot", rows, { stage, scale: 1 });
    // Green climbs with the magnitude.
    if (bright.some(([x, y]) => out(x, y, 1) < 100) || dark.some(([x, y]) => out(x, y, 1) > 60))
      fail("FFT Butterfly Plot", `wrong bins at stage ${stage}`);
  }

  // An echo 16 pixels on is a point at 16 pixels from the center.
  const echo = picture(W, H, (x, y) => (y === 0 && (x === 0 || x === 16) ? 255 : 0));
  const cepstrum = await draw("FFT Cepstrum", echo);
  const peak = cepstrum(48, 16);
  if (Math.abs(cepstrum(16, 16) - peak) > 1) fail("FFT Cepstrum", "is not symmetric");
  for (let i = 0; i < W * H; i++) {
    const x = i % W;
    const y = Math.floor(i / W);
    // The next echo of the echo, at 32, is at the edge.
    if (x !== 0 && !(y === 16 && x % 32 === 16) && cepstrum(x, y) >= peak - 20)
      return fail("FFT Cepstrum", `has a peak at ${x},${y}`);
  }

  // The disc has the frequencies of a 64 x 64 picture one to one: the pair of
  // a wave lies opposite each other, and the center is one pixel.
  const square = picture(W, W, (x, y) => 128 + 60 * Math.cos((TAU * (5 * x + 12 * y)) / W));
  const disc = await draw("FFT Polar Heatmap", square, { scale: 1 });
  const dots = [];
  for (let i = 0; i < W * W; i++)
    if (disc(i % W, Math.floor(i / W)) > 120)
      dots.push(`${(i % W) - 32},${Math.floor(i / W) - 32}`);
  if (dots.join(" ") !== "-5,-12 0,0 5,12") fail("FFT Polar Heatmap", `has dots at ${dots}`);

  // 10 of 32 cycles are 20 of 64 columns, in any direction. 40 bins round to that
  // ring (squared radius 97, 98, 100, 101 and 104), and the pair is two of them.
  for (const [kx, ky] of [
    [10, 0],
    [8, 6],
  ]) {
    const profile = await draw(
      "FFT Radial Profile",
      picture(W, W, (x, y) => 128 + 60 * Math.cos((TAU * (kx * x + ky * y)) / W)),
      { showGrid: false },
    );
    const top = (x: number) => {
      for (let y = 0; y < W; y++) if (profile(x, y, 1) > 90) return W - 1 - y;
      return -1;
    };
    const height = W * (1 + Math.log((2 / 40) * share ** 2) / Math.log(1e12));
    if (Math.abs(top(20) - height) > 2 || top(16) > height / 2 || top(24) > height / 2)
      fail("FFT Radial Profile", `peak of ${kx},${ky} is ${top(20)}, not ${height.toFixed(1)}`);
  }

  // Opposite halves of a full turn show the same conjugate pairs. The angles of
  // the two are rounded apart, which may move a bin on a border.
  const mixed = picture(W, W, (x, y) => 120 + ((x * x * 7 + y * y * 13 + x * y * 5) % 5));
  const logPolar = await draw("FFT Log-Polar", mixed, { fullTurn: true });
  let unlike = 0;
  for (let y = 0; y < W; y++)
    for (let x = 0; x < W / 2; x++)
      if (Math.abs(logPolar(x, y, 1) - logPolar(x + W / 2, y, 1)) > 2) unlike++;
  if (unlike > 20) fail("FFT Log-Polar", `differs from its opposite half in ${unlike} places`);

  // One wave is one bright spot, and everything else stays dark.
  const oneWave = await draw(
    "FFT Log-Polar",
    picture(W, W, (x) => 128 + 60 * Math.cos((TAU * 8 * x) / W)),
  );
  let bright = 0;
  for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) if (oneWave(x, y, 1) > 150) bright++;
  if (bright === 0 || bright > (W * W) / 4)
    fail("FFT Log-Polar", `one wave lights ${bright} of ${W * W} pixels`);

  await paddedPlots(fail);
}

/** Color at 0 to 1 between evenly spaced stops of one channel. */
function ramp(stops: number[], t: number) {
  const place = Math.min(1, Math.max(0, t)) * (stops.length - 1);
  const i = Math.min(stops.length - 2, Math.floor(place));
  return stops[i] + (stops[i + 1] - stops[i]) * (place - i);
}

// A 48 x 24 picture is padded to 64 x 32, so its plots have more bins than
// pixels. It changes along x only: its spectrum is one row, found here with a
// plain sum. Every pixel must show the strongest bin it covers.
async function paddedPlots(fail: (name: string, reason: string | null) => void) {
  const width = 48;
  const height = 24;
  const value = (x: number) => 40 + ((x * x * 29 + x * 71) % 173);
  const image = picture(width, height, value);
  // The mirrored end of the picture fades into its mirrored start.
  const padded = Array.from({ length: W }, (_, x) => {
    if (x < width) return value(x) / 255;
    const t = (x - width + 0.5) / (W - width);
    const blend = t * t * (3 - 2 * t);
    return (value(2 * width - 1 - x) * (1 - blend) + value(W - 1 - x) * blend) / 255;
  });
  const dft = (signal: number[], part: (angle: number) => number) =>
    signal.map((_, k) => signal.reduce((sum, v, x) => sum + v * part((-TAU * k * x) / W), 0) / W);
  const re = dft(padded, Math.cos);
  const im = dft(padded, Math.sin);
  const size = re.map((v, k) => Math.hypot(v, im[k]));
  const quefrency = dft(
    size.map((v) => Math.log(1 + v * W * H)),
    Math.cos,
  );
  const strongest = (values: number[], x: number) => {
    let best = 0;
    for (let k = Math.floor((x * W) / width); k < Math.floor(((x + 1) * W) / width); k++) {
      const v = values[(k + W / 2) % W];
      if (Math.abs(v) > Math.abs(best)) best = v;
    }
    return best;
  };
  const level = (v: number, range: number) =>
    (Math.sign(v) * Math.log(1 + Math.abs(v) * range)) / Math.log(1 + range);
  const signed = (middle: number, v: number) => middle + ((v > 0 ? 45 : 89) - middle) * Math.abs(v);

  const row = async (
    name: string,
    options: Options,
    channel: number,
    want: (x: number) => number,
    y = height / 2,
    first = 0,
  ) => {
    const out = await draw(name, image, { scale: 1, ...options });
    for (let x = first; x < width - first; x++)
      if (Math.abs(out(x, y, channel) - want(x)) > 3)
        return fail(name, `at ${x} of 48 is ${out(x, y, channel)}, not ${want(x).toFixed(1)}`);
  };
  await row("FFT Magnitude Plot", { colormap: "GRAYSCALE" }, 0, (x) =>
    ramp([0, 128, 255], level(strongest(size, x), 1000)),
  );
  await row("FFT Component Plot", { component: "IMAGINARY" }, 1, (x) =>
    signed(220, level(strongest(im, x), 1000)),
  );
  await row("FFT Butterfly Plot", { stage: 32, mode: "REAL" }, 1, (x) =>
    signed(200, level(strongest(re, x), 1000)),
  );
  await row("FFT Phase Plot", { weightByMagnitude: false }, 2, (x) => {
    const bin = size.indexOf(strongest(size, x));
    // Conjugate bins are equally strong. Take the one on this side of DC.
    const at = x >= width / 2 === bin < W / 2 ? bin : (W - bin) % W;
    const hue = Math.atan2(im[at], re[at]) / TAU + 0.5;
    const blue = Math.min(1, Math.max(0, Math.abs(((hue + 1 / 3) % 1) * 6 - 3) - 1));
    return 255 * (0.1 + 0.9 * blue);
  });
  // The logarithm of the empty rows is 0, which leaves 1/32 of the sum along x.
  await row(
    "FFT Cepstrum",
    { scale: 10000, suppressDC: false },
    0,
    (x) => ramp([0, 81, 183, 252, 252], level(Math.abs(strongest(quefrency, x)) / H, 10000)),
    5,
  );
  // On the disc, bin k lies 12 * k / 32 pixels from the center. The rim is faded.
  await row(
    "FFT Polar Heatmap",
    {},
    0,
    (x) => {
      const bins = size.filter(
        (_, k) => Math.floor(((k < W / 2 ? k : k - W) * 12) / 32 + 0.5) === x - width / 2,
      );
      return ramp([0, 87, 188, 249, 252], level(Math.max(...bins), 1000));
    },
    height / 2,
    width / 2 - 11,
  );
}

export async function runSpectrumContracts(): Promise<CheckResult> {
  const errors: string[] = [];
  const fail = (name: string, reason: string | null) => {
    if (reason) errors.push(`${name} ${reason}`);
  };
  if (getGLCtx()?.gl.getExtension("EXT_color_buffer_float")) await spectrum(fail);

  // z^2 keeps the unit disc. Outside, the smooth count is 1 - log2(log2 |z|)
  // for any number of steps. Red of the source is 4 times its column.
  const steps = 10;
  const julia = await draw(
    "Fractal",
    picture(W, H, (x) => 4 * x),
    {
      type: "JULIA",
      centerX: 0,
      juliaR: 0,
      juliaI: 0,
      iterations: steps,
    },
  );
  for (let i = 0; i < W * H; i++) {
    const x = i % W;
    const y = Math.floor(i / W);
    const r = (Math.hypot(x - W / 2, y - H / 2) * 3) / W;
    if (Math.abs(r - 1) < 0.03) continue;
    const want = r < 1 ? 0 : 4 * ((((1 - Math.log2(Math.log2(r))) / steps) * W) % W);
    // The column is rounded down.
    if (Math.abs(julia(x, y) - want) > 4.5) {
      fail("Fractal", `at |z| ${r.toFixed(2)} is ${julia(x, y)}, not ${want.toFixed(1)}`);
      break;
    }
  }
  for (const [centerX, centerY, inside] of [
    [-1, 0, true],
    [-0.12, 0.74, true],
    [0.3, 0, false],
    [-0.75, 0.3, false],
  ] as const) {
    const out = await draw(
      "Fractal",
      picture(W, H, () => 200),
      { centerX, centerY },
    );
    if ((out(W / 2, H / 2) === 0) !== inside) fail("Fractal", `misplaced ${centerX}+${centerY}i`);
  }

  // Gradient noise is 0, mid-gray, at its lattice points, in every octave.
  const noise = (options: Options) =>
    draw(
      "Noise Generator",
      picture(128, 128, () => 0),
      { mix: 1, scale: 16, ...options },
    );
  const perlin = await noise({});
  for (let i = 0; i < 64; i++)
    if (Math.abs(perlin((i % 8) * 16, (i >> 3) * 16) - 128) > 1)
      fail("Noise Generator", "Perlin moved off its lattice");
  // Along the diagonal the simplex lattice repeats every 1/sqrt(3) of the scale.
  const simplex = await noise({ type: "SIMPLEX", scale: 26, octaves: 1 });
  for (let i = 0; i < 128; i += 15)
    if (Math.abs(simplex(i, i) - 128) > 4) fail("Noise Generator", "Simplex moved off its lattice");
  // A distance changes by at most the distance moved, also between cells while
  // the points wander.
  for (const _frameIndex of [0, 31]) {
    const worley = await noise({ type: "WORLEY", octaves: 1, _frameIndex });
    let jump = 0;
    for (let y = 0; y < 128; y++)
      for (let x = 1; x < 128; x++)
        jump = Math.max(jump, Math.abs(worley(x, y) - worley(x - 1, y)));
    if (jump > 255 / 16 + 1) fail("Noise Generator", `Worley has a seam of ${jump} levels`);
  }

  // One tap at full strength reads the source at the variation of the place,
  // and a quarter of a black tint is 0. Red is the column and green the row.
  const map = picture(
    W,
    H,
    (x) => 4 * x,
    (_, y) => 8 * y,
  );
  for (const [variation, at] of [
    [
      "SWIRL",
      (x: number, y: number) => {
        const r = x * x + y * y;
        return [x * Math.sin(r) - y * Math.cos(r), x * Math.cos(r) + y * Math.sin(r)];
      },
    ],
    ["SPHERICAL", (x: number, y: number) => [x / (x * x + y * y), y / (x * x + y * y)]],
  ] as const) {
    const out = await draw("Fractal Flame", map, {
      variation,
      amount: 1,
      taps: 1,
      zoom: 1,
      tint: [0, 0, 0],
    });
    const pixel = (v: number, size: number) => Math.min(size - 1, Math.max(0, v * size - 0.5));
    for (let i = 0; i < W * H; i++) {
      const x = i % W;
      const y = Math.floor(i / W);
      const [u, v] = at((((x + 0.5) / W) * 2 - 1) * 2, ((y + 0.5) / H) * 2 - 1);
      const red = 0.75 * 4 * pixel(u / 4 + 0.5, W);
      const green = 0.75 * 8 * pixel(v / 2 + 0.5, H);
      if (Math.abs(out(x, y) - red) > 2 || Math.abs(out(x, y, 1) - green) > 2) {
        fail("Fractal Flame", `${variation} read the wrong place for ${x},${y}`);
        break;
      }
    }
  }
  return errors.length ? { ok: false, reason: errors.join("; ") } : { ok: true };
}
