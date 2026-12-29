import { readFile } from "node:fs/promises";
import { unzipSync } from "fflate";
import { expect, type Download, type Locator, type Page } from "@playwright/test";
import {
  addButton,
  pickFilter,
  choose,
  setScale,
  openApp,
  playback,
  runCommand,
  setSlider,
  test,
  watchErrors,
} from "./app";

test.setTimeout(120_000);

const PNG = "89504e470d0a1a0a";

const openExport = async (page: Page, tab: "Image" | "Video") => {
  await page.getByRole("button", { name: "Export", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Export", exact: true });
  await dialog.getByRole("tab", { name: tab }).click();
  return dialog;
};

const save = async (page: Page, dialog: Locator) => {
  const downloadEvent = page.waitForEvent("download");
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  const download: Download = await downloadEvent;
  const path = await download.path();
  if (!path) throw new Error("Browser did not expose the downloaded artifact path");
  return { name: download.suggestedFilename(), bytes: await readFile(path) };
};

/** Collects console errors, so a failed export reports its cause at once. */
const expectReady = (locator: Locator, errors: string[], timeout = 60_000) =>
  expect
    .poll(async () => ((await locator.isVisible()) ? "ready" : (errors[0] ?? "pending")), {
      timeout,
    })
    .toBe("ready");

const openAdvanced = (dialog: Locator) =>
  dialog.getByRole("button", { name: "Advanced settings" }).click();

/** Exports from the start of the video to `end` seconds. */
const setRange = async (dialog: Locator, end: number) => {
  await choose(dialog, "Range", "Start to end");
  await setSlider(dialog.getByRole("slider", { name: "Start", exact: true }), 0, 0.01);
  await setSlider(dialog.getByRole("slider", { name: "End", exact: true }), end, 0.01);
};

const setFrameRate = async (dialog: Locator, fps: number) => {
  const match = dialog.getByRole("switch", { name: "Match source frame rate" });
  if (await match.isChecked()) await match.click();
  await setSlider(dialog.getByRole("slider", { name: "Frame rate" }), fps);
};

test("a PNG has the size the dialog promises", async ({ page }) => {
  await openApp(page);
  const dialog = await openExport(page, "Image");
  await dialog.getByRole("radio", { name: "2x", exact: true }).check();
  const dimensions = await dialog.getByText(/^\d+ × \d+, enlarged from \d+ × \d+$/).textContent();
  const [width, height, fromWidth, fromHeight] = dimensions!.match(/\d+/g)!.map(Number);
  expect([width, height]).toEqual([fromWidth * 2, fromHeight * 2]);

  const { name, bytes } = await save(page, dialog);
  expect(name).toMatch(/^ditherer-.*\.png$/);
  expect(bytes.subarray(0, 8).toString("hex")).toBe(PNG);
  expect([bytes.readUInt32BE(16), bytes.readUInt32BE(20)]).toEqual([width, height]);
});

test("JPEG and WebP exports honor quality and a custom size", async ({ page }) => {
  await openApp(page);
  const dialog = await openExport(page, "Image");
  await dialog.getByRole("radio", { name: "Custom", exact: true }).check();
  await dialog.getByRole("spinbutton", { name: "Custom resolution multiplier" }).fill("3");

  for (const [format, extension] of [
    ["JPEG", "jpeg"],
    ["WebP", "webp"],
  ]) {
    await dialog.getByRole("radio", { name: format, exact: true }).check();
    const quality = dialog.getByRole("slider", { name: "Quality" });
    await setSlider(quality, 0.21, 0.01);
    const low = await save(page, dialog);
    await setSlider(quality, 0.91, 0.01);
    const high = await save(page, dialog);
    expect(high.name).toMatch(new RegExp(`^ditherer-.*\\.${extension}$`));
    if (format === "JPEG") {
      expect(high.bytes.subarray(0, 2).toString("hex")).toBe("ffd8");
    } else {
      expect(high.bytes.subarray(0, 4).toString("ascii")).toBe("RIFF");
      expect(high.bytes.subarray(8, 12).toString("ascii")).toBe("WEBP");
    }
    expect(low.bytes.length).toBeGreaterThan(1_000);
    expect(high.bytes.length).toBeGreaterThan(low.bytes.length);
  }
});

test("a contact sheet renders part of a video as one PNG", async ({ page }) => {
  const errors = watchErrors(page);
  await openApp(page, "video:akiyo.mp4");
  const dialog = await openExport(page, "Video");
  await dialog.getByRole("radio", { name: "Contact sheet", exact: true }).check();
  await setSlider(dialog.getByRole("slider", { name: "Frames" }), 4);
  await setSlider(dialog.getByRole("slider", { name: "Columns" }), 2);
  await openAdvanced(dialog);
  await setRange(dialog, 0.5);
  await dialog.getByRole("button", { name: "Render", exact: true }).click();

  const preview = dialog.getByRole("img", { name: "Contact sheet export preview" });
  await expectReady(preview, errors);
  await expect
    .poll(() => preview.evaluate((image: HTMLImageElement) => image.naturalWidth))
    .toBeGreaterThan(0);
  const { name, bytes } = await save(page, dialog);
  expect(name).toMatch(/^ditherer-.*\.png$/);
  expect(bytes.subarray(0, 8).toString("hex")).toBe(PNG);
  expect(bytes.length).toBeGreaterThan(1_000);
});

test("a GIF renders part of a video", async ({ page }) => {
  const errors = watchErrors(page);
  await openApp(page, "video:akiyo.mp4");
  const dialog = await openExport(page, "Video");
  await dialog.getByRole("radio", { name: "GIF", exact: true }).check();
  await openAdvanced(dialog);
  await setFrameRate(dialog, 4);
  await setRange(dialog, 0.5);
  await dialog.getByRole("button", { name: "Render", exact: true }).click();

  await expectReady(dialog.getByRole("img", { name: "GIF export preview" }), errors);
  const { name, bytes } = await save(page, dialog);
  expect(name).toMatch(/^ditherer-.*\.gif$/);
  expect(["GIF87a", "GIF89a"]).toContain(bytes.subarray(0, 6).toString("ascii"));
  expect(bytes.length).toBeGreaterThan(1_000);
});

test("rendering and realtime recording both produce a video", async ({ page }) => {
  const errors = watchErrors(page);
  await openApp(page, "video:akiyo.mp4");
  const dialog = await openExport(page, "Video");
  const saveButton = dialog.getByRole("button", { name: "Save", exact: true });
  await openAdvanced(dialog);
  const audio = dialog.getByRole("switch", { name: "Source audio" });
  if (await audio.isChecked()) await audio.click();
  await setRange(dialog, 0.35);
  await dialog.getByRole("button", { name: "Render", exact: true }).click();
  await expectReady(saveButton, errors, 90_000);
  const rendered = await save(page, dialog);
  expect(rendered.name).toMatch(/^ditherer-.*\.webm$/);
  expect(rendered.bytes.subarray(0, 4).toString("hex")).toBe("1a45dfa3");
  expect(rendered.bytes.length).toBeGreaterThan(1_000);

  await choose(dialog, "Capture", "Realtime");
  await dialog.getByRole("button", { name: "Record", exact: true }).click();
  await expect(dialog.getByText("Recording", { exact: true })).toBeVisible();
  // An export in progress cannot be dismissed by accident.
  await page.keyboard.press("Escape");
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Close" })).toHaveCount(0);
  const live = dialog.getByLabel("Recording preview");
  await expect
    .poll(() => live.evaluate((video: HTMLVideoElement) => video.currentTime))
    .toBeGreaterThan(0.3);
  await dialog.getByRole("button", { name: "Stop", exact: true }).click();
  await expectReady(saveButton, errors, 30_000);
  const realtime = await save(page, dialog);
  expect(realtime.name).toMatch(/^ditherer-.*\.(webm|mp4)$/);
  const isWebM = realtime.bytes.subarray(0, 4).toString("hex") === "1a45dfa3";
  const isMp4 = realtime.bytes.subarray(4, 8).toString("ascii") === "ftyp";
  expect(isWebM || isMp4).toBe(true);
  expect(realtime.bytes.length).toBeGreaterThan(1_000);
  expect(errors).toEqual([]);
});

test("an image sequence can be cancelled, retried and saved as a ZIP", async ({ page }) => {
  const errors = watchErrors(page);
  await openApp(page, "video:akiyo.mp4");
  const dialog = await openExport(page, "Video");
  const render = dialog.getByRole("button", { name: "Render", exact: true });
  await dialog.getByRole("radio", { name: "Image sequence", exact: true }).check();
  await openAdvanced(dialog);
  await setFrameRate(dialog, 30);
  await render.click();
  await dialog.getByRole("button", { name: "Stop", exact: true }).click();
  await expect(render).toBeVisible();

  await setFrameRate(dialog, 4);
  await setRange(dialog, 0.5);
  await render.click();
  await expectReady(dialog.getByText(/^Image sequence ready, 2 frames\./), errors);
  const { name, bytes } = await save(page, dialog);
  expect(name).toMatch(/^ditherer-.*\.zip$/);
  expect(bytes.subarray(0, 4).toString("hex")).toBe("504b0304");
  expect(bytes.length).toBeGreaterThan(1_000);
  expect(errors).toEqual([]);
});

/** Reads the frame number that the test clip shows as 8 light or dark blocks. */
const readNumbers = (page: Page, type: string, files: Uint8Array[]) =>
  page.evaluate(
    async ({ type, files }) => {
      const context = new OffscreenCanvas(8, 1).getContext("2d", { willReadFrequently: true })!;
      const read = (source: CanvasImageSource, width: number, height: number) => {
        for (let bit = 0; bit < 8; bit += 1)
          context.drawImage(
            source,
            ((bit + 0.5) * width) / 8 - 2,
            height / 2 - 2,
            4,
            4,
            bit,
            0,
            1,
            1,
          );
        const { data } = context.getImageData(0, 0, 8, 1);
        return [...Array(8).keys()].reduce(
          (sum, bit) => sum + (data[bit * 4 + 1] > 127 ? 1 << bit : 0),
          0,
        );
      };
      const numbers: number[] = [];
      let length = 0;
      for (const file of files) {
        const bytes = Uint8Array.from(atob(file), (char) => char.charCodeAt(0));
        const decoder = new ImageDecoder({ data: bytes, type });
        await decoder.completed;
        await decoder.tracks.ready;
        const count = decoder.tracks.selectedTrack!.frameCount;
        for (let frameIndex = 0; frameIndex < count; frameIndex += 1) {
          const { image } = await decoder.decode({ frameIndex });
          numbers.push(read(image, image.displayWidth, image.displayHeight));
          length += (image.duration ?? 0) / 1000;
          image.close();
        }
      }
      return { numbers, length: Math.round(length) };
    },
    { type, files: files.map((file) => Buffer.from(file).toString("base64")) },
  );

test("every frame of a video is exported once, in order", async ({ page }) => {
  const errors = watchErrors(page);
  await openApp(page);
  // 90 frames at 29.97 a second, which no timer could hit by chance.
  await page
    .getByLabel("Image, video or project file")
    .setInputFiles("test/fixtures/numbered-frames.webm");
  await expect(playback(page)).toBeVisible();
  const dialog = await openExport(page, "Video");
  const every = Array.from({ length: 90 }, (_, index) => index);

  const render = async (format: string) => {
    await dialog.getByRole("radio", { name: format, exact: true }).check();
    await dialog.getByRole("button", { name: "Render", exact: true }).click();
    await expectReady(dialog.getByText(`${format} ready, 90 frames.`), errors);
    return (await save(page, dialog)).bytes;
  };
  const gif = await readNumbers(page, "image/gif", [await render("GIF")]);
  expect(gif.numbers).toEqual(every);
  expect(Math.abs(gif.length - 3003)).toBeLessThanOrEqual(10);

  const png = await readNumbers(page, "image/png", [await render("Animated PNG")]);
  expect(png.numbers).toEqual(every);
  expect(Math.abs(png.length - 3003)).toBeLessThanOrEqual(5);

  const files = unzipSync(await render("Image sequence"));
  const sequence = await readNumbers(
    page,
    "image/png",
    Object.keys(files)
      .sort()
      .map((name) => files[name]),
  );
  expect(sequence.numbers).toEqual(every);
  await render("Video");
  expect(errors).toEqual([]);
});

test("the export dialog opens on Image for an image and on Video for a video", async ({ page }) => {
  await openApp(page);
  await runCommand(page, "Export image or video");
  const dialog = page.getByRole("dialog", { name: "Export", exact: true });
  await expect(dialog.getByRole("tab", { name: "Image" })).toHaveAttribute("aria-selected", "true");
  await dialog.getByRole("button", { name: "Close" }).click();
  await runCommand(page, "Example video", "akiyo.mp4");
  await expect(playback(page)).toBeVisible();
  await runCommand(page, "Export image or video");
  await expect(dialog.getByRole("tab", { name: "Video" })).toHaveAttribute("aria-selected", "true");
});

test("a render can be stopped from the keyboard, and keeps what it has", async ({ page }) => {
  await openApp(page, "video:akiyo.mp4");
  const dialog = await openExport(page, "Video");
  await dialog.getByRole("radio", { name: "Animated PNG", exact: true }).check();
  await dialog.getByRole("button", { name: "Render", exact: true }).press("Enter");
  await expect(dialog.getByText(/^Frame ([2-9]|\d\d)/)).toBeVisible({ timeout: 30_000 });
  await dialog.getByRole("button", { name: "Stop", exact: true }).press("Enter");

  await expect(dialog.getByRole("status").getByText(/^Stopped after \d+ frames?\./)).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Render", exact: true })).toBeFocused();
  expect((await save(page, dialog)).bytes.subarray(0, 8).toString("hex")).toBe(PNG);
});

test("16-bit PNG profiles preserve precision and mark HDR", async ({ page }) => {
  await openApp(page);
  const dialog = await openExport(page, "Image");
  for (const [label, tag] of [
    ["16-bit sRGB", "sRGB"],
    ["16-bit HDR (PQ)", "cICP"],
  ]) {
    await dialog.getByText(label, { exact: true }).click();
    const { bytes } = await save(page, dialog);
    expect(bytes[24]).toBe(16);
    expect(bytes.subarray(37, 41).toString()).toBe(tag);
  }
});
test("PNG profiles contain ICC data and preserve visible colors", async ({ page }) => {
  await openApp(page);
  const dialog = await openExport(page, "Image");
  const original = (await save(page, dialog)).bytes.toString("base64");
  for (const profile of ["Display P3", "sRGB ICC"]) {
    await dialog.getByText(profile, { exact: true }).click();
    const { bytes } = await save(page, dialog);
    expect(bytes.subarray(37, 41).toString()).toBe("iCCP");
    // Compare the exported pixels themselves. Downscaling on a GPU can
    // interpolate before the profile conversion and change the result.
    const error = await page.evaluate(
      async (images) => {
        const [expected, actual] = await Promise.all(
          images.map(async (base64) => {
            const image = new Image();
            image.src = "data:image/png;base64," + base64;
            await image.decode();
            const canvas = document.createElement("canvas");
            canvas.width = image.naturalWidth;
            canvas.height = image.naturalHeight;
            const context = canvas.getContext("2d", { willReadFrequently: true })!;
            context.drawImage(image, 0, 0);
            return context.getImageData(0, 0, canvas.width, canvas.height);
          }),
        );
        if (actual.width !== expected.width || actual.height !== expected.height) return Infinity;
        let max = 0;
        for (let i = 0; i < expected.data.length; i++)
          max = Math.max(max, Math.abs(expected.data[i] - actual.data[i]));
        return max;
      },
      [original, bytes.toString("base64")],
    );
    expect(error, profile).toBeLessThanOrEqual(4);
  }
});

for (const invert of [false, true])
  test(
    (invert ? "Inverted" : "Unedited") + " Display P3 export keeps colors outside sRGB",
    async ({ page }) => {
      await openApp(page);
      await page.getByRole("button", { name: "Clear chain" }).click();
      const encoded = await page.evaluate(() => {
        const c = document.createElement("canvas");
        c.width = c.height = 64;
        const ctx = c.getContext("2d", { colorSpace: "display-p3" })!;
        ctx.fillStyle = "color(display-p3 1 0 0)";
        ctx.fillRect(0, 0, 64, 64);
        return c.toDataURL().split(",")[1];
      });
      await page.getByLabel("Image, video or project file").setInputFiles({
        name: "wide.png",
        mimeType: "image/png",
        buffer: Buffer.from(encoded, "base64"),
      });
      await expect(page.locator("#source")).toContainText("wide.png");
      await setScale(page, "Input scale", "1×");
      if (invert) {
        await addButton(page).click();
        await pickFilter(page, "Invert");
      }
      const dialog = await openExport(page, "Image");
      await dialog.getByText("Display P3", { exact: true }).click();
      await expect(dialog.getByText("Native Display P3 processing")).toBeVisible();
      const { bytes } = await save(page, dialog);
      const pixel = await page.evaluate(async (base64) => {
        const img = new Image();
        img.src = "data:image/png;base64," + base64;
        await img.decode();
        const ctx = document
          .createElement("canvas")
          .getContext("2d", { colorSpace: "display-p3" })!;
        ctx.drawImage(img, 0, 0);
        return [...ctx.getImageData(0, 0, 1, 1, { colorSpace: "display-p3" }).data];
      }, bytes.toString("base64"));
      if (invert) {
        expect(pixel[0]).toBeLessThan(4);
        expect(Math.min(pixel[1], pixel[2])).toBeGreaterThanOrEqual(253);
        return;
      }
      expect(pixel[0]).toBeGreaterThanOrEqual(253);
      expect(Math.max(pixel[1], pixel[2])).toBeLessThan(4);
    },
  );
