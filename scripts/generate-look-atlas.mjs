/**
 * Draws two sheets of pictures, and writes where each picture is:
 * - every premade chain, in public/looks/atlas.webp and ChainList/lookAtlas.json
 * - every filter with its default settings, in public/looks/filters.webp and
 *   FilterPicker/filterAtlas.json
 * Pictures are kept by what the chain does, so only new and changed ones are drawn again.
 *
 * Usage: npm run looks            draws what changed
 *        npm run looks -- --all   draws everything, after changing how a filter looks
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";
import { createServer } from "vite";

const STILL = "/test-assets/image/monarch.png";
const CLIP = "/test-assets/video/stefan_sif.mp4";
/** `size` is what filters work on, against the tile. Change `recipe` to draw all again. */
const SHEETS = [
  {
    kind: "looks",
    tile: { width: 144, height: 90 },
    size: 2,
    frames: 5,
    columns: 20,
    quality: 0.7,
    recipe: 2,
    image: "public/looks/atlas.webp",
    map: "src/components/ChainList/lookAtlas.json",
  },
  {
    kind: "filters",
    tile: { width: 96, height: 60 },
    size: 1.5,
    frames: 1,
    columns: 20,
    quality: 0.7,
    recipe: 1,
    image: "public/looks/filters.webp",
    map: "src/components/FilterPicker/filterAtlas.json",
  },
];

const root = path.resolve(import.meta.dirname, "..");
const all = process.argv.includes("--all");

