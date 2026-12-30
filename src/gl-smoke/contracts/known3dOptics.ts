import { filterIndex, filterList } from "@gyng/ditherer-filters";
import { canvasPixels } from "../fixtures";
import type { CheckResult, FilterLike } from "../types";

// The answers come from optics and geometry, worked out here and not taken from the
// shaders. The picture is wide and has odd sides, which exposes flips and swapped axes.
const W = 101;
const H = 67;

type Color = [number, number, number];

const picture = (color: (x: number, y: number) => Color | number, alpha = 255) => {
  const image = new ImageData(W, H);
  for (let i = 0; i < W * H; i++) {
    const c = color(i % W, Math.floor(i / W));
    image.data.set([...(typeof c === "number" ? [c, c, c] : c), alpha], 4 * i);
  }
  return image;
};

const draw = (name: string, image: ImageData, options: Record<string, unknown>) => {
  const entry = filterList.find((e) => e.displayName === name);
  const filter = (entry?.filter ?? filterIndex[name]) as FilterLike;
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  canvas.getContext("2d")!.putImageData(image, 0, 0);
  const pixels = canvasPixels(
    filter.func(canvas, {
      ...filter.defaults,
      _webglAcceleration: true,
      _wasmAcceleration: false,
      _linearize: false,
      _frameIndex: 0,
      ...options,
    }) as HTMLCanvasElement,
  );
  if (!pixels) throw new Error(`${name} gave no picture`);
  return (x: number, y: number, channel = 0) => pixels[4 * (y * W + x) + channel];
};

/** The reflected light of a film in air, as linear screen colors, from the whole spectrum. */
const filmColor = (nanometers: number, index: number, cosine: number) => {
  // Observer of 1931 by Wyman, Sloan and Shirley.
  const lobe = (l: number, middle: number, a: number, b: number) =>
    Math.exp(-0.5 * ((l - middle) * (l < middle ? a : b)) ** 2);
  const path = 2 * nanometers * Math.sqrt(index ** 2 - 1 + cosine ** 2);
  const seen = [0, 0, 0];
  const white = [0, 0, 0];
  for (let l = 380; l <= 780; l += 4) {
    const reflected = Math.sin((Math.PI * path) / l) ** 2;
    [
      1.056 * lobe(l, 599.8, 0.0264, 0.0323) +
        0.362 * lobe(l, 442, 0.0624, 0.0374) -
        0.065 * lobe(l, 501.1, 0.049, 0.0382),
      0.821 * lobe(l, 568.8, 0.0213, 0.0247) + 0.286 * lobe(l, 530.9, 0.0613, 0.0322),
      1.217 * lobe(l, 437, 0.0845, 0.0278) + 0.681 * lobe(l, 459, 0.0385, 0.0725),
    ].forEach((weight, i) => {
      seen[i] += weight * reflected;
      white[i] += weight;
    });
  }
  const [X, Y, Z] = seen.map((v, i) => (v / white[i]) * [0.9505, 1, 1.089][i]);
  return [
    3.2406 * X - 1.5372 * Y - 0.4986 * Z,
    -0.9689 * X + 1.8758 * Y + 0.0415 * Z,
    0.0557 * X - 0.204 * Y + 1.057 * Z,
  ].map((v) => Math.max(0, Math.min(1, v)));
};

/** The angle by which a hole that does not spin bends light, for a distance in its masses. */
const deflection = (b: number) => {
  const nearest = ((2 * b) / Math.sqrt(3)) * Math.cos(Math.acos((-3 * Math.sqrt(3)) / b) / 3);
  let angle = 0;
  const steps = 2000;
  for (let i = 0; i < steps; i++) {
    const t = (((i + 0.5) / steps) * Math.PI) / 2;
    const u = Math.sin(t) / nearest;
    angle +=
      (Math.cos(t) / nearest / Math.sqrt(1 / b ** 2 - u ** 2 + 2 * u ** 3)) * (Math.PI / 2 / steps);
  }
  return 2 * angle - Math.PI;
};

