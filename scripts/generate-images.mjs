/**
 * Makes the pictures that show the app elsewhere, from the app as it is now:
 * - `link`: public/og-image.jpg for links to the site, and docs/social-preview.png, which goes
 *   into the settings of the repository by hand, as GitHub has no other way
 * - `icons`: the PNG icons, from public/favicon.svg
 * - `readme`: docs/screenshots
 * - `install`: public/screenshots, which browsers show when the app is installed
 *
 * Usage: npm run images                    makes all of them
 *        npm run images -- link readme     only these
 */
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";
import { createServer } from "vite";

const TAGLINE = "Filter, paint and animate photos and videos";
/** Side by side, from left to right. The first is the photo itself. */
const STRIPS = [null, "Floyd-Steinberg", "Halftone", "Toy Bricks", "CRT emulation", "Kintsugi"];
/** The looks of the picture at the top of the README. */
const STYLES = [
  "Ditherpunk Blue Noise",
  "Gameboy Screen",
  "Risograph",
  "Pen and Wash",
  "Stained Glass",
  "Manga Page",
  "Midnight Halftone",
  "Retro TV",
  "Liquid Gold",
  "Glitch Art",
  "First Snow",
];
const STYLE_SIZE = { width: 624, height: 416 };
const HERO = [
  "Ditherpunk Blue Noise",
  "Risograph",
  "Pen and Wash",
  "Gameboy Screen",
  "Neon Outlines",
  "Stained Glass",
  "Midnight Halftone",
];
const wave = (y, sway, from = 0, to = 540) =>
  Array.from({ length: 9 }, (_, i) => [
    from + ((to - from) * i) / 8,
    y + sway * Math.sin(i * 1.3 + y),
  ]);
const oil = (color, size, points) => ({ tool: "brush", tip: "oil", color, size, points });
const flat = (color, size, points) => ({ tool: "brush", color, size, points });
const ink = (size, points) => ({ tool: "brush", tip: "ink", color: "#1a1230", size, points });
/** Fills what lies between two edges with one stroke that goes up and down. */
const fillBetween = (from, to, step, top, bottom) =>
  Array.from({ length: Math.floor((to - from) / step) + 1 }, (_, i) => {
    const x = from + i * step;
    return i % 2
      ? [
          [x, bottom(x)],
          [x, top(x)],
        ]
      : [
          [x, top(x)],
          [x, bottom(x)],
        ];
  }).flat();
const disc = (x, y, radius) =>
  fillBetween(
    x - radius,
    x + radius,
    3,
    (at) => y - Math.sqrt(radius ** 2 - (at - x) ** 2),
    (at) => y + Math.sqrt(radius ** 2 - (at - x) ** 2),
  );
const SEA = 238;
/** From the sky down to the birds. */
const SUNSET = [
  oil("#2b2d6e", 60, wave(20, 4)),
  oil("#6a3d8f", 56, wave(65, 5)),
  oil("#c2497e", 52, wave(108, 5)),
  oil("#f2734f", 50, wave(150, 4)),
  oil("#ffb347", 48, wave(190, 4)),
  oil("#ffe08a", 40, wave(222, 2)),
  flat("#fff3c4", 6, disc(350, 186, 34)),
  flat(
    "#5b4590",
    10,
    fillBetween(
      0,
      250,
      6,
      (x) => 175 + 24 * Math.sin(x / 34) + x / 9,
      () => SEA,
    ),
  ),
  flat(
    "#3a2c66",
    10,
    fillBetween(
      0,
      170,
      6,
      (x) => 202 + 9 * Math.sin(x / 19) + x / 6,
      () => SEA,
    ),
  ),
  flat(
    "#5b4590",
    10,
    fillBetween(
      440,
      540,
      6,
      (x) => 232 - (x - 440) / 2.6,
      () => SEA,
    ),
  ),
  oil("#274b7a", 44, wave(262, 3)),
  oil("#1f3c6b", 50, wave(304, 4)),
  oil("#182f58", 52, wave(348, 4)),
  oil("#10213f", 50, wave(388, 3)),
  ...[250, 266, 283, 302, 322, 344].map((y, i) =>
    flat(["#fff3c4", "#ffe08a", "#ffc46b", "#ff9f5a", "#f2734f", "#c2497e"][i], 6, [
      [350 - 46 + i * 5, y],
      [350 + 40 - i * 3, y + 1],
    ]),
  ),
  flat(
    "#fff6e0",
    5,
    fillBetween(
      170,
      206,
      3,
      (x) => 300 - (x - 166) * 2.2,
      () => 302,
    ),
  ),
  flat(
    "#ffd9b0",
    5,
    fillBetween(
      214,
      240,
      3,
      (x) => 226 + (x - 214) * 2.6,
      () => 302,
    ),
  ),
  ink(4, [
    [210, 208],
    [210, 314],
  ]),
  flat(
    "#1a1230",
    7,
    fillBetween(
      158,
      254,
      4,
      () => 312,
      (x) => 328 - Math.abs(x - 206) / 5,
    ),
  ),
  ink(5, [
    [96, 84],
    [108, 76],
    [116, 86],
    [126, 76],
    [138, 84],
  ]),
  ink(4, [
    [150, 112],
    [159, 106],
    [165, 113],
    [173, 106],
    [182, 112],
  ]),
];

