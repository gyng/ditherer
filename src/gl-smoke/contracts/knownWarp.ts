import { filterIndex, filterList } from "@gyng/ditherer-filters";
import { canvasPixels } from "../fixtures";
import type { CheckResult, FilterLike } from "../types";

// Red holds the column and green the row, so the output says which place of the
// picture each pixel shows. Every answer below comes from the definition of the
// warp, in pixel centers, and not from the shader. The picture is wide and has
// odd sides, which exposes swapped axes, flips and shifts of half a pixel.
const W = 101;
const H = 67;
const { PI } = Math;

type Color = [number, number, number];
type Place = [number, number];

const picture = (color: (x: number, y: number) => Color, width = W, height = H) => {
  const image = new ImageData(width, height);
  for (let i = 0; i < width * height; i++)
    image.data.set([...color(i % width, Math.floor(i / width)), 255], 4 * i);
  return image;
};
const gray = (value: number, width = W, height = H) =>
  picture(() => [value, value, value], width, height);

const draw = (name: string, image: ImageData, options: Record<string, unknown>) => {
  const entry = filterList.find((e) => e.displayName === name);
  const filter = (entry?.filter ?? filterIndex[name]) as FilterLike;
  const canvas = document.createElement("canvas");
  canvas.width = image.width;
  canvas.height = image.height;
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
  return pixels;
};

const mod = (a: number, b: number) => a - b * Math.floor(a / b);
const turn = (x: number, y: number, a: number): Place => [
  x * Math.cos(a) - y * Math.sin(a),
  x * Math.sin(a) + y * Math.cos(a),
];