export async function runOpticsContracts(): Promise<CheckResult> {
  const errors: string[] = [];
  const near = (what: string, got: number, wanted: number, tolerance: number) => {
    if (!(Math.abs(got - wanted) <= tolerance))
      errors.push(`${what}: ${got.toFixed(2)} instead of ${wanted.toFixed(2)}`);
  };
  const holds = (what: string, isTrue: boolean) => {
    if (!isTrue) errors.push(what);
  };
  const places = picture((x, y) => [x, y, 0]);

  // An even slope of glass moves the picture by Snell's law, and red least.
  const slope = draw(
    "Glass Surface",
    picture((x) => x + 20),
    {
      sourceInfluence: 1,
      thickness: 80,
      ior: 1.5,
      dispersion: 0.9,
      roughness: 0,
    },
  );
  const tilt = Math.atan((2 / 255) * 80);
  [1.35, 1.5, 1.65].forEach((index, channel) => {
    const moved = 80 * Math.tan(tilt - Math.asin(Math.sin(tilt) / index));
    near(`Glass Surface moves color ${channel}`, slope(40, 30, channel) - 60, moved, 1);
  });

  // On flat ground the mirror image of the eye lies below the middle, so the ground shows a wall
  // beside it up to the place where the ray just passes over its top.
  const wall = draw(
    "Relief Reflections",
    picture((x) => (x >= 80 ? 255 : 0)),
    {
      depth: 80,
      distance: 180,
      steps: 64,
      roughness: 0,
      reflectivity: 1,
      skyTop: [0, 255, 0],
      skyBottom: [0, 255, 0],
    },
  );
  const passes = (x: number) => (80 - x) / ((0.35 * (x + 0.5 - W / 2)) / W) > 160;
  // Green is the sky. At its foot the wall is as dark as it is low, but gray.
  for (let x = 52; x < 79; x++)
    if (passes(x - 1) === passes(x + 1) && wall(x, 33, 1) - wall(x, 33) > 50 !== passes(x))
      errors.push(
        `Relief Reflections: the ground at ${x} ${passes(x) ? "shows" : "misses"} the wall`,
      );

  // Rays leave a bright place away from the light, and fog drifts instead of flickering.
  const spot = picture((x, y) => (Math.abs(x - 50) < 3 && Math.abs(y - 33) < 3 ? 255 : 0));
  const rays = { lightX: 0.1, lightY: 0.5, density: 1, exposure: 0.2 };
  const shaft = draw("Volumetric Light", spot, { ...rays, noise: 0 });
  holds(
    "Volumetric Light: the ray is not on the side away from the light",
    shaft(75, 33) > 60 && shaft(30, 33) === 0 && shaft(75, 10) === 0,
  );
  const bright = picture(() => 255);
  const [now, next, later] = [0, 1, 30].map((_frameIndex) =>
    draw(
      "Volumetric Light",
      picture((x) => (x < 20 ? 255 : 0)),
      {
        ...rays,
        exposure: 0.02,
        noise: 1,
        _frameIndex,
      },
    ),
  );
  const change = (a: typeof now, b: typeof now) => {
    let sum = 0;
    for (let y = 0; y < H; y++) for (let x = 25; x < W; x++) sum += Math.abs(a(x, y) - b(x, y));
    return sum;
  };
  holds("Volumetric Light: the fog flickers", change(now, next) * 8 < change(now, later));

  // The exact angle, also close to the hole, where light bends without end.
  const hole = draw("Black Hole Lens", places, {
    mass: 0.5,
    horizon: 0.12,
    discRadius: 0.7,
    discTint: [0, 0, 0],
    exposure: 1,
  });
  const screen = (0.5 * 0.03) / (4 * (0.12 / 27 ** 0.5));
  for (const x of [61, 63, 67, 75, 90]) {
    const b = (x + 0.5 - W / 2) / H;
    const from = b - screen * deflection((b / 0.12) * 27 ** 0.5);
    const shown = -Math.log(1 - hole(x, 33) / 255) * 255;
    near(`Black Hole Lens at ${x}`, shown, 50 + from * H, 2);
  }
  holds("Black Hole Lens: the shadow is not black", hole(50, 33) + hole(56, 33) === 0);

  // The disc may not be wound up into noise in the end.
  const [fresh, old] = [0, 90000].map((_frameIndex) => {
    const disc = draw("Black Hole Lens", places, { discWidth: 0.1, _frameIndex });
    let sum = 0;
    for (let y = 1; y < H; y++)
      for (let x = 20; x < 80; x++) sum += Math.abs(disc(x, y) - disc(x, y - 1));
    return sum;
  });
  holds(`Black Hole Lens: the disc turns into noise, ${fresh} to ${old}`, old < 1.5 * fresh);

  // At column 35 the ripple of the film is level.
  const cosine = 0.8 / Math.hypot(1, 0.8);
  for (const thickness of [80, 200, 420, 700, 1100]) {
    const film = draw(
      "Thin-Film Iridescence",
      picture(() => 100),
      {
        thickness,
        variation: 0,
        ior: 1.4,
        intensity: 1,
        roughness: 0,
      },
    );
    filmColor(thickness, 1.4, cosine).forEach((wanted, channel) =>
      near(
        `Thin-Film Iridescence of ${thickness} nm, color ${channel}`,
        (film(35, 33, channel) / 100 - 0.35) / 1.25,
        wanted,
        0.17,
      ),
    );
  }

  // Beer-Lambert: two more of thickness let e² times less through.
  const [thin, thick] = [1, 3].map((thickness) =>
    draw(
      "Subsurface Wax",
      picture(() => 0),
      { thickness, translucency: 0, backlight: 3 },
    ),
  );
  near("Subsurface Wax absorbs", Math.log(thin(50, 33) / Math.max(0.1, thick(50, 33))), 2, 0.12);
  const wax = draw("Subsurface Wax", spot, { lightAngle: 0, backlight: 0, translucency: 1 });
  holds(
    "Subsurface Wax: light from the right does not spread to the left",
    wax(40, 33) > 4 && wax(60, 33) === 0,
  );

  // Three pixels from a wall of ten: 10/3 straight ahead, and 10/4 along both diagonals.
  const [corner, wide] = [12, 120].map((radius) =>
    draw(
      "Cone-Traced AO",
      picture((x) => (x >= 60 ? 255 : 0)),
      {
        height: 10,
        radius,
        bias: 0,
        strength: 0.5,
        mode: "AO_ONLY",
      },
    ),
  );
  holds("Cone-Traced AO: a wider search loses the wall", wide(59, 33) <= corner(59, 33) + 1);
  near("Cone-Traced AO", corner(57, 33), 255 * Math.exp((-0.5 * (10 / 3 + 5)) / 8), 1);
  holds("Cone-Traced AO: open ground is not white", corner(60, 33) + corner(20, 33) === 510);

  // The ray bends at the base, so its angle there says where each color comes from.
  const prism = draw(
    "Chromatic Prism Tracer",
    picture((x) => 2 * x),
    {
      size: 0.8,
      ior: 1.6,
      dispersion: 2,
      reflections: 0,
      blend: 1,
    },
  );
  [1.44, 1.6, 1.76].forEach((index, channel) => {
    const down = 0.8 * H * Math.tan(Math.PI / 6);
    const aside = down * Math.tan(Math.asin(Math.sin((39.81 * Math.PI) / 180) / index));
    near(`Chromatic Prism Tracer, color ${channel}`, prism(50, 33, channel) / 2, 50 + aside, 0.8);
  });
  const even = draw(
    "Chromatic Prism Tracer",
    picture(() => 120),
    { size: 0.8, reflections: 4 },
  );
  near("Chromatic Prism Tracer keeps light", even(50, 33), 120, 1);

  // What falls to the right faces right.
  const falls = picture((x) => 230 - 2 * x, 128);
  const [fromRight, fromLeft] = [0, 180].map((lightAngle) =>
    draw("Image Fossil", falls, { lightAngle, depth: 12 }),
  );
  holds("Image Fossil is lit from the wrong side", fromRight(50, 33) > fromLeft(50, 33) + 10);
  holds("Image Fossil lost what is cut out", fromRight(50, 33, 3) === 128);

  let delayed = 0;
  for (let frame = 0; frame < 9; frame++)
    delayed = draw(
      "Delay",
      picture(() => frame * 20),
      {
        frames: 3,
        _isAnimating: true,
        _frameIndex: frame,
        _chainEntryId: "known-optics",
        _chainIndex: 0,
      },
    )(50, 33);
  near("Delay of 3 at frame 8", delayed, 100, 0);

  // Perona and Malik, in double precision. What leaves one pixel arrives at the next.
  const rough = picture((x, y) => ((x * 7 + y * 13) % 31) + (x > 50 ? 120 : 40));
  for (const conductance of ["EXP", "QUADRATIC"]) {
    let grid = Array.from({ length: W * H }, (_, i) => rough.data[4 * i]);
    for (let round = 0; round < 6; round++)
      grid = grid.map((v, i) => {
        const [x, y] = [i % W, Math.floor(i / W)];
        let flow = 0;
        for (const [dx, dy] of [
          [1, 0],
          [-1, 0],
          [0, 1],
          [0, -1],
        ]) {
          if (x + dx < 0 || x + dx >= W || y + dy < 0 || y + dy >= H) continue;
          const d = grid[i + dx + dy * W] - v;
          flow +=
            d * (conductance === "EXP" ? Math.exp(-((d / 25) ** 2)) : 1 / (1 + (d / 25) ** 2));
        }
        return v + 0.2 * flow;
      });
    const options = { iterations: 6, kappa: 25, lambda: 0.2, conductance };
    const smooth = draw("Anisotropic diffusion", rough, options);
    const worst = Math.max(...grid.map((v, i) => Math.abs(v - smooth(i % W, Math.floor(i / W)))));
    near(`Anisotropic diffusion ${conductance}, largest error`, worst, 0, 1);
  }

  // Gradient noise is zero at every corner of its grid, and no seed repeats itself.
  for (const seed of [0, 42]) {
    const noise = draw("Color gradient noise", bright, {
      scale: 8,
      color1: [0, 0, 0],
      color2: [255, 255, 255],
      mix: 1,
      seed,
    });
    let corners = 0;
    let repeats = 0;
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W - 32; x++) {
        if (x % 8 === 0 && y % 8 === 0) corners = Math.max(corners, Math.abs(noise(x, y) - 128));
        repeats += Math.abs(noise(x, y) - noise(x + 32, y)) < 2 ? 1 : 0;
      }
    near(`Color gradient noise ${seed} at the corners`, corners, 0, 1);
    holds(`Color gradient noise ${seed} repeats`, repeats < 0.5 * H * (W - 32));
  }

  const off = { brightness: 0, second: false, ambient: 1, surface: "BRIGHTNESS" };
  for (const value of [90, 200, 255])
    near(
      `Relight of ${value} with only room light`,
      draw(
        "Relight",
        picture(() => value),
        off,
      )(50, 33),
      value,
      1,
    );
  const lamp = { ...off, ambient: 0, brightness: 1, lightX: 0.3, lightY: 0.7, material: "MATTE" };
  const pool = draw(
    "Relight",
    picture(() => 128),
    lamp,
  );
  let top = [0, 0];
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) if (pool(x, y) > pool(top[0], top[1])) top = [x, y];
  near("Relight is brightest across", top[0], 0.3 * W, 3);
  near("Relight is brightest down", top[1], 0.7 * H, 3);
  const post = picture((x) => (x > 45 && x < 52 ? 230 : 40));
  const side = {
    ...lamp,
    lightX: 0,
    lightY: 0.5,
    lightHeight: 0.1,
    brightness: 4,
    depth: 2,
    detail: 0,
  };
  const [open, shaded] = [0, 1].map((shadows) => draw("Relight", post, { ...side, shadows }));
  holds(
    "Relight: the shadow is not behind what stands in the light",
    shaded(62, 33) < open(62, 33) * 0.6 && Math.abs(shaded(30, 33) - open(30, 33)) <= 1,
  );

  const [nearer, farther, cut] = [{}, { show: "FAR" }, { layers: 4 }].map((options) =>
    draw("Depth Map", spot, options),
  );
  let isOpposite = true;
  let isCut = true;
  for (let i = 0; i < W * H; i += 7) {
    const [x, y] = [i % W, Math.floor(i / W)];
    isOpposite &&= Math.abs(nearer(x, y) + farther(x, y) - 255) <= 1;
    isCut &&= cut(x, y) % 85 === 0;
  }
  holds("Depth Map: far is not the opposite of near", isOpposite);
  holds("Depth Map: four layers have other depths", isCut);

  // A slope that rises by one level a pixel. Green is up, unless it is turned around.
  const lean = Math.atan((4 * 0.5 * H) / 255);
  const facing = { surface: "BRIGHTNESS", strength: 4, smoothness: 1, detail: 0 };
  const wanted = 127.5 * (1 - Math.sin(lean));
  near(
    "Normal Map rising to the right",
    draw(
      "Normal Map",
      picture((x) => x + 20),
      facing,
    )(50, 33),
    wanted,
    5,
  );
  const downhill = picture((_, y) => y + 20);
  near(
    "Normal Map rising downward",
    draw("Normal Map", downhill, facing)(50, 33, 1),
    255 - wanted,
    5,
  );
  const turned = draw("Normal Map", downhill, { ...facing, flipGreen: true });
  near("Normal Map for DirectX", turned(50, 33, 1), wanted, 5);

  // One window of 84%, half see-through, holds the whole last picture.
  const call = (alpha: number, last: ImageData) =>
    draw(
      "Infinite call windows",
      picture(() => 0, alpha),
      {
        depth: 1,
        scalePerDepth: 0.84,
        drift: 0,
        mix: 0.5,
        uiChrome: false,
        digitalDegrade: 0,
        _prevOutput: last.data,
        _frameIndex: 1,
      },
    );
  const pane = call(
    255,
    picture((x, y) => [2 * x, 3 * y, 255]),
  );
  for (const [x, y] of [
    [12, 10],
    [50, 33],
    [88, 55],
  ]) {
    near(`Infinite call windows, column at ${x}`, pane(x, y), (x + 0.5 - 8) / 0.84 - 0.5, 1.5);
    near(
      `Infinite call windows, row at ${y}`,
      pane(x, y, 1) / 1.5,
      (y + 0.5 - 5.5) / 0.84 - 0.5,
      1.5,
    );
  }
  holds("Infinite call windows: the window is too large", pane(6, 33, 2) + pane(50, 3, 2) === 0);
  const clear = call(0, bright);
  holds("Infinite call windows filled what is cut out", clear(2, 2, 3) === 0);
  near("Infinite call windows over nothing", clear(50, 33), 255, 1);

  return errors.length ? { ok: false, reason: errors.join("; ") } : { ok: true };
}