/** The looks of the moving picture, from the top left. */
const MOTION = {
  clips: [
    { name: "Motion Neon", media: "video/ice_4cif.mp4", from: 0.5 },
    { name: "Echo Dance", media: "video/ice_4cif.mp4", from: 0.5 },
    { name: "Up in Flames", media: "image/monarch.png" },
    { name: "Open Sea", media: "image/sailboat.png" },
  ],
  width: 320,
  height: 214,
  count: 30,
  fps: 12,
  lead: 12,
};
const LINKS = [
  { file: "public/og-image.jpg", width: 1200, height: 630 },
  { file: "docs/social-preview.png", width: 1280, height: 640 },
];
const ICONS = [
  { file: "public/icon-192.png", side: 192 },
  { file: "public/icon-512.png", side: 512 },
  { file: "public/apple-touch-icon.png", side: 180 },
];
const DARK = "#0c0c0c";
const KINDS = ["link", "icons", "readme", "install"];

const root = path.resolve(import.meta.dirname, "..");
const wanted = process.argv.slice(2);
const unknown = wanted.filter((kind) => !KINDS.includes(kind));
if (unknown.length > 0) {
  console.error(`Unknown: ${unknown.join(", ")}. Choose from ${KINDS.join(", ")}.`);
  process.exit(1);
}
const makes = (kind) => wanted.length === 0 || wanted.includes(kind);
const inline = (file, type) =>
  `data:${type};base64,${fs.readFileSync(path.join(root, file)).toString("base64")}`;

const server = await createServer({
  root,
  logLevel: "error",
  server: { host: "127.0.0.1", port: 0, hmr: false, watch: null },
});
await server.listen();
const home = `http://127.0.0.1:${server.httpServer.address().port}`;
const browser = await chromium.launch({
  executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined,
});

const write = (file, data) => {
  fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  fs.writeFileSync(path.join(root, file), data);
  console.log(`${file} (${Math.round(data.length / 1024)} kB)`);
};
const shoot = async (page, file) => {
  const type = /\.png$/.test(file) ? "png" : "jpeg";
  const shot = await page.screenshot(type === "png" ? { type } : { type, quality: 88 });
  if (!file.endsWith(".webp")) return write(file, shot);
  const url = await page.evaluate(
    async (from) => {
      const image = new Image();
      image.src = from;
      await image.decode();
      const canvas = document.createElement("canvas");
      canvas.width = image.width;
      canvas.height = image.height;
      canvas.getContext("2d").drawImage(image, 0, 0);
      return canvas.toDataURL("image/webp", 0.85);
    },
    `data:image/jpeg;base64,${shot.toString("base64")}`,
  );
  return write(file, Buffer.from(url.split(",")[1], "base64"));
};