export async function runWarpContracts(): Promise<CheckResult> {
  const errors: string[] = [];
  const places = picture((x, y) => [x, y, 0]);

  // One level is rounding to a byte plus the 8-bit weights of the sampler.
  const warp = (
    name: string,
    options: Record<string, unknown>,
    from: (x: number, y: number) => Place | null,
    tolerance = 1,
  ) => {
    const out = draw(name, places, options);
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const place = from(x, y);
        if (!place) continue;
        const [u, v] = place;
        const [r, g] = out.subarray(4 * (y * W + x));
        const wanted = [Math.max(0, Math.min(W - 1, u)), Math.max(0, Math.min(H - 1, v))];
        if (Math.hypot(r - wanted[0], g - wanted[1]) > tolerance * Math.SQRT2)
          return errors.push(
            `${name} shows ${r},${g} at ${x},${y} instead of ${wanted.map((n) => n.toFixed(1))}`,
          );
      }
    return 0;
  };
  const same = (x: number, y: number): Place => [x, y];

  // The logarithm of the radius wraps, and the angle leans with it.
  warp("Droste spiral", { twist: 0.3, rInner: 10, rOuter: 30, angle: 30 }, (x, y) => {
    const [dx, dy] = [x - W / 2, y - H / 2];
    const r = Math.hypot(dx, dy);
    const round = Math.log(r / 10) / Math.log(3);
    // The jump between two rounds may fall on either side.
    if (Math.abs(round - Math.round(round)) < 0.01) return null;
    const a = Math.atan2(dy, dx) + 0.3 * Math.log(r) + PI / 6;
    const at = 10 * 3 ** mod(round, 1);
    return [W / 2 + at * Math.cos(a), H / 2 + at * Math.sin(a)];
  });

  // z → z^(1 - i·twist·log(shrink)/2π): one round leads into the next copy.
  for (const [shrink, twist, x0, y0] of [
    [4, 1, 0.5, 0.5],
    [2.5, -2, 0.6, 0.4],
  ])
    warp("Print Gallery", { shrink, twist, x: x0, y: y0, frame: 0, speed: 0 }, (x, y) => {
      const [cx, cy] = [W * x0, H * y0];
      const [dx, dy] = [x + 0.5 - cx, y + 0.5 - cy];
      if (Math.hypot(dx, dy) < 4) return null;
      const lean = (twist * Math.log(shrink)) / (2 * PI);
      const l = Math.log(Math.hypot(dx, dy) / (H / 2));
      const a = Math.atan2(dy, dx);
      const r = (Math.exp(l + a * lean) * H) / 2;
      let q: Place = [r * Math.cos(a - l * lean), r * Math.sin(a - l * lean)];
      const room = ([u, v]: Place) => Math.min(u + cx, W - u - cx, v + cy, H - v - cy);
      const scaled = (by: number): Place => [q[0] * by, q[1] * by];
      while (room(q) < 0) q = scaled(1 / shrink);
      while (room(scaled(shrink)) >= 0) q = scaled(shrink);
      // Right at the edge of a copy, either of the two is right.
      if (room(q) < 1 || room(scaled(shrink)) > -1) return null;
      return [q[0] + cx - 0.5, q[1] + cy - 0.5];
    });
  // The angle at the vanishing point is undefined. NaN showed as the first pixel.
  const odd = picture((x, y) => [x, y, 0], 201, 133);
  const eye = draw("Print Gallery", odd, { twist: 0, frame: 0, speed: 0 });
  if (eye[4 * (66 * 201 + 100)] + eye[4 * (66 * 201 + 100) + 1] === 0)
    errors.push("Print Gallery lost its vanishing point");

  // A round rib magnifies about its own axis by 1 - 2·bend. The random tint of a
  // rib is up to 2%, so allow for that on the largest coordinates.
  warp(
    "Fluted Glass",
    { bend: 0.8, frost: 0, split: 0, shine: 0, width: 20, angle: 30 },
    (x, y) => {
      const [u, v] = turn(x + 0.5 - W / 2, y + 0.5 - H / 2, PI / 6);
      const place = mod(u / 20, 1);
      if (place < 0.06 || place > 0.94) return null;
      const axis = (Math.floor(u / 20) + 0.5) * 20;
      const [a, b] = turn(axis + (u - axis) * (1 - 1.6), v, -PI / 6);
      return [a + W / 2 - 0.5, b + H / 2 - 0.5];
    },
    3,
  );

  warp("Heat Haze", { strength: 0, where: "ALL" }, same, 0);
  // Hot ground bends the bottom and leaves the top alone.
  const haze = draw("Heat Haze", places, { strength: 30, where: "GROUND" });
  const moved = (from: number, to: number) => {
    let most = 0;
    for (let y = from; y < to; y++)
      for (let x = 15; x < W - 15; x++) most = Math.max(most, Math.abs(haze[4 * (y * W + x)] - x));
    return most;
  };
  if (moved(0, 14) > 0 || moved(50, H) < 5 || moved(50, H) > 30)
    errors.push(`Heat Haze moved the top by ${moved(0, 14)} and the ground by ${moved(50, H)}`);

  warp("Rhythmic Wobble", { amountX: 0, amountY: 0, rotation: 0, zoomJitter: 0 }, same, 0);
  // Its phases at frame zero, about the middle of the picture.
  warp("Rhythmic Wobble", { amountX: 0, amountY: 0, rotation: 12, zoomJitter: 0.25 }, (x, y) => {
    const angle = ((Math.sin(2.73) + 0.45 * Math.cos(2.73 * 1.87)) * 12 * PI) / 180;
    const zoom = 1 + 0.25 * Math.sin(4.12);
    const [a, b] = turn((x - 50) / zoom, (y - 33) / zoom, angle);
    return [50 + a, 33 + b];
  });

  // A copy is resampled and has soft edges, so skip those.
  warp(
    "Picture in Picture",
    { x: 0.6, y: 0.4, size: 0.4, angle: 30, corners: 0, border: 0 },
    (x, y) => {
      const [u, v] = turn(x + 0.5 - W * 0.6, y + 0.5 - H * 0.4, -PI / 6);
      const far = Math.max(Math.abs(u) - W * 0.2, Math.abs(v) - H * 0.2);
      if (Math.abs(far) < 2.5) return null;
      return far > 0 ? [x, y] : [u / 0.4 + W / 2 - 0.5, v / 0.4 + H / 2 - 0.5];
    },
  );

  // The picture is a ramp, so its slope and with it the bend is the same all over:
  // central differences of the luminance over two pixels.
  const slope = [(2 * 0.2126) / 255, (2 * 0.7152) / 255];
  const within = (margin: number, x: number, y: number) =>
    x >= margin && y >= margin && x < W - margin && y < H - margin;
  // Red bends twice as far as green at full dispersion.
  warp(
    "Refractive Glass",
    { refraction: 48, relief: 8, roughness: 0, dispersion: 1, highlight: 0 },
    (x, y) => (within(5, x, y) ? [x + slope[0] * 768, y + slope[1] * 384] : null),
  );
  warp("Refractive Glass", { refraction: 0, highlight: 0 }, same, 0);
  // Slopes over 2 and 0.6 times 8 pixels add up to 3.4. A ramp does not focus.
  warp("Caustics", { scale: 60, ior: 4 }, (x, y) =>
    within(13, x, y) ? [x - slope[0] * 816, y - slope[1] * 816] : null,
  );
  warp("Caustics", { ior: 0 }, same, 0);
  // A bright bump is a convex lens: light in the middle, shadow around it.
  const bump = picture((x, y) => {
    const v = 60 + 120 * Math.exp(-((x - 50) ** 2 + (y - 20) ** 2) / 128);
    return [v, v, v];
  });
  const web = draw("Caustics", bump, { scale: 1, ior: 2 });
  const change = (y: number) => web[4 * (y * W + 50)] - bump.data[4 * (y * W + 50)];
  if (change(20) < 40 || change(36) > -4)
    errors.push(`Caustics changed the peak by ${change(20)} and its foot by ${change(36)}`);

  // Turbulence reads the same noise in every renderer. Zero leaves the picture alone.
  warp("Turbulence", { strength: 0 }, same, 0);
  const hash = (x: number, y: number, seed: number) => {
    const mixed = (seed + Math.imul(x, 374761393) + Math.imul(y, 668265263)) >>> 0;
    const h = Math.imul(mixed ^ (mixed >>> 13), 1274126177) >>> 0;
    return (((h ^ (h >>> 16)) >>> 0) / 4294967295) * 2 - 1;
  };
  // At the corners of its grid, one octave of noise is the hash itself.
  warp("Turbulence", { scale: 10, strength: 20, octaves: 1, seed: 7 }, (x, y) =>
    x % 10 || y % 10
      ? null
      : [x + 20 * hash(x / 10, y / 10, 7), y + 20 * hash(x / 10, y / 10, 507)],
  );

  // Half of what is there stays and 1/t of the rest comes from t pixels back.
  const dot = picture((x, y) => (x === 50 && y === 33 ? [255, 255, 255] : [0, 0, 0]));
  const total = 1 + 1 / 2 + 1 / 3 + 1 / 4;
  for (const [direction, dx, dy] of [
    [0, 1, 0],
    [90, 0, 1],
    [180, -1, 0],
  ]) {
    const out = draw("Smudge", dot, { strength: 4, direction });
    const trail = [-1, 0, 1, 2, 3, 4, 5].map((t) => out[4 * ((33 + t * dy) * W + 50 + t * dx)]);
    const wanted = [0, 127.5, ...[1, 2, 3, 4].map((t) => 127.5 / t / total), 0];
    if (trail.some((v, i) => Math.abs(v - wanted[i]) > 1))
      errors.push(`Smudge toward ${direction}° left ${trail}`);
  }

  // Blue moves both axes by up to the strength, each from the pixel's own place.
  const map = (at: (x: number, y: number) => boolean) =>
    picture((x, y) => [x, y, at(x, y) ? 255 : 0]);
  const push = (image: ImageData, blurRadius: number, x: number, y: number) => {
    const out = draw("Displacement map XY", image, {
      strength: 10,
      blurRadius,
      channelX: 2,
      channelY: 2,
    });
    return [out[4 * (y * W + x)] - x, out[4 * (y * W + x) + 1] - y].join();
  };
  const lower = map((_, y) => y >= 20);
  const right = map((x) => x >= 40);
  const pushed = [
    push(lower, 0, 50, 12),
    push(lower, 0, 50, 40),
    push(lower, 5, 50, 12),
    push(lower, 5, 50, 40),
    push(right, 5, 20, 30),
    push(right, 5, 60, 30),
  ];
  if (pushed.join(" ") !== "-10,-10 10,10 -10,-10 10,10 -10,-10 10,10")
    errors.push(`Displacement map XY moved by ${pushed.join(" ")}`);

  // The page rolls over a cylinder: flat, then once around half of it, then flat
  // again, upside down and two radii higher. Blue is full, so it holds the shade.
  const [tilt, radius, amount] = [0.2, 12, 0.5];
  const page = picture((x, y) => [x, y, 200]);
  const curled = draw("Page Curl", page, {
    corner: "BL",
    tilt,
    radius,
    amount,
    through: 1,
    under: [0, 0, 0],
    speed: 0,
  });
  const share = 0.22 + 0.4 * tilt;
  const length = Math.hypot(1 - share, share);
  const [ox, oy] = [-(1 - share) / length, share / length];
  const line = (W * -ox + H * oy) * amount;
  search: for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const beyond = (x + 0.5) * ox + (y + 0.5 - H) * oy + line;
      const on = (along: number): Place | null => {
        const [u, v] = [x + 0.5 + ox * (along - beyond), y + 0.5 + oy * (along - beyond)];
        return u >= 0 && v >= 0 && u <= W && v <= H ? [u - 0.5, v - 0.5] : null;
      };
      const a = Math.asin(Math.max(0, Math.min(1, beyond / radius)));
      const top = beyond > radius ? null : on(radius * (PI - a) + Math.max(0, -beyond));
      const place = top ?? (beyond > radius ? null : on(beyond > 0 ? radius * a : beyond));
      const [r, g, b] = curled.subarray(4 * (y * W + x));
      const gain = 200 / b;
      // Dark parts have few levels, so undoing their shade is too coarse to compare.
      if (place ? b < 100 : true) {
        if (place || b === 0) continue;
      } else if (Math.hypot(r * gain - place![0], g * gain - place![1]) < 2.5) continue;
      errors.push(`Page Curl shows ${r},${g},${b} at ${x},${y} instead of ${place}`);
      break search;
    }

  // Follow each slab to the bright pixel it was pushed out from.
  const slabs = picture((x, y) => {
    const v = (x * 7 + y * 13) % 97 < 6 ? 200 : 20 + (x % 50);
    return [v, v, v];
  });
  for (const [direction, sx, sy] of [
    ["NE", 1, -1],
    ["SW", -1, 1],
  ] as const) {
    const out = draw("Isometric Extrude", slabs, {
      depth: 4,
      direction,
      shadeFalloff: 1,
      shadowColor: [90, 0, 0],
    });
    const at = (x: number, y: number) =>
      x < 0 || y < 0 || x >= W || y >= H ? 0 : slabs.data[4 * (y * W + x)];
    const wrong = out.findIndex((v, i) => {
      if (i % 4 !== 1) return false;
      const [x, y] = [(i >> 2) % W, Math.floor((i >> 2) / W)];
      const from = [0, 1, 2, 3, 4].find((d) => at(x - sx * d, y - sy * d) >= 110);
      return Math.abs(v - (from ? 0 : at(x, y))) > 1;
    });
    if (wrong >= 0) errors.push(`Isometric Extrude misplaced a wall toward ${direction}`);
  }
  // "At least this bright" includes a gray that equals the threshold.
  const missed = [95, 99, 110, 143, 190, 245, 253].filter((v) => {
    const raised = draw("Isometric Extrude", gray(v, 2, 2), {
      threshold: v,
      shadowColor: [0, 0, 0],
    });
    const lower_ = draw("Isometric Extrude", gray(v - 1, 2, 2), { threshold: v });
    const step = picture((x) => (x ? [0, 0, 0] : [v, v, v]), 2, 2);
    const wall = draw("Isometric Extrude", step, {
      threshold: v,
      direction: "SE",
      shadowColor: [0, 0, 255],
    });
    return raised[0] !== v || lower_[0] !== v - 1 || wall[4 * 3 + 2] < 200;
  });
  if (missed.length) errors.push(`Isometric Extrude left grays ${missed} at the threshold flat`);

  // Rows are equal steps of latitude, with a dark gap between each two.
  for (const tiles of [6, 7]) {
    const size = 201;
    const ball = draw("Mirror Ball", gray(255, size, size), {
      tiles,
      spots: 0,
      dim: 0,
      speed: 0,
      size: 1,
    });
    const brightest = (y: number) => {
      let most = 0;
      for (let x = 80; x < 121; x++) most = Math.max(most, ball[4 * (y * size + x) + 1]);
      return most;
    };
    for (let k = 1; k < tiles; k++) {
      const y = Math.floor((size / 2) * (1 + Math.sin(PI * (k / tiles - 0.5))));
      if (y < 8 || y > size - 9) continue;
      const gap = Math.min(brightest(y - 1), brightest(y), brightest(y + 1));
      if (gap > 0.85 * Math.max(brightest(y - 4), brightest(y + 4)))
        errors.push(`Mirror Ball with ${tiles} rows has no gap at row ${y}`);
    }
  }

  // Light bends by Snell's law with an index of 1.5 where it enters the squircle
  // rim, then goes down through its height and a gap to the picture.
  const lens = { shape: "LENS", size: 0.6, bezel: 2, frost: 0, fringe: 0, shine: 0, tint: 0 };
  warp("Liquid Glass", { ...lens, refraction: 0 }, same, 0);
  const [half, bezel] = [H * 0.3, H * 0.2];
  const height = (edge: number) =>
    Math.max(0, 1 - (1 - Math.min(1, Math.max(0, edge / bezel))) ** 4) ** 0.25;
  // The slope is taken over two pixels, as the curve has no slope to speak of at its rim.
  const bend = (edge: number) => {
    const tangent = ((height(edge + 1) - height(edge - 1)) / 2) * bezel;
    const angle = Math.atan(Math.abs(tangent));
    return Math.tan(angle - Math.asin(Math.sin(angle) / 1.5)) * (height(edge) + 0.6) * bezel;
  };
  warp("Liquid Glass", { ...lens, x: 0.4, y: 0.6, refraction: 1 }, (x, y) => {
    const [dx, dy] = [x + 0.5 - W * 0.4, y + 0.5 - H * 0.6];
    // Only the middle of a side is straight.
    if (Math.abs(dy) > 3) return null;
    const edge = half - Math.abs(dx);
    if (Math.abs(edge) < 2) return null;
    return edge < 0 ? [x, y] : [x - Math.sign(dx) * bend(edge), y];
  });

  // The ink is round and lies where the screen was hit.
  const blot = draw("Broken Screen", gray(200), {
    x: 0.3,
    y: 0.7,
    ink: 0.4,
    cracks: 3,
    reach: 0.05,
    shift: 0,
    lines: 0,
  });
  let [count, across, down] = [0, 0, 0];
  for (let i = 0; i < W * H; i++)
    if (blot[4 * i + 1] < 30) {
      count++;
      across += i % W;
      down += Math.floor(i / W);
    }
  // Noise frays the ink, so its middle can be off by a few pixels.
  if (!count || Math.hypot(across / count - W * 0.3, down / count - H * 0.7) > 4)
    errors.push(`Broken Screen put its ink at ${across / count},${down / count}`);

  // The picture may only jump where a crack shows. Black and gray pictures give the
  // tint of each splinter and the crack over it, and so the place each pixel shows.
  for (const seed of [7, 8]) {
    const broken = { x: 0.5, y: 0.5, ink: 0, lines: 0, shift: 12, speed: 0, seed };
    const [shown, dark, lit] = [places, gray(0), gray(180)].map((p) =>
      draw("Broken Screen", p, broken),
    );
    const gain = (i: number) => (lit[4 * i + 1] - dark[4 * i + 1]) / 180;
    const showsAt = (i: number, c: number) => (shown[4 * i + c] - dark[4 * i + c]) / gain(i);
    let [jumps, shifted] = [0, 0];
    for (let y = 14; y < H - 14; y++)
      for (let x = 14; x < W - 16; x++) {
        const i = y * W + x;
        // The splinters are tinted by up to 15%. A crack hides much more, and it can
        // cover the pixel on either side of the jump.
        if ([i - 1, i, i + 1, i + 2].some((j) => gain(j) < 0.8)) continue;
        const [dx, dy] = [0, 1].map((c) => showsAt(i + 1, c) - showsAt(i, c));
        if (Math.hypot(dx - 1, dy) > 4) jumps++;
        if (Math.hypot(showsAt(i, 0) - x, showsAt(i, 1) - y) > 4) shifted++;
      }
    if (jumps) errors.push(`Broken Screen shifts at ${jumps} places without a crack`);
    if (!shifted) errors.push("Broken Screen did not shift its splinters");
  }

  // Without rain or fog only the milky film is left. A drop used to stay at the left.
  const dry = draw("Rain on Glass", places, { amount: 0, blur: 0 });
  if (dry.some((v, i) => i % 4 < 2 && Math.abs(v - (places.data[i] * 0.94 + 0.03 * 255)) > 1))
    errors.push("Rain on Glass has a drop without rain");

  const still = { depth: 0, light: 0, rays: 0, bubbles: 0, sway: 0 };
  warp("Underwater", still, same, 0);
  // Water of this color swallows red first, and more of it the deeper it is.
  const [shallow, deep] = [1, 3].map((depth) =>
    draw("Underwater", gray(120), { ...still, depth, surface: "BRIGHTNESS" }),
  );
  const mid = 4 * (33 * W + 50);
  if (!(deep[mid] < shallow[mid] && shallow[mid] < 100 && shallow[mid] < shallow[mid + 1]))
    errors.push("Underwater did not lose red with depth");

  // Bubbles lie in a hexagonal grid and magnify most in their middle. The filter
  // brightens the picture evenly, which flat pictures reveal.
  const wrap = { size: 28, bend: 0.7, shine: 0, popped: 0 };
  const [seen, black, light] = [places, gray(0), gray(180)].map((p) =>
    draw("Bubble Wrap", p, wrap),
  );
  for (const [cx, cy] of [
    [42, 28 * 0.866 * 0.5],
    [56, 28 * 0.866 * 1.5],
  ])
    for (const dx of [-7, 0, 7]) {
      const i = 4 * (Math.floor(cy) * W + cx + dx);
      const [rx, ry] = [(dx + 0.5) / 12.6, (Math.floor(cy) + 0.5 - cy) / 12.6];
      const wanted = cx + (dx + 0.5) * (1 - 0.525 * Math.sqrt(1 - rx * rx - ry * ry)) - 0.5;
      const place = ((seen[i] - black[i]) * 180) / (light[i] - black[i]);
      if (Math.abs(place - wanted) > 1.5)
        errors.push(`Bubble Wrap shows column ${place.toFixed(1)} instead of ${wanted.toFixed(1)}`);
    }

  return errors.length ? { ok: false, reason: errors.join("; ") } : { ok: true };
}
