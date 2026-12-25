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
  // A steady beep in place of a microphone, for the mixer.
  args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"],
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
  await context.addInitScript((name) => localStorage.setItem("ditherer-theme", name), theme);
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

const makeReadme = async () => {
  const at = (name) => `docs/screenshots/${name}.jpg`;
  await makeStyles(at("styles"));
  await makeMotion("docs/screenshots/motion.gif");
  let page = await openApp("modern-dark", "image:monarch.png");
  await useLook(page, "Pen and Wash");
  await run(page, "Pin all previews");
  // The menu stays for more changes.
  await page.keyboard.press("Escape");
  await settle(page);
  await finish(page, at("editor"));

  page = await openApp("modern-light", "image:monarch.png");
  await run(page, "Browse looks");
  // The previews are drawn one after another.
  await page.waitForTimeout(6000);
  await finish(page, at("looks"));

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

  page = await openApp("modern-dark", "image:monarch.png");
  await useLook(page, "Cyberpunk");
  await run(page, "Mixer");
  await page.getByRole("button", { name: "Suggest a mix" }).click();
  await page.getByRole("button", { name: "Create mix" }).click();
  // Closes what the mix was chosen in, and leaves the mixer open.
  await page.keyboard.press("Escape");
  await page.waitForTimeout(3000);
  await finish(page, at("mixer"));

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
