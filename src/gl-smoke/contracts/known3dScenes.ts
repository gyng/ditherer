import { filterIndex, filterList } from "@gyng/ditherer-filters";
import { canvasPixels } from "../fixtures";
import type { CheckResult, FilterLike } from "../types";

// Every scene is worked out here again from what the filter says it shows: a
// camera, planes, balls and cubes at known places. Nothing is taken from the
// shaders but the place of the camera and the size of the set. The pictures are
// not square, which exposes swapped axes and stretched ones.
type Vec = [number, number, number];
type Pixels = Uint8ClampedArray;
type Options = Record<string, unknown>;

const { abs, cos, hypot, max, min, sin, PI } = Math;
const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const plus = (a: Vec, b: Vec, k = 1): Vec => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const unit = (a: Vec): Vec => {
  const length = hypot(...a);
  return [a[0] / length, a[1] / length, a[2] / length];
};
const cross = (a: Vec, b: Vec): Vec => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];

const picture = (w: number, h: number, color: (x: number, y: number) => number[]) => {
  const image = new ImageData(w, h);
  for (let i = 0; i < w * h; i++) image.data.set([...color(i % w, Math.floor(i / w)), 255], 4 * i);
  return image;
};
const flat = (w: number, h: number, ...color: number[]) => picture(w, h, () => color);

const draw = (name: string, image: ImageData, options: Options, frames = 1): Pixels => {
  const entry = filterList.find((e) => e.displayName === name);
  const filter = (entry?.filter ?? filterIndex[name]) as FilterLike;
  const canvas = document.createElement("canvas");
  canvas.width = image.width;
  canvas.height = image.height;
  canvas.getContext("2d")!.putImageData(image, 0, 0);
  let pixels: Pixels | null = null;
  for (let frame = 0; frame < frames; frame++) {
    pixels = canvasPixels(
      filter.func(canvas, {
        ...filter.defaults,
        _webglAcceleration: true,
        _wasmAcceleration: false,
        _linearize: false,
        _frameIndex: frame,
        _prevOutput: pixels,
        ...options,
      }) as HTMLCanvasElement,
    );
    if (!pixels) throw new Error(`${name} gave no picture`);
  }
  return pixels!;
};

type Camera = { at: Vec; ahead: Vec; right: Vec; up: Vec; zoom: number };
/** Looks at `to` from `out` away and `lift` above it, before going around it and up. */
const around = (yaw: number, pitch: number, out: number, zoom: number, lift = 0, to?: Vec) => {
  const [y, p] = [(yaw * PI) / 180, (pitch * PI) / 180];
  const back = out * cos(p) - lift * sin(p);
  const middle: Vec = to ?? [0, 0, 0];
  const at = plus(middle, [sin(y) * back, lift * cos(p) + out * sin(p), cos(y) * back]);
  const ahead = unit(plus(middle, at, -1));
  const right = unit(cross(ahead, [0, 1, 0]));
  return { at, ahead, right, up: cross(right, ahead), zoom };
};
/** The place on the screen from -1 to 1 up and, wider, across. */
const screenOf = (x: number, y: number, w: number, h: number) =>
  [(((x + 0.5) / w) * 2 - 1) * (w / h), 1 - ((y + 0.5) / h) * 2] as const;
const rayOf = (c: Camera, x: number, y: number) =>
  unit(plus(plus(c.ahead, c.right, x * c.zoom), c.up, y * c.zoom));
const pixelOf = (c: Camera, p: Vec, w: number, h: number) => {
  const from = plus(p, c.at, -1);
  const deep = dot(from, c.ahead) * c.zoom;
  return [
    (((dot(from, c.right) / deep) * h) / w / 2 + 0.5) * w - 0.5,
    (0.5 - dot(from, c.up) / deep / 2) * h - 0.5,
  ];
};

type Hit = { t: number; p: Vec; n: Vec; kind: string; uv: number[] };
// Across, half the size, toward the camera and the turn. Balls and cubes take turns.
const THINGS = [
  [-0.82, 0.2, 0.42, 0],
  [0.84, 0.17, 0.38, 0.5],
  [0.46, 0.11, 0.72, 0],
  [-0.42, 0.1, 0.74, 1],
];
const LAMP: Vec = [0, 0.92, 0.55];