const makeLinks = async () => {
  const page = await browser.newPage();
  await page.goto(`${home}/wasm-smoke.html`);
  for (const { file, width, height } of LINKS) {
    const strips = await page.evaluate(
      async ({ names, width, height }) => {
        const engine = await import("/packages/ditherer-filters/src/index.ts");
        await engine.wasmReady;
        const photo = new Image();
        photo.src = "/test-assets/image/monarch.png";
        await photo.decode();
        const canvasOf = () => Object.assign(document.createElement("canvas"), { width, height });
        const input = canvasOf();
        const scale = Math.max(width / photo.width, height / photo.height);
        const wide = photo.width * scale;
        const high = photo.height * scale;
        input
          .getContext("2d")
          .drawImage(photo, (width - wide) / 2, (height - high) * 0.55, wide, high);
        const output = canvasOf();
        const each = width / names.length;
        for (const [index, name] of names.entries()) {
          let result = input;
          if (name) {
            const { filter } = engine.filterList.find((entry) => entry.displayName === name);
            const session = engine.createFilterSession([{ id: "0", filter }]);
            result = (await session.process(input)).canvas;
          }
          const place = [index * each, 0, each, height];
          output.getContext("2d").drawImage(result, ...place, ...place);
        }
        return output.toDataURL();
      },
      { names: STRIPS, width, height: height - 180 },
    );
    const sheet = await browser.newPage({ viewport: { width, height } });
    await sheet.setContent(`<style>
      @font-face { font-family: Pixel; src: url(${inline("src/styles/fonts/GeistPixel-Variable.woff2", "font/woff2")}) }
      @font-face { font-family: Sans; src: url(${inline("src/styles/fonts/Geist-Variable.woff2", "font/woff2")}) }
      body { margin: 0; background: ${DARK}; color: #ededed }
      img { display: block }
      h1 { font: 72px Pixel; margin: 28px 48px 0 }
      p { font: 27px Sans; margin: -2px 48px 0; color: #a0a0a0 }
    </style><img src="${strips}"><h1>Ditherer</h1><p>${TAGLINE}</p>`);
    await sheet.evaluate(() => document.fonts.ready);
    await shoot(sheet, file);
    await sheet.close();
  }
  await page.close();
};

const makeIcons = async () => {
  for (const { file, side } of ICONS) {
    const page = await browser.newPage({
      viewport: { width: side, height: side },
      colorScheme: "dark",
    });
    // The edges can be cut into a circle.
    await page.setContent(`<style>
      body { margin: 0; background: ${DARK} }
      img { display: block; margin: 16vw; width: 68vw; image-rendering: pixelated }
    </style><img src="${inline("public/favicon.svg", "image/svg+xml")}">`);
    await page.evaluate(() => document.querySelector("img").decode());
    await shoot(page, file);
    await page.close();
  }
};

const openApp = async (theme, media, view = {}) => {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    deviceScaleFactor: 1.5,
    serviceWorkers: "block",
    ...view,
  });
  await context.addInitScript((name) => {
    localStorage.setItem("ditherer-theme", name);
    globalThis.agentTools = [];
    document.modelContext = { registerTool: (tool) => void globalThis.agentTools.push(tool) };
  }, theme);
  const page = await context.newPage();
  await page.goto(`${home}/?testMedia=${encodeURIComponent(media)}`, { timeout: 120_000 });
  await page.locator("#boot").waitFor({ state: "detached" });
  await settle(page);
  return page;
};
/** Until the result is there and has stopped changing. */
const settle = async (page) => {
  await page.waitForFunction(
    () => {
      const button = [...document.querySelectorAll("button")].find(
        ({ textContent }) => textContent.trim() === "Export",
      );
      return button && !button.disabled;
    },
    null,
    { timeout: 60_000 },
  );
  await page.waitForTimeout(2500);
};
const run = async (page, name) => {
  await page.keyboard.press("ControlOrMeta+k");
  const menu = page.getByRole("dialog", { name: "Menu", exact: true });
  await menu.getByRole("combobox").fill(name);
  await menu.getByRole("option", { name }).first().click();
};
const useLook = async (page, name) => {
  await run(page, "Browse looks");
  const looks = page.getByRole("dialog", { name: "Looks", exact: true });
  await looks.getByRole("searchbox").fill(name);
  await looks.getByRole("option", { name, exact: true }).click();
  await looks.getByRole("button", { name: "Use look" }).click();
  await looks.waitFor({ state: "detached" });
  await settle(page);
};
const finish = async (page, file) => {
  // Away from anything that has a tooltip.
  await page.mouse.move(700, 20);
  await page.evaluate(() => document.activeElement?.blur());
  await page.waitForTimeout(600);
  await shoot(page, file);
  await page.context().close();
};

