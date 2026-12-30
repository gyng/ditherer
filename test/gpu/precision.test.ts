// @vitest-environment node
import { expect, it } from "vitest";
import {
  compatibleOutput,
  compatibleAverages,
} from "../../packages/ditherer-filters/src/gpu/precision";
import { filterIndex } from "../../packages/ditherer-filters/src/filters";

const width = 128,
  height = 128;
function frame(value: (x: number, y: number) => number) {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    const n = value((i / 4) % width, Math.floor(i / 4 / width));
    data.set([n, n, n, 255], i);
  }
  return data;
}
const step = (name: string) => ({
  filterName: name,
  displayName: name,
  id: name,
  options: filterIndex[name].defaults,
});
const check = (name: string, x: Uint8Array<ArrayBuffer>, y: Uint8Array<ArrayBuffer>) =>
  compatibleOutput([step(name)], width, height, x.buffer, y.buffer);
it("judges a standalone diffusion by its input and working light, even when both renderers make the same mistake", () => {
  const dots = frame((x, y) => ((x + y) % 2) * 255);
  const lost = frame(() => 0);
  const source = { imageData: frame(() => 128).buffer, linearize: false };
  const valid = (a: typeof dots, b: typeof dots, input = source) =>
    compatibleOutput([step("Floyd-Steinberg")], width, height, a.buffer, b.buffer, true, input);
  // Half of the available ink represents encoded 128, or about 188 in linear light.
  expect(valid(dots, lost)).toBe(true);
  expect(valid(lost, lost)).toBe(false);
  expect(valid(dots, dots, { ...source, linearize: true })).toBe(false);
  expect(valid(dots, lost, { imageData: frame(() => 188).buffer, linearize: true })).toBe(true);
  const stripes = frame((x) => (x % 2) * 255);
  expect(valid(stripes, stripes)).toBe(false);
  const damaged = dots.slice();
  damaged[damaged.length - 1] = 0;
  expect(valid(damaged, damaged)).toBe(false);
  damaged[damaged.length - 1] = 255;
  damaged[damaged.length - 2] = 45;
  expect(valid(damaged, damaged)).toBe(false);
});
it.each(["Floyd-Steinberg", "Atkinson", "Riemersma"])(
  "%s preserves exact swatches, including when a wrong answer has the right tone and texture",
  (name) => {
    const source = frame((x, y) => ((x + y) % 2) * 255);
    const negative = frame((x, y) => ((x + y + 1) % 2) * 255);
    const valid = (a: typeof source, b: typeof source) =>
      compatibleOutput([step(name)], width, height, a.buffer, b.buffer, true, {
        imageData: source.buffer,
        linearize: true,
      });
    expect(valid(source, negative)).toBe(true);
    expect(valid(negative, negative)).toBe(false);
  },
);

it.each([
  [63, 288],
  [288, 63],
  [47, 480],
  [31, 544],
])("checks partial Hilbert squares at the image edge (%i × %i)", (w, h) => {
  const edge = Math.min(w, h) < 32 ? 16 : 32;
  const source = Uint32Array.from({ length: w * h }, (_, p) =>
    (w < h ? p % w : Math.floor(p / w)) < edge ? 0xff000000 : 0xfffefefe,
  );
  const expected = source.map((c) => (c === 0xff000000 ? c : 0xffffffff));
  const black = new Uint32Array(w * h).fill(0xff000000);
  const valid = (a: Uint32Array<ArrayBuffer>) =>
    compatibleOutput([step("Riemersma")], w, h, a.buffer, black.buffer, true, {
      imageData: source.buffer,
      linearize: false,
    });
  expect(valid(expected)).toBe(true);
  expect(valid(black)).toBe(false);
});

it("uses the specified Riemersma feedback even if a faster proposal drops it", () => {
  const source = frame(() => 100);
  const lost = frame(() => 0);
  const valid = (errorStrength: number) =>
    compatibleOutput(
      [{ ...step("Riemersma"), options: { ...step("Riemersma").options, errorStrength } }],
      width,
      height,
      lost.buffer,
      lost.buffer,
      true,
      { imageData: source.buffer, linearize: false },
    );
  expect(valid(1)).toBe(false);
  expect(valid(0.05)).toBe(true);
});

