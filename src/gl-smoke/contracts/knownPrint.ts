import { filterIndex } from "@gyng/ditherer-filters";
import { canvasPixels } from "../fixtures";
import type { CheckResult } from "../types";

const N = 200;
type Paint = (ctx: CanvasRenderingContext2D) => void;
type Color = [number, number, number];

const flat =
  (r: number, g = r, b = r): Paint =>
  (ctx) => {
    ctx.fillStyle = `rgb(${r}, ${g}, ${b})`;
    ctx.fillRect(0, 0, N, N);
  };
/** A hill with its top in the middle. */
const hill: Paint = (ctx) => {
  const shade = ctx.createRadialGradient(N / 2, N / 2, 0, N / 2, N / 2, N / 2);
  shade.addColorStop(0, "white");
  shade.addColorStop(1, "black");
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, N, N);
};

async function draw(name: string, paint: Paint, options: Record<string, unknown>) {
  const input = document.createElement("canvas");
  input.width = input.height = N;
  paint(input.getContext("2d")!);
  const filter = filterIndex[name];
  const out = canvasPixels(
    (await filter.func(input, {
      ...filter.defaults,
      _webglAcceleration: true,
      ...options,
    })) as HTMLCanvasElement,
  );
  if (!out) throw Error(`${name} readback failed`);
  return out;
}

/** The mean color of a square. */
function mean(p: Uint8ClampedArray, x = 0, y = 0, side = N): Color {
  const sum: Color = [0, 0, 0];
  for (let row = y; row < y + side; row++)
    for (let col = x; col < x + side; col++)
      for (let c = 0; c < 3; c++) sum[c] += p[4 * (row * N + col) + c];
  return sum.map((v) => v / side ** 2) as Color;
}

/** How often neighbors in a row differ clearly, which counts lines. */
function spread(p: Uint8ClampedArray) {
  let edges = 0;
  for (let i = 0; i + 7 < p.length; i += 4) if (Math.abs(p[i] - p[i + 4]) > 24) edges++;
  return edges;
}

const INK = { inkColor: [0, 0, 0], paperColor: [255, 255, 255] };

/** Halftones cover the share of paper that the tone asks for. Maps light the hills from one side. */
export async function runPrintContracts(): Promise<CheckResult> {
  const wrong: string[] = [];
  const near = (what: string, got: number, wanted: number, by: number) => {
    if (Math.abs(got - wanted) > by) wrong.push(`${what} is ${got.toFixed(1)}, not ${wanted}`);
  };

  for (const dotShape of ["ROUND", "EUCLIDEAN", "ELLIPTICAL", "DIAMOND", "LINE"])
    for (const tone of [26, 128, 204]) {
      const print = await draw("CMYK Halftone", flat(tone), {
        dotShape,
        dotSize: 10,
        inks: "SINGLE",
        ...INK,
      });
      near(`${dotShape} dots at ${tone}`, mean(print)[0], tone, 3);
    }
  // Full magenta over full yellow is the red that ISO 12647-2 aims for, not a pure one.
  const red = mean(
    await draw("CMYK Halftone", flat(255, 0, 0), {
      inks: "PROCESS",
      paperColor: [239, 241, 244],
    }),
  );
  [215, 29, 36].forEach((v, i) => near(`overprint channel ${i}`, red[i], v, 1));
  const plain = mean(await draw("CMYK Halftone", flat(128), { inks: "SINGLE", ...INK }))[0];
  const gained = mean(
    await draw("CMYK Halftone", flat(128), { inks: "SINGLE", gain: 0.2, ...INK }),
  )[0];
  near("a dot gain of 20%", (plain - gained) / 255, 0.2, 0.02);

  // An edge halfway through a cell stays there when the lines follow it.
  const edge = await draw(
    "Halftone Line",
    (ctx) => {
      flat(255)(ctx);
      ctx.fillStyle = "black";
      ctx.fillRect(0, 0, 104, N);
    },
    { sharp: true, cellSize: 16, inkColor: [0, 0, 0], paperColor: [255, 255, 255] },
  );
  near("ink left of an edge", mean(edge, 40, 40, 58)[0], 0, 2);
  near("paper right of an edge", mean(edge, 112, 40, 58)[0], 255, 2);

  for (const process of ["PHOTOGRAVURE", "ROTOGRAVURE", "COLLOTYPE", "LITHOGRAPH", "AQUATINT"]) {
    const tones: number[] = [];
    for (const tone of [0, 64, 128, 192, 255])
      tones.push(
        mean(
          await draw("Fine Print", flat(tone), {
            process,
            contrast: 1,
            ink: [0, 0, 0],
            paper: [255, 255, 255],
          }),
        )[0],
      );
    if (tones.some((v, i) => i > 0 && v < tones[i - 1] + 10))
      wrong.push(`${process} tones do not rise: ${tones.map(Math.round).join(", ")}`);
    near(`${process} middle tone`, tones[2], 128, 36);
  }

  for (const style of ["TANAKA", "SWISS"]) {
    const map = await draw("Survey Map", hill, { style, water: 0, age: 0, contours: 12 });
    const lit = mean(map, 45, 45, 30)[0];
    const shaded = mean(map, 125, 125, 30)[0];
    if (lit < shaded + 20)
      wrong.push(
        `${style} is not lit from the top left: ${lit.toFixed(0)} and ${shaded.toFixed(0)}`,
      );
  }
  const level = mean(await draw("Survey Map", flat(150), { style: "ENGRAVED", age: 0, woods: 0 }));
  const steep = mean(
    await draw("Survey Map", hill, { style: "ENGRAVED", smooth: 20, age: 0, woods: 0, water: 0 }),
    40,
    85,
    30,
  );
  if (steep[0] > level[0] - 15) wrong.push("a slope has no more hachures than level ground");
  const sea = mean(await draw("Survey Map", flat(20), { style: "CHART", water: 0.5, age: 0 }));
  const land = mean(await draw("Survey Map", flat(230), { style: "CHART", water: 0.5, age: 0 }));
  if (land[0] < land[2] + 30 || sea[0] > sea[2] + 12) wrong.push("a chart has no buff land or sea");

  const planes = await draw("Neoplastic Grid", flat(200, 30, 20), { line: 0 });
  const [r, g, b] = mean(planes);
  if (r < g + 60 || r < b + 60) wrong.push("a red picture gives no red planes");

  const grid = { wander: 0, glow: 0 };
  const streets = async (tone: number) =>
    spread(await draw("City Map", flat(tone), { ...grid, style: "NEON", water: 0 }));
  const busy = await streets(230);
  const quiet = await streets(40);
  if (busy < quiet * 1.3) wrong.push(`bright places have no more streets: ${busy} and ${quiet}`);
  const lake = mean(await draw("City Map", flat(20), { style: "NEON", water: 0.5 }));
  const town = mean(await draw("City Map", flat(230), { style: "NEON", water: 0.5 }));
  if (lake[2] < lake[0] + 15 || town[0] < town[1] + 40)
    wrong.push("a neon map has no blue water or pink streets");
  for (const style of ["CUP", "FANS", "CARPET", "OPART", "WALLPAPER"]) {
    const tones: number[] = [];
    for (const tone of [30, 128, 225])
      tones.push(mean(await draw("Retro Pattern", flat(tone), { style }))[0]);
    if (tones[1] < tones[0] + 12 || tones[2] < tones[1] + 12)
      wrong.push(`${style} tones do not rise: ${tones.map(Math.round).join(", ")}`);
  }

  return wrong.length ? { ok: false, reason: wrong.join("; ") } : { ok: true };
}