/** One photo in many looks, each with its name. */
const makeStyles = async (file) => {
  const page = await browser.newPage();
  await page.goto(`${home}/wasm-smoke.html`);
  const tiles = await page.evaluate(
    async ({ names, width, height }) => {
      const engine = await import("/packages/ditherer-filters/src/index.ts");
      const { CHAIN_PRESETS } = await import("/src/components/ChainList/presets.ts");
      await engine.wasmReady;
      const photo = new Image();
      photo.src = "/test-assets/image/monarch.png";
      await photo.decode();
      const input = Object.assign(document.createElement("canvas"), { width, height });
      const scale = Math.max(width / photo.width, height / photo.height);
      const [wide, high] = [photo.width * scale, photo.height * scale];
      input.getContext("2d").drawImage(photo, (width - wide) / 2, (height - high) / 2, wide, high);
      const pictures = [input.toDataURL()];
      for (const name of names) {
        const look = CHAIN_PRESETS.find((preset) => preset.name === name);
        if (!look) throw new Error(`There is no look called ${name}`);
        const steps = look.filters.map((step, index) => {
          const { filter } = engine.filterList.find((entry) => entry.displayName === step.name);
          return {
            ...step,
            id: String(index),
            filter: { ...filter, options: { ...filter.defaults, ...step.options } },
          };
        });
        const session = engine.createFilterSession(steps);
        pictures.push((await session.process(input)).canvas.toDataURL());
      }
      return pictures;
    },
    { names: STYLES, ...STYLE_SIZE },
  );
  await page.close();
  const sheet = await browser.newPage({
    viewport: { width: 1280, height: 3 * 246 + 8 },
    deviceScaleFactor: 1.5,
  });
  await sheet.setContent(`<style>
    @font-face { font-family: Sans; src: url(${inline("src/styles/fonts/Geist-Variable.woff2", "font/woff2")}) }
    body { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; margin: 8px; background: ${DARK}; color: #ededed; font: 15px Sans }
    figure { margin: 0 }
    img { display: block; width: 100% }
    figcaption { height: 30px; padding: 0 2px; line-height: 30px }
  </style>${tiles.map((tile, index) => `<figure><img src="${tile}"><figcaption>${["The photo", ...STYLES][index]}</figcaption></figure>`).join("")}`);
  await sheet.evaluate(() => document.fonts.ready);
  await sheet.setViewportSize({
    width: 1280,
    height: await sheet.evaluate(() => Math.ceil(document.body.getBoundingClientRect().bottom)),
  });
  await shoot(sheet, file);
  await sheet.close();
};