it.each([
  // A 54-byte green error costs less than 64 red in plain RGB. Redmean
  // gives green more weight. Lab and OKLab straddle midpoint at gray 110.
  ["RGB", [64, 0, 0], [0, 0, 0], [64, 54, 0], 1],
  ["RGB_APPROX", [64, 0, 0], [0, 0, 0], [64, 54, 0], 0],
  ["LAB", [110, 110, 110], [0, 0, 0], [255, 255, 255], 0],
  ["OKLAB", [110, 110, 110], [0, 0, 0], [255, 255, 255], 1],
  ["HSV", [255, 0, 8], [255, 16, 0], [255, 0, 128], 0],
] as const)(
  "checks the requested %s distance independently of the competing draw",
  (metric, rgb, a, b, winner) => {
    const base = step("Riemersma");
    const colors = [
      [...a, 255],
      [...b, 255],
    ];
    const palette = { name: "User/Adaptive", options: { colors, colorDistanceAlgorithm: metric } };
    const entry = { ...base, options: { ...base.options, palette, errorStrength: 0.01 } };
    const constant = (color: readonly number[]) =>
      frame(() => 0).map((v, i) => (i % 4 === 3 ? v : color[i % 4])).buffer;
    const source = { imageData: constant(rgb), linearize: false };
    const valid = (ink: number) => {
      const out = constant(colors[ink]);
      return compatibleOutput([entry], width, height, out, out, true, source);
    };
    expect(valid(winner)).toBe(true);
    expect(valid(1 - winner)).toBe(false);
  },
);

it("declines incomplete diffusion input or a malformed history size", () => {
  const dots = frame((x, y) => ((x + y) % 2) * 255);
  const input = frame(() => 128).buffer;
  const base = step("Riemersma");
  function valid(imageData: ArrayBuffer, memoryLength: number) {
    return compatibleOutput(
      [{ ...base, options: { ...base.options, memoryLength } }],
      width,
      height,
      dots.buffer,
      dots.buffer,
      true,
      { imageData, linearize: false },
    );
  }
  expect(valid(input.slice(0, -1), 16)).toBe(false);
  expect(valid(input, -6)).toBe(false);
});

it("detects texture loss outside the green channel", () => {
  const pixels = (f: (x: number, y: number) => number) =>
    frame(f).map((v, i) => (i % 4 === 0 || i % 4 === 3 ? v : 0));
  const source = pixels(() => 128);
  const stripes = pixels((x) => (x % 2) * 255);
  expect(
    compatibleOutput(
      [step("Floyd-Steinberg")],
      width,
      height,
      stripes.buffer,
      stripes.buffer,
      true,
      { imageData: source.buffer, linearize: false },
    ),
  ).toBe(false);
});

it("checks more of the frame before treating one unusual patch as widespread drift", () => {
  const source = { imageData: frame(() => 128).buffer, linearize: false };
  const valid = (region: (x: number, y: number) => boolean) => {
    // Increase coverage by 1/8 of the dots in affected 16-pixel blocks.
    const dots = frame((x, y) => ((x + y) % 2 || (region(x, y) && x % 4 === 0) ? 255 : 0));
    return compatibleOutput(
      [step("Floyd-Steinberg")],
      width,
      height,
      dots.buffer,
      dots.buffer,
      true,
      source,
    );
  };
  expect(valid((x, y) => x < 16 && y < 16)).toBe(true);
  expect(valid((x, y) => x % 32 < 16 && y % 32 < 16)).toBe(false);
});