const server = await createServer({
  root,
  logLevel: "error",
  server: { host: "127.0.0.1", port: 0, hmr: false, watch: null },
});
await server.listen();
const { port } = server.httpServer.address();
const browser = await chromium.launch({
  executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined,
});
try {
  const page = await browser.newPage();
  await page.goto(`http://127.0.0.1:${port}/wasm-smoke.html`);
  const lists = await page.evaluate(async () => {
    const [engine, presets, atlas, picker] = await Promise.all([
      import("/packages/ditherer-filters/src/index.ts"),
      import("/src/components/ChainList/presets.ts"),
      import("/src/components/ChainList/lookAtlas.ts"),
      import("/src/components/ChainList/pickerDefaults.ts"),
    ]);
    await engine.wasmReady;
    const entries = [...engine.filterList, ...engine.archivedFilters];
    const filterOf = (name) => entries.find((entry) => entry.displayName === name).filter;
    const picked = picker.pickedOptions(entries);
    const picture = (key, name, steps) => ({
      key,
      name,
      chain: steps.map((step, index) => ({
        id: String(index),
        filter: filterOf(step.name),
        options: step.options,
        mix: step.mix,
        branch: step.branch,
      })),
      moving: false,
      temporal: steps.some((step) => engine.hasTemporalBehavior({ filter: filterOf(step.name) })),
    });
    globalThis.engine = engine;
    globalThis.lists = {
      looks: presets.CHAIN_PRESETS.map((preset) => ({
        ...picture(atlas.lookKey(preset.filters), preset.name, preset.filters),
        moves: preset.category === "Motion",
      })),
      filters: entries
        .filter((entry) => entry && entry.displayName !== "None")
        .map(({ id, displayName: name, filter }) => {
          // As a new pick starts, which can differ from the defaults of old links.
          const options = picked[name];
          const key = atlas.lookKey([{ name, options: { ...filter.defaults, ...options } }]);
          return { ...picture(key, name, [{ name, options }]), id };
        }),
    };
    return Object.fromEntries(
      Object.entries(globalThis.lists).map(([kind, list]) => [
        kind,
        list.map(({ key, id, name, moves }) => ({ key, id, name, moves })),
      ]),
    );
  });

  for (const sheet of SHEETS) {
    const looks = lists[sheet.kind];
    const { tile: TILE, columns: COLUMNS } = sheet;
    const recipe = [TILE, sheet.frames, STILL, CLIP, sheet.recipe, sheet.size];
    const cacheDir = path.join(
      root,
      "node_modules/.cache/ditherer-looks",
      createHash("sha1").update(JSON.stringify(recipe)).digest("hex").slice(0, 10),
    );
    fs.mkdirSync(cacheDir, { recursive: true });
    const cacheFile = (look) => path.join(cacheDir, `${look.key}.png`);
    // The width of a kept strip, from its PNG header, says how many frames it has.
    const framesOf = (look) =>
      Math.round(fs.readFileSync(cacheFile(look)).readUInt32BE(16) / TILE.width);
    const due = looks.filter(
      (look) => all || !fs.existsSync(cacheFile(look)) || (look.moves && framesOf(look) === 1),
    );
    if (due.length > 0)
      await page.evaluate(
        async ({ kind, tile, size, count, still, clip }) => {
          const crop = (source, width, height) => {
            // Larger than the tile, so that patterns keep their proportions.
            const canvas = document.createElement("canvas");
            canvas.width = tile.width * size;
            canvas.height = tile.height * size;
            const scale = Math.max(canvas.width / width, canvas.height / height);
            canvas
              .getContext("2d")
              .drawImage(
                source,
                (canvas.width - width * scale) / 2,
                (canvas.height - height * scale) / 2,
                width * scale,
                height * scale,
              );
            return canvas;
          };
          const image = new Image();
          image.src = still;
          await image.decode();
          const stillInput = crop(image, image.naturalWidth, image.naturalHeight);
          const video = document.createElement("video");
          video.muted = true;
          video.src = clip;
          await new Promise((resolve) => (video.onloadeddata = resolve));
          const clipInputs = [];
          for (let i = 0; i < count + 10; i += 1) {
            video.currentTime = 1 + i * 0.08;
            await new Promise((resolve) => (video.onseeked = resolve));
            clipInputs.push(crop(video, video.videoWidth, video.videoHeight));
          }
          const sample = (canvas) => {
            const small = document.createElement("canvas");
            small.width = 48;
            small.height = 30;
            const context = small.getContext("2d");
            context.drawImage(canvas, 0, 0, 48, 30);
            return context.getImageData(0, 0, 48, 30).data.filter((_, index) => index % 4 < 3);
          };
          const mean = (values) => values.reduce((sum, value) => sum + value, 0) / values.length;
          /** Whether a still picture comes out blank, or as it went in. */
          const needsMotion = async (look) => {
            const session = globalThis.engine.createFilterSession(look.chain);
            let result = stillInput;
            for (let i = 0; i < 4; i += 1)
              result = (await session.process(stillInput, { isAnimating: true })).canvas;
            const after = [...sample(result)];
            const before = sample(stillInput);
            session.dispose();
            const level = mean(after);
            const contrast = Math.sqrt(mean(after.map((value) => (value - level) ** 2)));
            const change = mean(after.map((value, index) => Math.abs(value - before[index])));
            return contrast < 10 || change < 6;
          };
          globalThis.drawLook = async (key) => {
            const look = globalThis.lists[kind].find((entry) => entry.key === key);
            if (look.temporal) look.moving = look.moves || (await needsMotion(look));
            // What builds up over time starts out empty.
            const inputs = look.moving ? clipInputs : Array(look.temporal ? 4 : 1).fill(stillInput);
            const frames = look.moving ? count : 1;
            const strip = document.createElement("canvas");
            strip.width = tile.width * frames;
            strip.height = tile.height;
            const context = strip.getContext("2d");
            context.imageSmoothingQuality = "high";
            const session = globalThis.engine.createFilterSession(look.chain);
            for (const [index, input] of inputs.entries()) {
              const { canvas } = await session.process(input, {
                isAnimating: look.temporal,
                hasVideoInput: look.moving,
              });
              const frame = index - (inputs.length - frames);
              if (frame >= 0)
                context.drawImage(canvas, frame * tile.width, 0, tile.width, tile.height);
            }
            session.dispose();
            return { png: strip.toDataURL("image/png").split(",")[1], frames };
          };
        },
        {
          kind: sheet.kind,
          tile: TILE,
          size: sheet.size,
          count: sheet.frames,
          still: STILL,
          clip: CLIP,
        },
      );
    for (const look of due) {
      const { png } = await page.evaluate((key) => globalThis.drawLook(key), look.key);
      fs.writeFileSync(cacheFile(look), Buffer.from(png, "base64"));
    }
    for (const look of looks) look.moving = framesOf(look) > 1;

    // Strips first, each kept on one row, then single pictures in what is left.
    const places = {};
    const rows = [];
    for (const look of looks.toSorted((a, b) => Number(b.moving) - Number(a.moving))) {
      const frames = look.moving ? sheet.frames : 1;
      let row = rows.findIndex((used) => used + frames <= COLUMNS);
      if (row < 0) row = rows.push(0) - 1;
      places[look.key] = [rows[row], row, frames];
      rows[row] += frames;
    }
    const webp = await page.evaluate(
      async ({ strips, tile, columns, rowCount, quality }) => {
        const canvas = document.createElement("canvas");
        canvas.width = columns * tile.width;
        canvas.height = rowCount * tile.height;
        const context = canvas.getContext("2d");
        for (const { png, column, row } of strips) {
          const image = new Image();
          image.src = `data:image/png;base64,${png}`;
          await image.decode();
          context.drawImage(image, column * tile.width, row * tile.height);
        }
        return canvas.toDataURL("image/webp", quality).split(",")[1];
      },
      {
        tile: TILE,
        quality: sheet.quality,
        columns: COLUMNS,
        rowCount: rows.length,
        strips: looks.map((look) => ({
          png: fs.readFileSync(cacheFile(look)).toString("base64"),
          column: places[look.key][0],
          row: places[look.key][1],
        })),
      },
    );
    const file = Buffer.from(webp, "base64");
    const imageFile = path.join(root, sheet.image);
    fs.mkdirSync(path.dirname(imageFile), { recursive: true });
    fs.writeFileSync(imageFile, file);
    const version = createHash("sha1").update(file).digest("hex").slice(0, 8);
    const map = { version, columns: COLUMNS, rows: rows.length };
    // One picture each, so a filter's place is its place in the list.
    if (sheet.kind === "filters") map.filters = looks.map((look) => look.id);
    else map.looks = places;
    fs.writeFileSync(path.join(root, sheet.map), `${JSON.stringify(map)}\n`);
    execFileSync("npx", ["oxfmt", sheet.map], { cwd: root });
    console.log(
      `${sheet.kind}: ${due.length} of ${looks.length} drawn. ${Math.round(file.length / 1024)} KB, ${rows.length} rows.`,
    );
  }
} finally {
  await browser.close();
  await server.close();
}