/** Four looks that move, side by side. */
const makeMotion = async (file) => {
  const page = await browser.newPage();
  await page.goto(`${home}/wasm-smoke.html`);
  const gif = await page.evaluate(async ({ clips, width, height, count, fps, lead }) => {
    const engine = await import("/packages/ditherer-filters/src/index.ts");
    const { CHAIN_PRESETS } = await import("/src/components/ChainList/presets.ts");
    const { encodeGif } = await import("/src/components/SaveAs/export/animatedGif.ts");
    await engine.wasmReady;
    const canvasOf = (wide, high) =>
      Object.assign(document.createElement("canvas"), { width: wide, height: high });
    const rows = Math.ceil(clips.length / 2);
    const frames = Array.from({ length: count }, () =>
      canvasOf(width * 2, height * rows).getContext("2d", { willReadFrequently: true }),
    );
    for (const [place, { name, media, from }] of clips.entries()) {
      const look = CHAIN_PRESETS.find((preset) => preset.name === name);
      const steps = look.filters.map((step, index) => {
        const { filter } = engine.filterList.find((entry) => entry.displayName === step.name);
        return {
          ...step,
          id: String(index),
          filter: { ...filter, options: { ...filter.defaults, ...step.options } },
        };
      });
      const session = engine.createFilterSession(steps);
      const isVideo = media.startsWith("video");
      const source = document.createElement(isVideo ? "video" : "img");
      source.src = `/test-assets/${media}`;
      if (isVideo) await new Promise((resolve) => (source.onloadeddata = resolve));
      else await source.decode();
      const wide = source.videoWidth || source.naturalWidth;
      const high = source.videoHeight || source.naturalHeight;
      const scale = Math.max(width / wide, height / high);
      // Some look back in time, so they get a few frames before the first that shows.
      for (let index = -lead; index < count; index += 1) {
        if (isVideo) {
          const seeked = new Promise((resolve) => (source.onseeked = resolve));
          source.currentTime = from + (index + lead) / fps;
          await seeked;
        }
        const input = canvasOf(width, height);
        input
          .getContext("2d")
          .drawImage(
            source,
            (width - wide * scale) / 2,
            (height - high * scale) / 2,
            wide * scale,
            high * scale,
          );
        const { canvas } = await session.process(input, {
          frameIndex: index + lead,
          isAnimating: true,
        });
        frames[index]?.drawImage(canvas, (place % 2) * width, Math.floor(place / 2) * height);
      }
    }
    const parts = await encodeGif(
      frames.map((context) => ({
        data: context.getImageData(0, 0, width * 2, height * rows).data,
        width: width * 2,
        height: height * rows,
        delay: 1000 / fps,
      })),
    );
    const reader = new FileReader();
    reader.readAsDataURL(new Blob(parts));
    await new Promise((resolve) => (reader.onload = resolve));
    return reader.result.split(",")[1];
  }, MOTION);
  await page.close();
  write(file, Buffer.from(gif, "base64"));
};

/** Writes pictures of a page as a GIF: `{ data, delay }`, with PNGs as base64. */
const writeGif = async (page, file, shots) => {
  const gif = await page.evaluate(async (shots) => {
    const { encodeGif } = await import("/src/components/SaveAs/export/animatedGif.ts");
    const frames = [];
    for (const { data, delay } of shots) {
      const image = new Image();
      image.src = `data:image/png;base64,${data}`;
      await image.decode();
      const { width, height } = image;
      const canvas = Object.assign(document.createElement("canvas"), { width, height });
      const context = canvas.getContext("2d");
      context.drawImage(image, 0, 0);
      frames.push({ data: context.getImageData(0, 0, width, height).data, width, height, delay });
    }
    const reader = new FileReader();
    reader.readAsDataURL(new Blob(await encodeGif(frames)));
    await new Promise((resolve) => (reader.onload = resolve));
    return reader.result.split(",")[1];
  }, shots);
  await page.context().close();
  write(file, Buffer.from(gif, "base64"));
};
/** Films the page as it is: `count` pictures, `delay` milliseconds apart. */
const film = async (page, count, delay) => {
  const shots = [];
  const client = await page.context().newCDPSession(page);
  client.on("Page.screencastFrame", ({ data, metadata, sessionId }) => {
    shots.push({ data, time: metadata.timestamp });
    client.send("Page.screencastFrameAck", { sessionId }).catch(() => {});
  });
  await client.send("Page.startScreencast", { format: "png" });
  await page.waitForTimeout(300);
  const start = Date.now() / 1000;
  await page.waitForTimeout(count * delay + 200);
  await client.send("Page.stopScreencast");
  return Array.from({ length: count }, (_, index) => {
    const time = start + (index * delay) / 1000;
    return { data: (shots.findLast((shot) => shot.time <= time) ?? shots[0]).data, delay };
  });
};
/** One picture of the page. */
const still = async (page, delay) => ({
  data: (await page.screenshot({ type: "png" })).toString("base64"),
  delay,
});
/** Runs one of the tools the app has for agents, see src/webmcp. */
const use = async (page, tool, args) => {
  const result = await page.evaluate(
    ([tool, args]) => globalThis.agentTools.find(({ name }) => name.endsWith(tool)).execute(args),
    [tool, args],
  );
  if (result?.error) throw new Error(`${tool}: ${result.error}`);
  return result;
};
const SMALL = { viewport: { width: 1000, height: 560 }, deviceScaleFactor: 1 };