it("permits displaced diffusion dots but keeps tone, texture, palette, transparency and pixel coverage", () => {
  const a = frame((x, y) => ((x + y) % 2) * 255);
  const b = frame((x, y) => ((x + y + 1) % 2) * 255);
  expect(check("Floyd-Steinberg", b, a)).toBe(true);
  expect(check("Ordered", b, a)).toBe(false);
  expect(
    check(
      "Floyd-Steinberg",
      frame((x) => (x % 2) * 255),
      a,
    ),
  ).toBe(false);
  expect(
    check(
      "Atkinson",
      frame((x) => (x % 16 < 8 ? 255 : 0)),
      a,
    ),
  ).toBe(false);
  expect(
    check(
      "Riemersma",
      frame((x, y) => (x < 48 ? 255 : ((x + y) % 2) * 255)),
      a,
    ),
  ).toBe(false);
  expect(check("Atkinson", b.slice(0, -4), a)).toBe(false);
  b[3] = 0;
  expect(check("Atkinson", b, a)).toBe(false);
  b[3] = 255;
  b[0] = 64;
  expect(check("Atkinson", b, a)).toBe(false);
});
it("allows only the specified inks at a palette dither", () => {
  const colors = [
    [0, 0, 0, 255],
    [255, 255, 255, 255],
  ];
  const e = { ...step("Atkinson"), options: { palette: { name: "user", options: { colors } } } };
  const a = frame((x, y) => ((x + y) % 2) * 255);
  const b = frame((x, y) => ((x + y + 1) % 2) * 255);
  expect(compatibleOutput([e], width, height, b.buffer, a.buffer)).toBe(true);
  b[1] = 0;
  expect(compatibleOutput([e], width, height, b.buffer, a.buffer)).toBe(false);
});

it.each([32, 33, 64, 65])(
  "does not combine channels from separate swatches in a %i-ink palette",
  (count) => {
    const colors = Array.from({ length: count }, (_, i) => [i, 255 - i, i, 255]);
    const e = { ...step("Atkinson"), options: { palette: { name: "user", options: { colors } } } };
    const source = new Uint8Array(width * height * 4);
    for (let i = 0; i < width * height; i++) source.set(colors[i % count], i * 4);
    const out = source.slice();
    const valid = () => compatibleOutput([e], width, height, out.buffer, source.buffer, true);
    expect(valid()).toBe(true);
    out[0] = count > 32 ? 32 : 31;
    expect(valid()).toBe(false);
  },
);
it("compares temporal averages by entry, size and channel", () => {
  const f = (r: number, a = 255) => new Float32Array([r, 0, 0, a]).buffer;
  const ref = { a: f(100) };
  expect(compatibleAverages({ a: f(100.1) }, ref)).toBe(true);
  for (const bad of [
    {},
    { b: f(100) },
    { a: f(NaN) },
    { a: f(101) },
    { a: f(100, 254.99) },
    { a: f(100), b: f(100) },
    { a: new ArrayBuffer(1) },
  ])
    expect(compatibleAverages(bad, ref)).toBe(false);
});
it("checks every ink and alpha even when large frames sample texture", () => {
  const w = 1280,
    h = 720;
  const a = Uint32Array.from({ length: w * h }, (_, i) =>
    (i + Math.floor(i / w)) % 2 ? 0xffffffff : 0xff000000,
  );
  const b = a.map((v) => v ^ 0xffffff);
  const ok = () => compatibleOutput([step("Floyd-Steinberg")], w, h, b.buffer, a.buffer, true);
  expect(ok()).toBe(true);
  const end = b.length - 1;
  b[end] ^= 0x01000000;
  expect(ok()).toBe(false);
  b[end] ^= 0x01000001;
  expect(ok()).toBe(false);
  b.fill(0xff000000);
  expect(ok()).toBe(false);
});
it("tolerates an adjacent flow-line sample but rejects off-palette ink, erased blocks and isolated marks", () => {
  const e = { ...step("Line Art"), options: { mode: "FDOG" } };
  const expected = frame((x) => (x > 64 ? 255 : 0));
  const ok = (candidate: Uint8Array<ArrayBuffer>) =>
    compatibleOutput([e], width, height, candidate.buffer, expected.buffer);
  const moved = expected.slice();
  moved.set([255, 255, 255, 255], 64 * 4);
  expect(ok(moved)).toBe(true);
  moved[64 * 4] = 254;
  expect(ok(moved)).toBe(false);
  expect(ok(frame((x) => (x === 8 || x > 64 ? 255 : 0)))).toBe(false);
  expect(ok(frame((x) => (x > 63 ? 255 : 0)))).toBe(false);
  const speck = expected.slice();
  speck.set([255, 255, 255, 255], 44 * 4);
  expect(ok(speck)).toBe(false);
});