/** The first thing on the way through the room of the diorama. */
const inRoom = (o: Vec, d: Vec, things: number, frame: number[]): Hit => {
  let best: Hit = { t: 1e9, p: o, n: d, kind: "none", uv: [] };
  const put = (t: number, n: Vec, kind: string, uv: number[] = []) => {
    if (t > 0.001 && t < best.t) best = { t, n, kind, uv, p: plus(o, d, t) };
  };
  const low = [-1.35, -0.75, -0.18];
  const high = [1.35, 1.05, 2.2];
  for (const axis of [0, 1, 2])
    for (const side of [low, high]) {
      if (axis === 2 && side === high) continue;
      const t = (side[axis] - o[axis]) / d[axis];
      const p = plus(o, d, t);
      if ([0, 1, 2].every((i) => i === axis || (p[i] >= low[i] - 1e-9 && p[i] <= high[i]))) {
        const n: Vec = [0, 0, 0];
        n[axis] = side === low ? 1 : -1;
        put(t, n, "room");
      }
    }
  const p = plus(o, d, -o[2] / d[2]);
  if (abs(p[0]) < frame[0] && abs(p[1]) < frame[1])
    put(-o[2] / d[2], [0, 0, 1], "picture", [p[0] / frame[0] / 2 + 0.5, 0.5 - p[1] / frame[1] / 2]);
  for (const [i, [x, r, z, turn]] of THINGS.slice(0, things).entries()) {
    const middle: Vec = [x, r - 0.75, z];
    const from = plus(o, middle, -1);
    if (i % 2 === 0) {
      const b = dot(from, d);
      const inside = b * b - dot(from, from) + r * r;
      const t = -b - Math.sqrt(max(0, inside));
      if (inside > 0) put(t, unit(plus(from, d, t)), "ball");
      continue;
    }
    for (let side = 0; side < 5; side++) {
      const a = turn + (side * PI) / 2;
      const n: Vec = side === 4 ? [0, 1, 0] : [sin(a), 0, cos(a)];
      if (dot(d, n) >= 0) continue;
      const t = (r - dot(from, n)) / dot(d, n);
      const on = plus(from, d, t);
      const across: Vec = side === 4 ? [cos(turn), 0, -sin(turn)] : cross([0, 1, 0], n);
      const [u, v] = [dot(on, across) / r, dot(on, cross(n, across)) / r];
      if (abs(u) < 1 && abs(v) < 1) put(t, n, "cube", [u / 2 + 0.5, 0.5 - v / 2]);
    }
  }
  return best;
};