/** One photo as one look after another, with the filters of each beside it. */
const makeHero = async (file) => {
  const page = await openApp("modern-dark", "image:monarch.png", SMALL);
  await page.mouse.move(300, 2);
  const shots = [];
  for (const preset of HERO) {
    await use(page, "setChain", { preset });
    await page.waitForTimeout(1500);
    shots.push(await still(page, 1000));
  }
  await writeGif(page, file, shots);
};

/** A sunset, stroke by stroke, and then in a few looks. */
const makePainting = async (file) => {
  const page = await openApp("modern-light", "image:monarch.png", SMALL);
  await page.getByRole("button", { name: "Clear chain" }).click();
  await use(page, "newCanvas", { width: 540, height: 400, color: "#f6e7cf" });
  await page.keyboard.press("d");
  await page.mouse.move(300, 2);
  await page.waitForTimeout(1500);
  const shots = [await still(page, 500)];
  for (const [index, stroke] of SUNSET.entries()) {
    await use(page, "draw", { strokes: [stroke], ...(index === 0 && { layer: "new" }) });
    await page.waitForTimeout(150);
    shots.push(await still(page, index === SUNSET.length - 1 ? 900 : 110));
  }
  for (const preset of ["Gameboy Screen", "Risograph", "Stained Glass"]) {
    await use(page, "setChain", { preset });
    await page.waitForTimeout(1500);
    shots.push(await still(page, 1000));
  }
  await writeGif(page, file, shots);
};

/** Text, paint that blends, an area with a filter of its own, and stickers above the filters. */
const makeLayers = async (file) => {
  const page = await openApp("modern-dark", "image:sailboat.png");
  await use(page, "setChain", { filters: [{ name: "Oil Painting" }] });
  await use(page, "draw", {
    layer: "newArea",
    strokes: [
      {
        tool: "brush",
        size: 130,
        points: [
          [0, 440],
          [170, 455],
          [340, 450],
          [512, 440],
        ],
      },
    ],
  });
  await use(page, "draw", {
    layer: "new",
    strokes: [
      {
        tool: "brush",
        tip: "watercolor",
        size: 170,
        color: "#ff7a3c",
        points: [
          [0, 60],
          [256, 90],
          [512, 50],
        ],
      },
      {
        tool: "brush",
        tip: "watercolor",
        size: 120,
        color: "#ff3b81",
        points: [
          [0, 190],
          [256, 170],
          [512, 190],
        ],
      },
    ],
  });
  const { layers } = await use(page, "draw", {
    layer: "new",
    strokes: [
      {
        tool: "sticker",
        shape: "star",
        size: 70,
        color: "#ffd60a",
        finish: "glitter",
        points: [[440, 70]],
      },
      {
        tool: "sticker",
        shape: "star",
        size: 40,
        color: "#ffffff",
        points: [[385, 120]],
        turn: 15,
      },
    ],
  });
  const paint = layers.filter(({ kind }) => kind === "paint");
  await use(page, "setLayer", { id: paint[0].id, blend: "multiply", opacity: 80 });
  await use(page, "setLayer", { id: paint[1].id, aboveFilters: true });
  await use(page, "setLayer", {
    text: "ADRIFT",
    font: "impact",
    fontSize: 96,
    color: "#ffffff",
    x: 36,
    y: 40,
    blend: "overlay",
  });
  await page.keyboard.press("d");
  await page
    .getByRole("navigation", { name: "Panels" })
    .getByRole("button", { name: "Layers" })
    .click();
  await page.getByText("Paint 1", { exact: true }).click();
  await settle(page);
  await finish(page, file);
};