it("allows a rare lead edge tie only in standalone Stained Glass, with exact opacity", () => {
  const original = new Uint8Array(512 * 256 * 4).fill(255);
  const drawn = original.slice();
  const glass = step("Stained Glass");
  const accepts = (chain = [glass]) =>
    compatibleOutput(chain, 512, 256, drawn.buffer, original.buffer);
  drawn[0] -= 46;
  expect(accepts()).toBe(true);
  expect(accepts([glass, step("Invert")])).toBe(false);
  expect(
    compatibleOutput(
      [{ ...glass, mix: { strength: 0.5 } }],
      512,
      256,
      drawn.buffer,
      original.buffer,
    ),
  ).toBe(false);
  drawn[3]--;
  expect(accepts()).toBe(false);
  drawn[3]++;
  drawn[4] -= 46;
  expect(accepts()).toBe(false);
  drawn[4] += 46;
  drawn[0] = 0;
  expect(accepts()).toBe(false);
});

it("limits extra camera rounding to a small flash artifact or an active degauss edge", () => {
  const plain = frame(() => 100);
  const changed = plain.slice();
  const accepts = (name: string, extra = {}) => {
    const filter = step(name);
    return compatibleOutput(
      [{ ...filter, options: { ...filter.options, ...extra } }],
      width,
      height,
      changed.buffer,
      plain.buffer,
    );
  };
  changed[0] = 115;
  expect(accepts("Mavica FD7", { flash: true })).toBe(true);
  expect(accepts("Mavica FD7")).toBe(false);
  expect(accepts("JPEG Artifact")).toBe(false);
  changed[0] = 180;
  expect(accepts("Mavica FD7", { flash: true })).toBe(false);
  expect(accepts("CRT Degauss")).toBe(false);
  const active = { _crtBurstFrame: 5 };
  expect(accepts("CRT Degauss", active)).toBe(true);
  changed[3] = 254;
  expect(accepts("CRT Degauss", active)).toBe(false);
  changed.set(plain);
  for (let i = 0; i < 20; i++) changed[4 * i] = 106;
  expect(accepts("CRT Degauss", active)).toBe(false);
});

it("bounds isolated coefficient ties to JPEG output and rejects a shifted field or dropped block", () => {
  const expected = frame(() => 114);
  const near = frame((x, y) => (x < 4 && y < 4 ? 120 : 114));
  expect(check("JPEG Artifact", near, expected)).toBe(true);
  expect(check("Ordered", near, expected)).toBe(false);
  expect(
    check(
      "JPEG Artifact",
      frame(() => 116),
      expected,
    ),
  ).toBe(false);
  expect(
    check(
      "JPEG Artifact",
      frame((x, y) => (x < 8 && y < 8 ? 0 : 114)),
      expected,
    ),
  ).toBe(false);
  near[0] = 255;
  expect(check("JPEG Artifact", near, expected)).toBe(false);
  near[0] = 120;
  near[3] = 254;
  expect(check("JPEG Artifact", near, expected)).toBe(false);
});
it.each([["CMYK Halftone", 16]] as const)(
  "limits sparse %s edge ties to a single ink step",
  (name, limit) => {
    const a = frame(() => 128),
      b = a.slice(),
      print = step(name);
    b[0] += limit;
    expect(check(name, a, b)).toBe(true);
    expect(compatibleOutput([print, step("Quantize")], width, height, a.buffer, b.buffer)).toBe(
      false,
    );
    b[0]++;
    expect(check(name, a, b)).toBe(false);
    b[0]--;
    b[3]--;
    expect(check(name, a, b)).toBe(false);
    expect(
      check(
        name,
        a,
        frame(() => 128 + limit),
      ),
    ).toBe(false);
  },
);

