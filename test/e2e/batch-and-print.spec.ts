import { readFile } from "node:fs/promises";
import { expect, type Page } from "@playwright/test";
import { unzipSync } from "fflate";
import {
  choose,
  expectAccessible,
  expectNoSidewaysScroll,
  loadLook,
  openApp,
  PHONE,
  runCommand,
  settledPixels,
  test,
} from "./app";

test.setTimeout(60_000);

const ASSETS = "public/test-assets/image";
const unpack = async (page: Page, start: () => Promise<void>) => {
  const downloading = page.waitForEvent("download");
  await start();
  const download = await downloading;
  return {
    name: download.suggestedFilename(),
    files: unzipSync(await readFile(await download.path())),
  };
};
/** The size of a PNG, and how many colors it has. */
const readPng = (page: Page, bytes: Uint8Array) =>
  page.evaluate(
    async (data) => {
      const bitmap = await createImageBitmap(new Blob([new Uint8Array(data)]));
      const canvas = document.createElement("canvas");
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const context = canvas.getContext("2d")!;
      context.drawImage(bitmap, 0, 0);
      const pixels = new Uint32Array(
        context.getImageData(0, 0, canvas.width, canvas.height).data.buffer,
      );
      return { width: canvas.width, height: canvas.height, colors: new Set(pixels).size };
    },
    [...bytes],
  );

test("many pictures get the filters that are on, and come in one ZIP", async ({ page }) => {
  await openApp(page);
  await loadLook(page, "Gameboy Screen");
  await page.getByRole("button", { name: "Remove Scanline" }).click();
  await page.getByRole("button", { name: "Remove Vignette" }).click();
  await runCommand(page, "Export many pictures");
  const dialog = page.getByRole("dialog", { name: "Export many pictures" });
  await expect(dialog.getByRole("button", { name: "Export", exact: true })).toBeDisabled();
  await dialog.getByLabel("Pictures to export").setInputFiles([
    { name: "lenna.png", mimeType: "image/png", buffer: await readFile(`${ASSETS}/lenna.png`) },
    {
      name: "airplane.png",
      mimeType: "image/png",
      buffer: await readFile(`${ASSETS}/airplane.png`),
    },
    { name: "lenna.jpg", mimeType: "image/png", buffer: await readFile(`${ASSETS}/pepper.png`) },
    {
      name: "drawing.svg",
      mimeType: "image/svg+xml",
      buffer: Buffer.from(
        '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="30"><rect width="20" height="30"/></svg>',
      ),
    },
    { name: "broken.png", mimeType: "image/png", buffer: Buffer.from("no picture") },
    { name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("no") },
  ]);
  await expect(dialog.getByRole("status")).toHaveText(/^1 left out/);
  await expect(dialog.getByRole("listitem")).toHaveCount(5);
  await expectAccessible(page, "the export of many pictures");
  await choose(dialog, "Size", "256 px at most");

  const { files } = await unpack(page, () =>
    dialog.getByRole("button", { name: "Export", exact: true }).click(),
  );
  expect(Object.keys(files).sort()).toEqual([
    "airplane.png",
    "drawing.png",
    "lenna-2.png",
    "lenna.png",
  ]);
  const first = await readPng(page, files["lenna.png"]);
  expect(Math.max(first.width, first.height)).toBe(256);
  // The four greens of the filter, and not what is on the stage.
  expect(first.colors).toBeLessThanOrEqual(4);
  expect([...files["airplane.png"]]).not.toEqual([...files["lenna.png"]]);
  await expect(dialog.getByRole("status")).toHaveText(/^Saved 4 pictures.*1 could not/);

  await page.setViewportSize(PHONE);
  await expectNoSidewaysScroll(page, "the export of many pictures");
});

test("several pictures that are dropped together open that window", async ({ page }) => {
  await openApp(page);
  await page.evaluate(() => {
    const transfer = new DataTransfer();
    for (const name of ["one.png", "two.png"])
      transfer.items.add(new File(["x"], name, { type: "image/png" }));
    const target = document.querySelector('canvas[aria-label="Result"]')!;
    for (const type of ["dragover", "drop"])
      target.dispatchEvent(
        new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: transfer }),
      );
  });
  const dialog = page.getByRole("dialog", { name: "Export many pictures" });
  await expect(dialog.getByRole("listitem")).toHaveCount(2);
});

test("a result is split into a plate for each ink", async ({ page }) => {
  await openApp(page);
  await loadLook(page, "Gameboy Screen");
  await page.getByRole("button", { name: "Remove Scanline" }).click();
  await page.getByRole("button", { name: "Remove Vignette" }).click();
  await settledPixels(page);
  await runCommand(page, "Print separations");
  const dialog = page.getByRole("dialog", { name: "Print separations" });
  const plates = dialog.getByRole("group", { name: "Plates" }).getByRole("button");
  await expect(plates).toHaveCount(5);
  await expectAccessible(page, "the print separations");
  // Leave one out, as the paper has its color.
  await plates.nth(1).click();
  await dialog.getByRole("switch", { name: /^Print #/ }).click();
  const save = () => dialog.getByRole("button", { name: "Save plates" }).click();
  const spot = await unpack(page, save);
  expect(spot.name).toBe("pepper-plates.zip");
  const names = Object.keys(spot.files);
  expect(names).toHaveLength(3);
  expect(names[0]).toMatch(/^1-[0-9a-f]{6}\.png$/);

  await dialog.getByRole("radio", { name: "CMYK" }).click();
  await choose(dialog, "Dots", "Medium dots");
  await dialog.getByRole("switch", { name: "Registration marks" }).click();
  const process = await unpack(page, save);
  expect(Object.keys(process.files)).toEqual([
    "1-cyan.png",
    "2-magenta.png",
    "3-yellow.png",
    "4-black.png",
  ]);
  expect((await readPng(page, process.files["4-black.png"])).colors).toBe(2);

  await page.setViewportSize(PHONE);
  await expectNoSidewaysScroll(page, "the print separations");
});