export async function runScenesContracts(): Promise<CheckResult> {
  const errors: string[] = [];
  const near = (what: string, got: number, wanted: number, within: number) => {
    if (!(abs(got - wanted) <= within))
      errors.push(`${what} is ${got.toFixed(2)} instead of ${wanted.toFixed(2)}`);
  };

  // A lamp 0.75 up for each 1 across. A bar 0.8 higher than the ground keeps the
  // light off 0.8 / 0.75 times the depth of it, on the side away from the lamp.
  {
    const [w, h] = [241, 21];
    const options = { viewAngle: 90, specular: 0, shadow: 1, depth: 42 };
    const bar = picture(w, h, (x) => Array(3).fill(x >= 108 && x < 133 ? 255 : 51));
    for (const lightAngle of [0, 180]) {
      const out = draw("Heightfield Raymarch", bar, { ...options, lightAngle });
      const dark = (from: number, to: number) => {
        let n = 0;
        for (let x = from; x < to; x++) n += Number(out[4 * (10 * w + x)] < 34);
        return n;
      };
      const [left, right] = [dark(0, 107), dark(134, w)];
      const [away, toward] = lightAngle ? [right, left] : [left, right];
      near(`Heightfield Raymarch: shadow with light at ${lightAngle}`, away, 44.8, 5);
      near(`Heightfield Raymarch: shadow toward the light at ${lightAngle}`, toward, 0, 1);
    }
    // An even slope faces the lamp by its angle.
    const ramp = picture(w, h, (x) => Array(3).fill(40 + Math.floor(x / 2)));
    const lit = draw("Heightfield Raymarch", ramp, {
      ...options,
      shadow: 0,
      lightAngle: 0,
      depth: 80,
    });
    let shade = 0;
    for (let x = 60; x < 180; x++)
      shade += lit[4 * (10 * w + x)] / ramp.data[4 * (10 * w + x)] / 120;
    const slope = (0.5 / 255) * 80;
    near(
      "Heightfield Raymarch: light on a slope",
      shade,
      0.28 + (0.92 * (0.6 - 0.8 * slope)) / hypot(1, slope),
      0.02,
    );
  }

  {
    const [w, h] = [181, 41];
    const slab = picture(w, h, (x, y) =>
      Array(3).fill(x >= 40 && x < 60 && y > 9 && y < 31 ? 200 : 0),
    );
    for (const depth of [24, 64]) {
      const colors = { sideColor: [255, 0, 0], background: [0, 255, 0] };
      const out = draw("Silhouette Extrusion", slab, { depth, angle: 0, ...colors });
      let [first, last] = [w, 0];
      for (let x = 0; x < w; x++) {
        const [r, g] = out.subarray(4 * (20 * w + x));
        if (r > 40 && g === 0) [first, last] = [min(first, x), x];
      }
      near(`Silhouette Extrusion: start of a wall ${depth} deep`, first, 60, 0);
      near(`Silhouette Extrusion: end of a wall ${depth} deep`, last, 59 + depth, 0);
    }
  }

  // Colors as bright as each other make even ground, seen by an ordinary camera.
  {
    const [w, h, size] = [300, 200, 20];
    const colorOf = (i: number, j: number) => {
      const [r, b] = [0.1 + 0.2 * (i % 5), 0.1 + 0.26 * (j % 4)];
      return [r, (0.5 - 0.2126 * r - 0.0722 * b) / 0.7152, b];
    };
    const tiles = picture(w, h, (x, y) =>
      colorOf(Math.floor(x / size), Math.floor(y / size)).map((v) => v * 255),
    );
    for (const [yaw, pitch, heightScale] of [
      [28, 35, 0.55],
      [-120, 70, 0.8],
    ]) {
      const options = { cellSize: size, yaw, pitch, heightScale, fog: 0 };
      const out = draw("Voxel Landscape", tiles, options);
      const camera = around(yaw, pitch, 1.1, 0.6, 0, [0.5, heightScale * 0.35, 1 / 3]);
      let wrong = 0;
      for (let j = 0; j < 10; j++)
        for (let i = 0; i < 15; i++) {
          const top: Vec = [(i + 0.5) / 15, heightScale / 2, (j + 0.5) / 15];
          const [x, y] = pixelOf(camera, top, w, h).map(Math.round);
          if (x < 0 || y < 0 || x >= w || y >= h) continue;
          const wanted = colorOf(i, j);
          const got = [...out.subarray(4 * (y * w + x), 4 * (y * w + x) + 3)];
          const light = (got[0] + got[1] + got[2]) / (wanted[0] + wanted[1] + wanted[2]);
          wrong += Number(light < 200 || wanted.some((v, c) => abs(v * light - got[c]) > 5));
        }
      if (wrong) errors.push(`Voxel Landscape shows ${wrong} columns at the wrong place`);
    }
    // Small columns far away behind more than a thousand others.
    const long = picture(2400, 120, (x) => (x < 100 ? [255, 0, 0] : [54, 54, 54]));
    const options = { cellSize: 2, yaw: 90, pitch: 10, heightScale: 1, fog: 0 };
    const out = draw("Voxel Landscape", long, options);
    const camera = around(90, 10, 1.1, 0.6, 0, [0.5, 0.35, 0.025]);
    const [x, y] = pixelOf(camera, [0.02, 0.2126, 0.025], 2400, 120).map(Math.round);
    const [r, g] = out.subarray(4 * (y * 2400 + x));
    if (r < 150 || g > 40) errors.push(`Voxel Landscape lost its far end, which is ${r},${g}`);
  }

  // A ray meets the bulb if a point on it never escapes z → z^n + c.
  {
    const [w, h] = [90, 60];
    const stays = (at: Vec, power: number, julia: boolean) => {
      const c: Vec = julia ? [-0.22, 0.31, -0.17] : at;
      let z = at;
      for (let i = 0; i < 8; i++) {
        const r = hypot(...z);
        if (r > 2) return false;
        const [a, b] = [power * Math.acos(z[2] / (r || 1)), power * Math.atan2(z[1], z[0])];
        z = plus(c, [sin(a) * cos(b), sin(a) * sin(b), cos(a)], r ** power);
      }
      return hypot(...z) <= 2;
    };
    for (const [power, julia, yaw, pitch] of [
      [8, false, 25, 12],
      [2, false, 60, -30],
      [3, true, -40, 50],
    ] as const) {
      const out = draw("Fractal Portal", flat(w, h, 0, 0, 0), {
        ...{ power, yaw, pitch, zoom: 3, rotateSpeed: 0, materialMix: 0 },
        ...{ fractal: julia ? "JULIA_BULB" : "MANDELBULB", background: [0, 0, 0] },
      });
      const camera = around(yaw, pitch, 3, 0.65);
      let [solid, wrong] = [0, 0];
      for (let y = 1; y < h; y += 3)
        for (let x = 1; x < w; x += 3) {
          const ray = rayOf(camera, ...screenOf(x, y, w, h));
          let meets = false;
          for (let t = 1.4; t < 4.6 && !meets; t += 0.01)
            meets = stays(plus(camera.at, ray, t), power, julia);
          const [r, g, b] = out.subarray(4 * (y * w + x));
          solid += Number(meets);
          wrong += Number(meets !== r + g + b > 6);
        }
      if (wrong > solid * 0.15)
        errors.push(`Fractal Portal of power ${power} is wrong at ${wrong} of ${solid} places`);
    }
  }

  // Light from one point, no blur and no bounce: the room has an exact answer.
  for (const [w, h, yaw, pitch, objects] of [
    [150, 100, 0, 0, 0],
    [80, 120, 0, 0, 0],
    [150, 100, 30, 20, 4],
    [150, 100, -30, -12, 4],
  ]) {
    const pic = (u: number, v: number) => [0.2 + 0.7 * u, 0.2 + 0.7 * v, 0.4];
    const still = picture(w, h, (x, y) => pic((x + 0.5) / w, (y + 0.5) / h).map((v) => v * 255));
    const sharp = { aperture: 0, lightSize: 0, roughness: 0, bounces: 1, exposure: 1 };
    const options = { ...sharp, roomColor: [128, 128, 128], yaw, pitch, objects };
    const out = draw("Path-Traced Diorama", still, options, 8);
    const camera = around(yaw, pitch, 2.15, 0.64, 0.02);
    const fit = min(0.92 / w, 0.58 / h);
    const frame = [w * fit, h * fit];
    const colorAt = (x: number, y: number) => {
      let from = camera.at;
      let ray = rayOf(camera, ...screenOf(x, y, w, h));
      let hit = inRoom(from, ray, objects, frame);
      const { kind } = hit;
      let [shine, glint] = [1, 0];
      for (let i = 0; i < 2 && hit.kind === "ball"; i++) {
        ray = plus(ray, hit.n, -2 * dot(ray, hit.n));
        glint += shine * max(0, dot(ray, unit(plus(LAMP, hit.p, -1)))) ** 220;
        shine *= 0.85;
        from = plus(hit.p, hit.n, 0.003);
        hit = inRoom(from, ray, objects, frame);
      }
      if (hit.kind === "none" || hit.kind === "ball") return { kind: "none", color: [0, 0, 0] };
      const toLamp = plus(LAMP, hit.p, -1);
      const light = unit(toLamp);
      const shaded = inRoom(plus(hit.p, hit.n, 0.003), light, objects, frame).t < hypot(...toLamp);
      const lit = 0.12 + 1.45 * max(0, dot(hit.n, light)) * (shaded ? 0.08 : 1);
      const striped = (Math.floor(hit.p[0] * 4) + Math.floor(hit.p[2] * 4)) % 2 !== 0;
      const room = (128 / 255) * (striped && abs(hit.n[1]) < 0.9 ? 1.05 : 0.78);
      const base = hit.uv.length ? pic(hit.uv[0], hit.uv[1]) : [room, room, room];
      return {
        kind,
        color: base.map((v) => 255 * (1 - Math.exp(-(v * lit * shine + glint * 1.5)))),
      };
    };
    const seen: Record<string, number> = {};
    let wrong = 0;
    for (let y = 1; y < h - 1; y += 2)
      for (let x = 1; x < w - 1; x += 2) {
        const { kind, color } = colorAt(x, y);
        // At an edge the samples of a pixel see both sides of it.
        const even = [-0.7, 0.7].every((a) =>
          [-0.7, 0.7].every((b) => {
            const next = colorAt(x + a, y + b).color;
            return color.every((v, c) => abs(v - next[c]) < 8);
          }),
        );
        if (kind === "none" || !even) continue;
        seen[kind] = (seen[kind] ?? 0) + 1;
        const at = 4 * (y * w + x);
        wrong += Number(color.some((v, c) => abs(v - out[at + c]) > 9));
      }
    const kinds = objects ? ["room", "picture", "cube", "ball"] : ["room", "picture"];
    if (wrong > 4 || kinds.some((kind) => !seen[kind]))
      errors.push(
        `Path-Traced Diorama ${w}x${h} at ${yaw}, ${pitch}: ${wrong} wrong of ${JSON.stringify(seen)}`,
      );
  }

  // To turn the head without moving shows the same things elsewhere. Only the
  // color is compared in the cavern, as its lamp turns too.
  {
    const [w, h, zoom] = [150, 100, 0.72];
    const still = picture(w, h, (x, y) => [60 + (150 * x) / w, 60 + (150 * y) / h, 120]);
    const scenes: [string, Options, boolean][] = [
      ["Luminance Caverns", { relief: 0, glow: 0, lightColor: [0, 0, 0] }, true],
      ["Portal Hall", { twist: 0, scale: 1, glow: 0 }, false],
      ["Raymarched Maze", { journey: 0.3 }, false],
    ];
    for (const [name, options, hueOnly] of scenes) {
      const ahead = draw(name, still, { ...options, speed: 0 });
      for (const [yaw, pitch] of [
        [20, 0],
        [0, 15],
        [-25, -10],
      ]) {
        const out = draw(name, still, { ...options, speed: 0, yaw, pitch });
        const [a, b] = [(yaw * PI) / 180, (pitch * PI) / 180];
        let [seen, wrong] = [0, 0];
        for (let y = 1; y < h; y += 4)
          for (let x = 1; x < w; x += 4) {
            const [sx, sy] = screenOf(x, y, w, h).map((v) => v * zoom);
            const [up, deep] = [sy * cos(b) + sin(b), cos(b) - sy * sin(b)];
            const [across, on] = [sx * cos(a) + deep * sin(a), deep * cos(a) - sx * sin(a)];
            const u = Math.round((((across / on / zoom) * h) / w / 2 + 0.5) * w - 0.5);
            const v = Math.round((0.5 - up / on / zoom / 2) * h - 0.5);
            if (on < 0.1 || u < 1 || v < 1 || u > w - 2 || v > h - 2) continue;
            const got = [...out.subarray(4 * (y * w + x), 4 * (y * w + x) + 3)];
            const wanted = [...ahead.subarray(4 * (v * w + u), 4 * (v * w + u) + 3)];
            const light = hueOnly ? max(1, ...got) / max(1, ...wanted) : 1;
            seen++;
            wrong += Number(wanted.some((c, i) => abs(c * light - got[i]) > 14));
          }
        if (seen < 200 || wrong > seen * 0.05)
          errors.push(`${name} turned by ${yaw}, ${pitch} is wrong at ${wrong} of ${seen} places`);
      }
    }

    // The haze tells how far the rock is, and it never reaches the camera.
    for (const [radius, relief, least, most] of [
      [0.8, 0, 0.76, 0.84],
      [0.35, 1, 0.1, 0.3],
    ]) {
      const options = { radius, relief, speed: 0, lightColor: [255, 255, 255] };
      const out = draw("Luminance Caverns", flat(w, h, 0, 0, 0), options);
      const [sx, sy] = screenOf(4, 4, w, h);
      const far = 0.08 / (out[4 * (4 * w + 4)] / 255) - 0.2;
      // The camera is 0.08 above the middle to begin with.
      const [x, y] = [sx * zoom, sy * zoom].map((v) => (v * far) / hypot(sx * zoom, sy * zoom, 1));
      const wall = hypot(x, y + 0.08);
      if (!(wall > least && wall < most))
        errors.push(`Luminance Caverns has rock ${wall.toFixed(2)} away at radius ${radius}`);
    }

    // The right wall is 1.25 away. The picture is as high as the wall and keeps its shape.
    const hall = draw("Portal Hall", still, {
      ...{ twist: 0, scale: 1, glow: 0, speed: 0, portalColor: [0, 0, 0] },
    });
    for (const [x, y] of [
      [146, 30],
      [140, 60],
      [134, 50],
    ]) {
      const [sx, sy] = screenOf(x, y, w, h);
      const deep = 1.25 / (sx * zoom);
      const along = ((deep / 1.56) * h) / w;
      const u = abs(((along + 1) % 2) - 1);
      const v = 0.5 - (sy * zoom * deep) / 1.56;
      const [r, g, b] = hall.subarray(4 * (y * w + x));
      near(`Portal Hall: picture across at ${x},${y}`, ((r / b) * 120 - 60) / 150, u, 0.05);
      near(`Portal Hall: picture down at ${x},${y}`, ((g / b) * 120 - 60) / 150, v, 0.05);
    }
  }

  // Only the beacon at the exit glows, so it tells where the camera is and faces.
  // It is 0.15 beyond the middle of the last cell both ways, and 0.08 higher than
  // the camera, so the last step always leads toward it, whatever the maze.
  {
    const [w, h] = [150, 100];
    const maze = (options: Options) => {
      const plain = { speed: 0, fog: 0, torchColor: [255, 255, 255] };
      const out = draw("Raymarched Maze", flat(w, h, 0, 0, 0), { ...plain, ...options });
      let [x, y, n, most] = [0, 0, 0, 0];
      for (let i = 0; i < w * h; i++) most = max(most, out[4 * i]);
      for (let i = 0; i < w * h; i++)
        if (out[4 * i] > 0.9 * most) [x, y, n] = [x + (i % w), y + Math.floor(i / w), n + 1];
      return { x: x / n, y: y / n, most };
    };
    for (const [grid, seed] of [
      [6, 1],
      [12, 37],
      [12, 38],
      [24, 500],
    ])
      for (const left of [0.5, 0.25, 0]) {
        const got = maze({ grid, seed, journey: 1 - left / (2 * grid - 2) });
        const deep = (left + 0.15) * 0.72;
        const step = `Raymarched Maze ${grid}, ${seed}: exit ${left} steps ahead`;
        near(`${step}, to the side`, abs(got.x - w / 2 + 0.5), (0.15 / deep / 2) * h, 2);
        near(`${step}, down`, got.y, (0.5 - 0.08 / deep / 2) * h - 0.5, 2);
      }
    if (maze({ yaw: 180 }).most > 60)
      errors.push("Raymarched Maze has an exit behind the camera too");
  }

  // Green cloud before red: what is left of the red has gone through. Twice the
  // density lets the square of it through.
  {
    const [w, h] = [150, 100];
    const still = { speed: 0, background: [255, 0, 0] };
    const cloud = flat(w, h, 0, 255, 0);
    const [thin, thick] = [0.5, 1].map((density) =>
      draw("Volumetric Cloud Sculpture", cloud, { ...still, density }),
    );
    for (const at of [50 * w + 75, 40 * w + 45, 65 * w + 105]) {
      const through = thin[4 * at] / 255;
      near(
        "Volumetric Cloud Sculpture: light let through",
        thick[4 * at] / 255,
        through ** 2,
        0.02,
      );
      if (through > 0.9) errors.push("Volumetric Cloud Sculpture is not there");
    }
    // A bright spot of the picture stays at its place in space.
    const spot = picture(w, h, (x, y) => (hypot(x - 105, y - 35) < 7 ? [0, 255, 0] : [0, 0, 0]));
    const half = [(0.95 * w) / h, 0.95];
    for (const [yaw, pitch] of [
      [0, 0],
      [35, 0],
      [0, 30],
      [-30, -20],
    ]) {
      const out = draw("Volumetric Cloud Sculpture", spot, { ...still, density: 8, yaw, pitch });
      let [x, y, n] = [0, 0, 0];
      for (let i = 0; i < w * h; i++) {
        const green = out[4 * i + 1];
        [x, y, n] = [x + green * (i % w), y + green * Math.floor(i / w), n + green];
      }
      const place: Vec = [(105.5 / w - 0.5) * 2 * half[0], (0.5 - 35.5 / h) * 2 * half[1], 0];
      const wanted = pixelOf(around(yaw, pitch, 2.4, 0.65, 0.15), place, w, h);
      near(`Volumetric Cloud Sculpture at ${yaw}, ${pitch}: spot across`, x / n, wanted[0], 3);
      near(`Volumetric Cloud Sculpture at ${yaw}, ${pitch}: spot down`, y / n, wanted[1], 3);
    }
  }

  // The outline grows by whole pixels, and runs down with the colors in it.
  {
    const [w, h] = [160, 120];
    const disc = picture(w, h, (x, y) =>
      hypot(x + 0.5 - 80, y + 0.5 - 50) < 25 ? [255, 255, 0] : [0, 0, 0],
    );
    const span = (inflate: number, melt: number) => {
      const options = { inflate, melt, metallic: 0, animateSpeed: 0, background: [0, 0, 255] };
      const out = draw("SDF Melt", disc, options);
      const rows = [...Array(h).keys()].filter((y) => out[4 * (y * w + 80) + 2] < 128);
      return [rows[0], rows[rows.length - 1]];
    };
    const [top, bottom] = span(0, 0);
    near("SDF Melt: top of a disc", top, 25, 1);
    near("SDF Melt: bottom of a disc", bottom, 74, 1);
    for (const inflate of [10, -10]) {
      near(`SDF Melt: top after ${inflate}`, span(inflate, 0)[0], top - inflate, 1);
      near(`SDF Melt: bottom after ${inflate}`, span(inflate, 0)[1], bottom + inflate, 1);
    }
    const [low, melted] = [span(0, 1), span(0, 2)];
    for (const [i, part] of ["top", "bottom"].entries())
      if (!(low[i] > span(0, 0)[i] && melted[i] > low[i] && melted[i] < span(0, 0)[i] + 0.09 * h))
        errors.push(`SDF Melt: the ${part} runs from ${span(0, 0)[i]} to ${low[i]}, ${melted[i]}`);
  }

  // A line around a stretched shape is as wide everywhere, as distances are true.
  {
    const [w, h] = [200, 121];
    for (const [shape, aspect, across, down] of [
      ["CIRCLE", 1, 24, 24],
      ["CIRCLE", 3, 72, 24],
      ["BOX", 3, 72, 24],
      ["DIAMOND", 2, 0, 0],
    ] as const) {
      const colors = { insideColor: [0, 255, 0], edgeColor: [255, 0, 0], outsideColor: [0, 0, 0] };
      const out = draw("SDF Boolean Sculpt", flat(w, h, 0, 0, 0), {
        ...{ operation: "UNION", shape, aspect, centerX: 0.5, size: 24 / h, edgeWidth: 4 },
        ...{ sourceMix: 0, ...colors },
      });
      const red = (x: number, y: number) => out[4 * (y * w + x)] / 255;
      if (across) {
        let [sideways, upright, first, highest] = [0, 0, w, h];
        for (let x = 0; x < w / 2; x++) {
          sideways += red(x, 60);
          if (red(x, 60) > 0.5) first = min(first, x);
        }
        for (let y = 0; y < h / 2; y++) {
          upright += red(100, y);
          if (red(100, y) > 0.5) highest = min(highest, y);
        }
        near(`SDF Boolean Sculpt: line beside ${shape} ${aspect}`, sideways, 8, 1);
        near(`SDF Boolean Sculpt: line above ${shape} ${aspect}`, upright, 8, 1);
        near(`SDF Boolean Sculpt: reach of ${shape} ${aspect}`, first, 100 - across - 4, 1);
        near(`SDF Boolean Sculpt: height of ${shape} ${aspect}`, highest, 60.5 - down - 4, 1);
      } else {
        // Straight down through the middle of a side, which falls 1 in 2.
        let line = 0;
        for (let y = 0; y < h / 2; y++) line += red(100 + 34, y);
        near("SDF Boolean Sculpt: line along DIAMOND 2", line, 8 * hypot(1, 0.5), 1);
      }
    }
  }

  return errors.length ? { ok: false, reason: errors.join("\n") } : { ok: true };
}