/** The slideshow on the whole screen, with a new look on every second beat. */
const makeSlideshow = async (file) => {
  const page = await openApp("modern-dark", "image:BoatsColor.png", {
    viewport: { width: 640, height: 400 },
    deviceScaleFactor: 1,
  });
  // The same looks each time.
  await page.evaluate((state) => {
    Math.random = () => (state = (state * 16807) % 2147483647) / 2147483647;
  }, 23757);
  await run(page, "Slideshow");
  const dialog = page.getByRole("dialog", { name: "Slideshow" });
  await dialog.getByRole("textbox", { name: "New look every", exact: true }).fill("1");
  await dialog.getByRole("button", { name: "Start", exact: true }).click();
  await page.waitForTimeout(4000);
  await writeGif(page, file, await film(page, 32, 150));
};

/** The app beside its mixer, moving to a steady beat. Four beats at 120 a minute, so that it loops. */
const makeBeat = async (file) => {
  const page = await openApp("modern-dark", "image:monarch.png", {
    viewport: { width: 1000, height: 560 },
    deviceScaleFactor: 1,
  });
  await page.getByRole("button", { name: "Clear chain" }).click();
  for (const name of ["Spherize", "Chromatic aberration"]) {
    await page.getByRole("button", { name: "Add filter", exact: true }).click();
    await page.getByRole("combobox", { name: "Search filters" }).fill(name);
    await page.getByRole("option", { name }).first().click();
    await settle(page);
  }
  await run(page, "Audio mixer");
  const mixer = page.getByRole("dialog", { name: "Mixer", exact: true });
  await mixer.getByRole("combobox", { name: "Source" }).click();
  await page.getByRole("option", { name: "Steady beat" }).click();
  for (const setting of ["1. Spherize, Strength", "2. Chromatic aberration, Strength"]) {
    await mixer.getByRole("button", { name: `Connect ${setting}`, exact: true }).click();
    await page.getByRole("combobox", { name: "Search sounds" }).fill("Beat");
    await page.keyboard.press("Enter");
  }
  for (const amount of await mixer.getByRole("slider").all()) {
    await amount.focus();
    await page.keyboard.press("End");
  }
  await page.evaluate(() => document.activeElement?.blur());
  await page.mouse.move(300, 2);
  await page.waitForTimeout(2000);

  await writeGif(page, file, await film(page, 25, 80));
};

const makeReadme = async () => {
  const at = (name) => `docs/screenshots/${name}.jpg`;
  await makeStyles(at("styles"));
  await makeMotion("docs/screenshots/motion.gif");
  await makeHero("docs/screenshots/hero.gif");
  await makePainting("docs/screenshots/painting.gif");
  await makeSlideshow("docs/screenshots/slideshow.gif");
  await makeBeat("docs/screenshots/beat.gif");
  await makeLayers(at("layers"));
  let page = await openApp("modern-dark", "image:monarch.png");
  await useLook(page, "Pen and Wash");
  await run(page, "Pin all previews");
  // The menu stays for more changes.
  await page.keyboard.press("Escape");
  await settle(page);
  await finish(page, at("editor"));

  page = await openApp("modern-light", "image:fruits.png");
  // The same stickers each time.
  await page.evaluate(() => {
    let state = 7;
    Math.random = () => (state = (state * 16807) % 2147483647) / 2147483647;
  });
  await page.keyboard.press("d");
  await run(page, "Bling it");
  await page.getByRole("button", { name: "Layers" }).first().click();
  await settle(page);
  await finish(page, at("draw"));

  page = await openApp("default", "image:pepper.png");
  await finish(page, at("windows-98"));
};

const makeInstall = async () => {
  const at = (name) => `public/screenshots/${name}.webp`;
  let page = await openApp("modern-dark", "image:monarch.png", { deviceScaleFactor: 1 });
  await useLook(page, "Ditherpunk Blue Noise");
  await finish(page, at("wide"));
  page = await openApp("modern-dark", "image:monarch.png", {
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
  });
  await finish(page, at("phone"));
};

try {
  if (makes("link")) await makeLinks();
  if (makes("icons")) await makeIcons();
  if (makes("readme")) await makeReadme();
  if (makes("install")) await makeInstall();
} finally {
  await browser.close();
  await server.close();
}