it("allows an isolated amplified rounding tie after, but never in, a temporal result", () => {
  const expected = frame(() => 100);
  const rain = { ...step("Matrix Rain"), mix: { strength: 0.5 } };
  const chain = [rain, step("Levels")];
  const actual = expected.slice();
  const check = (steps: typeof chain) =>
    compatibleOutput(steps, width, height, actual.buffer, expected.buffer);
  actual[0] += 2;
  expect(check(chain)).toBe(true);
  expect(check([rain])).toBe(false);
  expect(check([...chain, step("Quantize")])).toBe(false);
  actual[0]++;
  expect(check(chain)).toBe(false);
  actual[0]--;
  actual[3]--;
  expect(check(chain)).toBe(false);
  expect(compatibleOutput(chain, width, height, frame(() => 102).buffer, expected.buffer)).toBe(
    false,
  );
});

it("accepts sparse K-means ties between the very same colors only", () => {
  const expected = frame((x) => (x < 64 ? 20 : 180)),
    actual = expected.slice();
  actual.fill(180, 0, 3);
  expect(check("K-means", actual, expected)).toBe(true);
  expect(check("Median Cut", actual, expected)).toBe(false);
  actual[0] = 178;
  expect(check("K-means", actual, expected)).toBe(false);
  actual[0] = 180;
  actual[3]--;
  expect(check("K-means", actual, expected)).toBe(false);
  expect(
    check(
      "K-means",
      frame((x) => (x < 63 ? 20 : 180)),
      expected,
    ),
  ).toBe(false);
  const single = frame(() => 180);
  single.set([20, 20, 20, 255]);
  expect(
    check(
      "K-means",
      frame(() => 180),
      single,
    ),
  ).toBe(false);
});

it("allows paper texture variation behind independent ink, never in the input that determines the ink", () => {
  const paper = step("Watercolor");
  const line = {
    ...step("Line Art"),
    branch: { id: "ink", beside: 1, blend: "multiply" as const },
  };
  const reference = frame(() => 180);
  const changed = reference.slice();
  changed[0] -= 4;
  const compare = (chain: Parameters<typeof compatibleOutput>[0]) =>
    compatibleOutput(chain, width, height, changed.buffer, reference.buffer);
  expect(compare([paper, line])).toBe(true);
  expect(compare([paper, { ...line, branch: { ...line.branch, beside: 0 } }])).toBe(false);
  expect(compare([paper, step("Line Art")])).toBe(false);
  expect(compare([paper, { ...line, mix: { strength: 0.7 } }])).toBe(false);
  changed[3] = 254;
  expect(compare([paper, line])).toBe(false);
  changed[3] = 255;
  changed[0] = 0;
  expect(compare([paper, line])).toBe(false);
});

it("bounds isolated refraction errors after a second hardware texture sample", () => {
  const chain = [step("Ripple"), step("Caustics")];
  const reference = frame(() => 0);
  const compare = (other: Uint8Array<ArrayBuffer>) =>
    compatibleOutput(chain, width, height, other.buffer, reference.buffer);
  const changed = reference.slice();
  changed[0] = 16;
  expect(compare(changed)).toBe(true);
  changed[0] = 100;
  expect(compare(changed)).toBe(false);
  expect(compare(frame((x) => (x === 0 ? 6 : 0)))).toBe(false);
});

it("judges reduced diffusion in neighborhoods of dots while checking every restored pixel", () => {
  const entry = { ...step("Floyd-Steinberg"), resolution: 0.25 };
  const scan = (phase: number) =>
    frame((x, y) => (((x >> 2) + (y >> 2) + phase) % 3 === 0 ? 255 : 0));
  const reference = scan(0);
  const accepts = (candidate: Uint8Array<ArrayBuffer>) =>
    compatibleOutput([entry], width, height, candidate.buffer, reference.buffer);
  const shifted = scan(1);
  expect(accepts(shifted)).toBe(true);
  expect(accepts(frame((x, y) => (x < 48 ? 0 : reference[(x + y * width) * 4])))).toBe(false);
  // A horizontal grating has the same coverage but a different texture.
  expect(accepts(frame((_x, y) => ((y >> 2) % 3 === 0 ? 255 : 0)))).toBe(false);
  shifted[0] = 17;
  expect(accepts(shifted)).toBe(false);
  shifted[0] = 0;
  shifted[3] = 30;
  expect(accepts(shifted)).toBe(false);
});
