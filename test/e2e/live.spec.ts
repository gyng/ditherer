import { encodeShareState } from "../../src/utils/shareState";
import { expect, type Page } from "@playwright/test";
import {
  canvasPixels,
  choose,
  expectAccessible,
  expectDrawn,
  expectNoSidewaysScroll,
  installClock,
  isDrawn,
  loadLook,
  openApp,
  PHONE,
  result,
  setScale,
  test,
} from "./app";

const panel = (page: Page) => page.getByRole("dialog", { name: "Live" });
const button = (page: Page, name: string) => panel(page).getByRole("button", { name, exact: true });
const tab = (page: Page, name: string) =>
  panel(page).getByRole("tab", { name, exact: true }).click();
const openOutput = async (page: Page) => {
  await tab(page, "Setup");
  const opened = page.waitForEvent("popup");
  await button(page, "Open output").click();
  const audience = await opened;
  await expectDrawn(audience.locator("canvas"));
  return audience;
};

test("Live keeps the operator strip, drafts and show keys across tabs and remembers the view", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1100 });
  await openApp(page);
  await page.keyboard.press("Shift+J");
  const live = panel(page);
  const selected = (name: string) => live.getByRole("tab", { name, exact: true, selected: true });
  await expect(selected("Play")).toBeVisible();
  await button(page, "Start show").click();
  await expect(live.getByRole("slider", { name: "Crossfader" })).toBeVisible();
  const pane = live.getByRole("tabpanel");
  await expect
    .poll(() => pane.evaluate((p) => p.scrollHeight - p.clientHeight))
    .toBeLessThanOrEqual(2);
  await tab(page, "Play");
  await page.keyboard.press("ArrowRight");
  await expect(selected("Sound")).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(selected("Media")).toBeFocused();
  await choose(live, "Preset", "Amber Terminal");
  await button(page, "Assign pad").click();
  const transition = live.getByRole("button", { name: /^Transition settings/ });
  await transition.click();
  await choose(live, "Pad transition", "Custom transition");
  const draft = live.getByRole("textbox", { name: "Transition code" });
  await draft.fill("// work in progress");
  await transition.click();
  await expect(transition).toContainText("Custom transition");
  await choose(live, "Content", "Media");
  const url = live.getByRole("textbox", { name: "Media URL" });
  await url.fill("https://example.org/still.png");
  await tab(page, "Setup");
  await page.keyboard.press("Alt+1");
  await expect(selected("Play")).toBeFocused();
  await expect(
    live.locator('[aria-live="polite"]').filter({ hasText: "Amber Terminal · editor" }),
  ).toBeVisible();
  await tab(page, "Media");
  await expect(url).toHaveValue("https://example.org/still.png");
  await transition.click();
  await expect(draft).toHaveValue("// work in progress");
  await button(page, "End show").click();
  await button(page, "Start show").click();
  await choose(live, "Content", "Media");
  await expect(url).toHaveValue("");
  await button(page, "End show").click();
  await openApp(page);
  await page.keyboard.press("Shift+J");
  await expect(selected("Media")).toBeVisible();
  await button(page, "Start show").click();
  await page.setViewportSize(PHONE);
  await expect(live).toHaveAttribute("aria-modal", "true");
  for (const name of ["Play", "Sound", "Setup", "Media"]) {
    await tab(page, name);
    await pane.evaluate((p) => (p.scrollTop = p.scrollHeight));
    for (const control of [
      selected(name),
      live.getByRole("img", { name: "Audience preview" }),
      ...["Take over", "Blackout", "Freeze", "Safe look", "End show"].map((label) =>
        button(page, label),
      ),
    ]) {
      await expect(control).toBeInViewport({ ratio: 0.99 });
      expect((await control.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    }
    expect(await pane.evaluate((p) => p.scrollWidth - p.clientWidth)).toBeLessThanOrEqual(1);
  }
  await button(page, "End show").click();
});

test("a sparse Live set can be assigned and cued privately on a narrow phone", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await openApp(page);
  await page.keyboard.press("Shift+J");
  await button(page, "Start show").click();
  const live = panel(page);
  const padHeight = () =>
    live.getByRole("group", { name: "Pads", exact: true }).evaluate((el) => el.clientHeight);
  const emptyHeight = await padHeight();
  await button(page, "Assign pads").press("Enter");
  await expect(live.getByRole("tab", { name: "Media" })).toBeFocused();
  await choose(live, "Assign to", "Pad 6");
  await choose(live, "Preset", "Amber Terminal");
  await button(page, "Assign pad").click();
  await expect(live.getByRole("status").filter({ hasText: "Pad 6" })).toContainText(
    "Amber Terminal",
  );
  await tab(page, "Play");
  const cue = live.getByRole("combobox", { name: "Cue pad" });
  await expect(cue).toContainText("6 · Amber Terminal");
  expect(await padHeight()).toBe(emptyHeight);
  await button(page, "Cue to B").click();
  await expectDrawn(live.getByRole("img", { name: "Deck B preview" }));
  await expect(live).toContainText("Preview · A · Editor picture");
  await tab(page, "Media");
  await choose(live, "Assign to", "Pad 2");
  await button(page, "Assign pad").click();
  await tab(page, "Play");
  await expect(cue).toContainText("6 · Amber Terminal");
  await tab(page, "Media");
  await choose(live, "Assign to", "Pad 6");
  await button(page, "Clear pad").click();
  await tab(page, "Play");
  await expect(cue).toContainText("6 · Empty");
  await expect(button(page, "Cue to B")).toBeDisabled();
  await choose(live, "Cue pad", "2 · Amber Terminal");
  const fader = live.getByRole("slider", { name: "Crossfader" });
  await fader.press("PageUp");
  await expect(live).toContainText("Finish mix");
  expect(
    await live.getByRole("tabpanel").evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThanOrEqual(1);
  await expectNoSidewaysScroll(page, "Live");
  await button(page, "End show").click();
});

test("a large dithered editor picture goes to the output pixel for pixel", async ({ page }) => {
  await openApp(page, "image:fruits.png");
  await setScale(page, "Input scale", "1×");
  await setScale(page, "Output scale", "4×");
  await expect.poll(() => result(page).evaluate((c: HTMLCanvasElement) => c.width)).toBe(2048);
  const expected = await canvasPixels(result(page));
  await page.keyboard.press("Shift+J");
  const audience = await openOutput(page);
  const surface = audience.locator("canvas");
  await expect(surface).toHaveJSProperty("width", 2048);
  expect((await canvasPixels(surface)) === expected).toBe(true);
  await audience.close();
});

test("a clean second window follows the result, freezes and recalls a safe still", async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(screen, "isExtended", { value: true, configurable: true });
    Object.assign(window, {
      getScreenDetails: async () => {
        throw new DOMException("No screens", "NotAllowedError");
      },
    });
  });
  await openApp(page);
  await page.keyboard.press("Shift+J");
  const audience = await openOutput(page);
  const picture = audience.locator("canvas");
  const status = panel(page)
    .locator('[aria-live="polite"]')
    .filter({ hasText: /^(On air|Preview) ·/ });
  await expect(status).toContainText("On air ·");
  await expect(panel(page).getByRole("tabpanel")).toContainText("by hand");
  await tab(page, "Play");
  await expect(page.getByText("Move the window to the projector by hand.")).not.toBeVisible();
  await tab(page, "Setup");
  await expect(audience.locator("body > *")).toHaveCount(1);
  await expect(picture).toHaveCSS("cursor", "none");
  const first = await canvasPixels(picture);
  await audience.keyboard.press("3");
  await expect(button(page, "Freeze")).toHaveAttribute("aria-pressed", "true");
  await expect(status).toHaveText("On air · Frozen");
  await loadLook(page, "Amber Terminal");
  await expect.poll(() => canvasPixels(result(page))).not.toBe(first);
  expect(await canvasPixels(picture)).toBe(first);
  await page.keyboard.press("3");
  await expect(status).toContainText("On air · A");
  await expect.poll(() => canvasPixels(picture)).not.toBe(first);
  await audience.keyboard.press("2");
  await expect(status).toHaveText("On air · Blackout");
  await expect.poll(() => isDrawn(picture)).toBe(false);
  await expectDrawn(result(page));
  await audience.keyboard.press("4");
  await expect(status).toHaveText("On air · Safe look");
  await expect.poll(() => canvasPixels(picture)).toBe(first);
  await picture.click();
  await expect
    .poll(() => audience.evaluate(() => document.fullscreenElement?.tagName))
    .toBe("CANVAS");
  await audience.close();
  await expect(button(page, "Open output")).toBeVisible();
  await expect(status).toContainText("Preview ·");
  const again = await openOutput(page);
  await expect(status).toContainText("On air ·");
  await button(page, "End show").click();
  await expect.poll(() => again.isClosed()).toBe(true);
});

test("a blocked popup leaves a clean single-screen option and a working silent clock on a phone", async ({
  page,
}) => {
  await page.setViewportSize(PHONE);
  await page.addInitScript(() => {
    window.open = () => null;
  });
  await openApp(page);
  await page.getByRole("button", { name: "Live", exact: true }).click();
  await tab(page, "Setup");
  await button(page, "Open output").click();
  await expect(panel(page)).toContainText("Pop-ups are blocked");
  await expect(panel(page)).toContainText("Preview · A");
  await expect(panel(page)).not.toContainText("On air");
  await tab(page, "Sound");
  await panel(page)
    .getByRole("button", { name: /^Clock/ })
    .click();
  await button(page, "Stop clock").click();
  await panel(page).getByRole("spinbutton", { name: /BPM/ }).fill("90");
  await button(page, "Start clock").click();
  await panel(page)
    .getByRole("button", { name: /^Control signals/ })
    .click();
  await choose(panel(page), "Signal", "Bass");
  await button(page, "Hold signal").click();
  await expect(panel(page)).toContainText("1.00 · person");
  await button(page, "Release now").click();
  await expect(panel(page)).toContainText("0.00 · none");
  await expectNoSidewaysScroll(page, "Live");
  await expectAccessible(page, "Live on a phone");
  await tab(page, "Setup");
  await button(page, "Use this screen").click();
  const clean = page.locator("body > canvas");
  await expectDrawn(clean);
  await clean.click();
  await expect(clean).toHaveCount(0);
  await button(page, "End show").click();
});

test("MIDI pads use note on, learn a signal and detach when the show ends", async ({ page }) => {
  await page.addInitScript(() => {
    const input = { state: "connected", onmidimessage: null as null | ((e: unknown) => void) };
    Object.assign(navigator, {
      requestMIDIAccess: async () => ({ inputs: new Map([["pads", input]]) }),
    });
    Object.assign(window, {
      sendPad: (data: number[]) => {
        input.onmidimessage?.({ data: new Uint8Array(data) });
        return Boolean(input.onmidimessage);
      },
    });
  });
  const send = (...data: number[]) =>
    page.evaluate(
      (bytes) => (window as unknown as { sendPad: (bytes: number[]) => boolean }).sendPad(bytes),
      data,
    );
  await openApp(page);
  await page.keyboard.press("Shift+J");
  await button(page, "Start show").click();
  await tab(page, "Setup");
  await button(page, "Connect MIDI").click();
  await button(page, "MIDI notes").click();
  await expect(panel(page)).toContainText("Note 36");
  await button(page, "Learn tempo on MIDI").click();
  await tab(page, "Play");
  await send(0xb0, 16, 127);
  await tab(page, "Setup");
  await expect(panel(page)).toContainText("240 BPM · midi");
  await send(0x99, 37, 100);
  await send(0x99, 37, 0);
  await expect(button(page, "Freeze")).toHaveAttribute("aria-pressed", "true");
  await tab(page, "Sound");
  await panel(page)
    .getByRole("button", { name: /^Control signals/ })
    .click();
  await button(page, "Learn on MIDI").click();
  await send(0xb0, 17, 127);
  await expect(panel(page)).toContainText("1.00 · midi");
  await tab(page, "Media");
  await choose(panel(page), "Preset", "Amber Terminal");
  await button(page, "Assign pad").click();
  await tab(page, "Setup");
  await button(page, "Learn pad 1").click();
  await send(0x90, 37, 100);
  await expect(panel(page)).toContainText("Freeze · Unassigned");
  await send(0x91, 37, 100);
  await expect(panel(page)).toContainText("Amber Terminal · editor");
  await button(page, "Learn takeover").click();
  await send(0x90, 36, 127);
  await expect(panel(page)).toContainText("Blackout · Unassigned");
  await send(0x90, 36, 127);
  await expect(button(page, "Allow agents")).toBeVisible();
  await button(page, "End show").click();
  expect(await send(0x90, 36, 127)).toBe(false);
});

test("the projector drives video and cues while the editor receives no frames", async ({
  page,
}) => {
  await openApp(page, "video:akiyo.mp4");
  await page.keyboard.press("Shift+J");
  await button(page, "Start show").click();
  await tab(page, "Sound");
  await panel(page)
    .getByRole("button", { name: /^Control signals/ })
    .click();
  await choose(panel(page), "Signal", "Bass");
  await choose(panel(page), "When", "Next bar");
  await page.evaluate(() => {
    const original = window.requestAnimationFrame;
    Object.assign(window, {
      resumeEditor: () => {
        window.requestAnimationFrame = original;
      },
    });
    window.requestAnimationFrame = () => 0;
  });
  const audience = await openOutput(page);
  await tab(page, "Sound");
  await button(page, "Hold signal").click();
  await expect(panel(page)).toContainText("1.00 · person");
  const picture = audience.locator("canvas");
  const first = await canvasPixels(picture);
  await expect.poll(() => canvasPixels(picture)).not.toBe(first);
  await audience.keyboard.press("2");
  await expect.poll(() => isDrawn(picture)).toBe(false);
  await audience.keyboard.press("2");
  await expectDrawn(picture);
  await page.evaluate(() => (window as unknown as { resumeEditor: () => void }).resumeEditor());
  await audience.close();
  const back = await canvasPixels(result(page));
  await expect.poll(() => canvasPixels(result(page))).not.toBe(back);
});

test("the first pad waits for a slow worker script without losing the picture or restarting", async ({
  page,
}, info) => {
  test.slow();
  await installClock(page);
  await openApp(page);
  await page.keyboard.press("Shift+J");
  // Worker stepTimes exclude input setup. Capture the gaps between
  // progress messages too, using event timestamps outside the installed clock.
  await page.evaluate(() => {
    const trace: { phase: string; at: number }[] = [];
    Object.assign(window, { firstDraw: trace });
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (message, transfer) {
      if (message.warm) {
        Worker.prototype.postMessage = post;
        const record = (event: MessageEvent) => {
          const { ready, step, result, error } = event.data;
          trace.push({
            phase: ready ? "ready" : result ? "done" : (error ?? "step " + step),
            at: event.timeStamp,
          });
          if (result || error) {
            this.removeEventListener("message", record);
            Object.assign(window, { firstSteps: result?.stepTimes });
          }
        };
        this.addEventListener("message", record);
      }
      return Reflect.apply(post, this, [message, transfer]);
    };
  });
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let loads = 0;
  await page.context().route(/filterWorker/, async (route) => {
    loads++;
    await gate;
    await route.continue();
  });
  const picture = panel(page).getByRole("img", { name: "Audience preview" });
  let before: string;
  try {
    await button(page, "Start show").click();
    await expect.poll(() => loads).toBe(1);
    await expectDrawn(picture);
    before = await canvasPixels(picture);
    await tab(page, "Media");
    await choose(panel(page), "Preset", "Amber Terminal");
    await button(page, "Assign pad").click();
    await tab(page, "Play");
    await button(page, "Pad 1 · Amber Terminal").click();
    await expect(panel(page)).toContainText("Getting ready");
    await page.clock.fastForward(6000);
    await expect(panel(page)).toContainText("Getting ready");
    await expect(panel(page)).not.toContainText("Recovering");
    expect(await canvasPixels(picture)).toBe(before);
  } finally {
    release();
  }
  try {
    await expect(panel(page)).toContainText("Amber Terminal · editor", { timeout: 30000 });
  } finally {
    const timing = await page.evaluate(() => ({
      events: Reflect.get(window, "firstDraw"),
      steps: Reflect.get(window, "firstSteps"),
    }));
    await info.attach("Amber Terminal first frame", {
      body: JSON.stringify(timing),
      contentType: "application/json",
    });
  }
  expect(
    await page.evaluate(() =>
      Reflect.get(window, "firstSteps")?.map((s: { name: string }) => s.name),
    ),
  ).toEqual(["Ordered", "Scanline", "Bloom"]);
  await expect(panel(page)).not.toContainText("Getting ready");
  await expect.poll(() => canvasPixels(picture)).not.toBe(before);
  expect(loads).toBe(1);
  await button(page, "End show").click();
});

test("pads play live, keep the editor intact and round trip through a set and device storage", async ({
  page,
}) => {
  await openApp(page);
  const original = await canvasPixels(result(page));
  await page.keyboard.press("Shift+J");
  const audience = await openOutput(page);
  const picture = audience.locator("canvas");
  const first = await canvasPixels(picture);
  await tab(page, "Media");
  await choose(panel(page), "Preset", "Amber Terminal");
  await button(page, "Assign pad").click();
  await tab(page, "Play");
  const pad = button(page, "Pad 1 · Amber Terminal");
  await expect(pad).toBeEnabled();
  await audience.keyboard.press("Alt+1");
  await expect.poll(() => canvasPixels(picture)).not.toBe(first);
  expect(await canvasPixels(result(page))).toBe(original);
  await button(page, "Return to editor").click();
  await expect.poll(() => canvasPixels(picture)).toBe(first);
  await tab(page, "Media");
  const download = page.waitForEvent("download");
  await button(page, "Save set").click();
  const file = await (await download).path();
  await button(page, "Clear pad").click();
  await tab(page, "Play");
  await expect(button(page, "Pad 1 · Empty")).toBeDisabled();
  await tab(page, "Media");
  const picker = page.waitForEvent("filechooser");
  await button(page, "Load set").click();
  await (await picker).setFiles(file);
  await tab(page, "Play");
  await expect(pad).toBeEnabled();
  await button(page, "End show").click();
  await openApp(page);
  await page.keyboard.press("Shift+J");
  await button(page, "Start show").click();
  await expect(pad).toBeEnabled();
  await choose(panel(page), "Launch", "Next beat");
  await pad.click();
  await expect(panel(page)).toContainText("Amber Terminal · editor");
  await button(page, "End show").click();
});

test("the phone can preload and play a media pad without replacing the picture", async ({
  page,
}) => {
  await page.setViewportSize(PHONE);
  await openApp(page);
  const original = await canvasPixels(result(page));
  await page.getByRole("button", { name: "Live", exact: true }).click();
  await button(page, "Start show").click();
  await tab(page, "Media");
  await choose(panel(page), "Content", "Media");
  await choose(panel(page), "Media bin", "akiyo.mp4");
  const storageHelp = page.getByText(/Files use storage on this device/);
  await expect(storageHelp).not.toBeVisible();
  const about = button(page, "About Add media");
  await about.click();
  await expect(storageHelp).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(storageHelp).not.toBeVisible();
  await expect(about).toBeFocused();
  await panel(page)
    .getByRole("tabpanel")
    .evaluate((el) => (el.scrollTop = 0));
  const preload = button(page, "Preload");
  await expect(preload).toContainText("0/3");
  await preload.click();
  await expect(preload).toContainText("1/3");
  const timing = panel(page).getByRole("button", { name: /^Clip timing/ });
  await expect(timing).toBeVisible();
  await expect(button(page, "Assign pad")).toBeInViewport({ ratio: 1 });
  await timing.click();
  await panel(page).getByRole("spinbutton", { name: "Out (seconds)" }).fill("1");
  await timing.click();
  await expect(timing).toContainText("1 s");
  await button(page, "Assign pad").click();
  await tab(page, "Play");
  await button(page, "Pad 1 · akiyo.mp4").click();
  await expect(
    panel(page).locator('[aria-live="polite"]').filter({ hasText: "Editor chain · akiyo.mp4" }),
  ).toBeVisible();
  await expect(button(page, "Pad 1 · akiyo.mp4")).toHaveAccessibleDescription("Loaded on deck A");
  await expect(button(page, "Pad 1 · akiyo.mp4")).not.toContainText("loading");
  const monitor = panel(page).getByRole("img", { name: "Audience preview" });
  const first = await canvasPixels(monitor);
  await expect.poll(() => canvasPixels(monitor)).not.toBe(first);
  await expectNoSidewaysScroll(page, "Live pads");
  // The editor is inert behind the phone sheet. Check the accessible preview above
  // and inspect the editor canvas directly for unintended writes.
  expect(await canvasPixels(page.locator('canvas[aria-label="Result"]'))).toBe(original);
  await button(page, "End show").click();
});

test("replacing unread pads is explicit and enables personal saves again", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("ditherer.live.pads", "{"));
  await openApp(page);
  await page.keyboard.press("Shift+J");
  await button(page, "Start show").click();
  await tab(page, "Media");
  await expect(panel(page)).toContainText("replaces the stored pads");
  await choose(panel(page), "Preset", "Amber Terminal");
  await button(page, "Assign pad").click();
  await tab(page, "Play");
  await expect(button(page, "Pad 1 · Amber Terminal")).toBeEnabled();
  const stored = () => page.evaluate(() => localStorage.getItem("ditherer.live.pads"));
  expect(await stored()).toBe("{");
  await tab(page, "Media");
  await button(page, "Replace stored pads").click();
  await expect.poll(stored).toContain("Amber Terminal");
  await button(page, "Clear pad").click();
  await expect.poll(stored).not.toContain("Amber Terminal");
});

test("a person can cycle a signal and keep automatic pads playing through takeover on a phone", async ({
  page,
}) => {
  await page.setViewportSize(PHONE);
  await openApp(page);
  await page.keyboard.press("Shift+J");
  await tab(page, "Sound");
  const live = panel(page);
  await expect(button(page, "Set LFO")).toHaveCount(0);
  await live.getByRole("button", { name: /^Control signals/ }).click();
  await choose(live, "Signal control", "LFO");
  await choose(live, "LFO shape", "Triangle");
  await button(page, "Set LFO").click();
  await expect(live).toContainText("person LFO · triangle · 4 beats");
  await choose(live, "Signal control", "Remove LFO");
  await button(page, "Remove LFO").click();
  await expect(live.getByText("Held", { exact: true })).toBeVisible();
  await button(page, "Release now").click();
  await expect(live.getByText("Held", { exact: true })).toHaveCount(0);
  await button(page, "Start show").click();
  await expect(button(page, "Play in order")).toHaveCount(0);
  await tab(page, "Media");
  await choose(live, "Preset", "Amber Terminal");
  await button(page, "Assign pad").click();
  await tab(page, "Play");
  await button(page, "Automatic play").click();
  await button(page, "Add pad 1").click();
  await live.getByRole("spinbutton", { name: "Every (bars)" }).fill("1");
  await button(page, "Play in order").click();
  await button(page, "Take over").click();
  await expect(live).toContainText("Automatic · person");
  await expect(live).toContainText(/every 1 bar\b/);
  await expectNoSidewaysScroll(page, "Live automatic play");
  await button(page, "Hold picture").click();
  await expect(button(page, "Hold picture")).toHaveCount(0);
  await button(page, "End show").click();
});

test("a shared custom shader renders in a fresh tab without approval", async ({ page }) => {
  const shader = "vec3 shade(vec2 p){return vec3(0.,1.,0.);}";
  const hash = encodeShareState(
    JSON.stringify({ v: 2, chain: [{ n: "Custom shader", o: { shader } }] }),
  );
  await page.goto("/?testMedia=image:pepper.png#!" + hash);
  await expectDrawn(result(page));
  await expect
    .poll(() =>
      result(page).evaluate((canvas: HTMLCanvasElement) => {
        const { data } = canvas.getContext("2d")!.getImageData(0, 0, 8, 8);
        return data.every((v, i) => v === (i % 2 ? 255 : 0));
      }),
    )
    .toBe(true);
});
test("a shared Program stays readable and off until a person allows its exact text", async ({
  page,
}) => {
  const program = "r = 255; g = b = 0; a = 255;";
  const hash = encodeShareState(
    JSON.stringify({
      v: 2,
      chain: [{ n: "Program", o: { program, approved: true } }],
    }),
  );
  await page.goto("/?testMedia=image:pepper.png#!" + hash);
  const step = page.getByRole("button", { name: /^Program · Review code.*off$/ });
  await expect(step).toBeVisible();
  await expectDrawn(result(page));
  const isRed = () =>
    result(page).evaluate((canvas: HTMLCanvasElement) => {
      const { data } = canvas.getContext("2d")!.getImageData(0, 0, 8, 8);
      return data.every((v, i) => v === (i % 4 === 0 || i % 4 === 3 ? 255 : 0));
    });
  expect(await isRed()).toBe(false);
  const editor = page.getByRole("textbox", { name: "Program code" });
  if (!(await editor.isVisible())) await step.click();
  await expect(editor).toHaveValue(program);
  await expect(page.getByText("Off · shared link")).toBeVisible();
  await page.getByRole("button", { name: "Allow and run" }).click();
  await expect.poll(isRed).toBe(true);
  await page.reload();
  await expect(step).toBeVisible();
  await expectDrawn(result(page));
  expect(await isRed()).toBe(false);
});

test("the shader editor checks drafts privately and keeps the last good picture on a bad line", async ({
  page,
}) => {
  await openApp(page);
  await page.keyboard.press("Shift+J");
  const audience = await openOutput(page);
  const picture = audience.locator("canvas");
  const before = await canvasPixels(picture);
  await tab(page, "Media");
  await choose(panel(page), "Content", "Custom shader");
  const editor = panel(page).getByRole("textbox", { name: "Custom shader code" });
  await editor.fill("// knob1: Glow\nvec3 shade(vec2 p) { return vec3(u_knob1,0.3,0.6); }");
  expect(await canvasPixels(picture)).toBe(before);
  await button(page, "Run code").click();
  await expect(panel(page).getByText("Glow", { exact: true })).toBeVisible();
  await expect.poll(() => canvasPixels(picture)).not.toBe(before);
  await expect(panel(page)).toContainText("Custom · editor");
  await editor.fill("vec3 shade(vec2 p) {\n return badVariable;\n}");
  await button(page, "Run code").click();
  await expect(panel(page).getByRole("alert")).toContainText("Line 2");
  await tab(page, "Play");
  await expect(panel(page).getByRole("tab", { name: "Media", exact: true })).toContainText("!");
  await expect(panel(page).getByRole("status")).toContainText("Line 2");
  await expect
    .poll(() =>
      picture.evaluate((node: HTMLCanvasElement) => {
        const [r, g, b] = node.getContext("2d")!.getImageData(0, 0, 1, 1).data;
        return Math.abs(r - 128) + Math.abs(g - 77) + Math.abs(b - 153);
      }),
    )
    .toBeLessThan(5);
});

test("rehearse a private cue, cancel Auto and take the next beat to the audience", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 960 });
  await openApp(page);
  await page.keyboard.press("Shift+J");
  const audience = await openOutput(page);
  const picture = audience.locator("canvas");
  const original = await canvasPixels(picture);
  const live = panel(page);
  await tab(page, "Sound");
  await live.getByRole("button", { name: /^Clock/ }).click();
  await button(page, "Stop clock").click();
  await tab(page, "Media");
  await choose(live, "Preset", "Amber Terminal");
  await button(page, "Assign pad").click();
  await tab(page, "Play");
  await choose(live, "Launch", "Next bar");
  const pad = button(page, "Pad 1 · Amber Terminal");
  await pad.click();
  await expect(pad).toHaveAccessibleDescription("Queued");
  await live.getByRole("button", { name: /^Cancel cue / }).click();
  await expect(pad).not.toHaveAccessibleDescription("Queued");
  await button(page, "Cue to B").click();
  await expect(pad).toHaveAccessibleDescription("Loaded on deck B");
  await expectDrawn(live.getByRole("img", { name: "Deck B preview" }));
  await button(page, "Auto to B").click();
  await expect(button(page, "Mix queued")).toBeDisabled();
  await expect(live).toContainText("Clock stopped");
  await button(page, "Cancel auto").click();
  await expect(button(page, "Cue to B")).toBeEnabled();
  expect(await canvasPixels(picture)).toBe(original);
  await button(page, "Auto to B").click();
  await tab(page, "Sound");
  await button(page, "Start clock").click();
  await tab(page, "Play");
  await expect(live).toContainText("On air · B · Amber Terminal");
  await expect.poll(() => canvasPixels(picture)).not.toBe(original);
  await button(page, "Cut to A").click();
  await expect.poll(() => canvasPixels(picture)).toBe(original);
  await button(page, "End show").click();
  await expect.poll(() => audience.isClosed()).toBe(true);
});

test("cue privately, scrub both ways and cut back if a mixed deck fails", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("ditherer-shortcuts", JSON.stringify({ "live-cut-A": ["Shift+Q"] }));
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (message, transfer) {
      if (
        Reflect.get(window, "failDeck") &&
        message.monitor &&
        message.chain[0]?.displayName === "Ordered"
      ) {
        const id = message.id;
        queueMicrotask(() =>
          this.dispatchEvent(
            new MessageEvent("message", { data: { id, error: "Deck source stopped" } }),
          ),
        );
        return;
      }
      return Reflect.apply(post, this, [message, transfer]);
    };
  });
  await openApp(page);
  await page.keyboard.press("Shift+J");
  const audience = await openOutput(page);
  const picture = audience.locator("canvas");
  const original = await canvasPixels(picture);
  await tab(page, "Media");
  await choose(panel(page), "Preset", "Amber Terminal");
  await button(page, "Assign pad").click();
  await tab(page, "Play");
  await button(page, "Cue to B").click();
  await expectDrawn(panel(page).getByRole("img", { name: "Deck B preview" }));
  expect(await canvasPixels(picture)).toBe(original);
  const fader = panel(page).getByRole("slider", { name: "Crossfader" });
  const bounds = await fader.evaluate((el) =>
    el.closest("[data-part=slider]")!.getBoundingClientRect().toJSON(),
  );
  expect(bounds.height).toBeGreaterThanOrEqual(44);
  expect(bounds.width).toBeGreaterThan(200);
  await fader.press("End");
  await expect(panel(page)).toContainText("On air · B");
  await expect.poll(() => canvasPixels(picture)).not.toBe(original);
  const b = await canvasPixels(picture);
  await tab(page, "Media");
  await page.keyboard.press("Shift+Q");
  await expect(fader).toHaveAttribute("aria-valuenow", "0");
  await expect.poll(() => canvasPixels(picture)).toBe(original);
  await fader.press("End");
  await expect.poll(() => canvasPixels(picture)).not.toBe(original);
  await fader.press("PageDown");
  await expect(panel(page)).toContainText("On air · A + B");
  await expect(panel(page).getByText("On air", { exact: true })).toHaveCount(2);
  await expect.poll(async () => [original, b].includes(await canvasPixels(picture))).toBe(false);
  await fader.press("Home");
  await expect.poll(() => canvasPixels(picture)).toBe(original);
  await fader.press("PageUp");
  await expect.poll(() => canvasPixels(picture)).not.toBe(original);
  await page.evaluate(() => Reflect.set(window, "failDeck", true));
  await expect(panel(page)).toContainText("Deck source stopped");
  await expect.poll(() => canvasPixels(picture)).toBe(original);
  await expect(fader).toHaveAttribute("aria-valuenow", "0");
  await button(page, "End show").click();
});

test("controller feedback, MIDI clock and a setlist navigated by key, pad and note", async ({
  page,
}) => {
  await page.addInitScript(() => {
    const input = {
      name: "Studio",
      state: "connected",
      onmidimessage: null as null | ((e: unknown) => void),
    };
    const send = (bytes: number[], timeStamp = performance.now()) =>
      input.onmidimessage?.({ data: new Uint8Array(bytes), timeStamp });
    const sent: number[][] = [];
    const output = {
      name: "Panel",
      state: "connected",
      send: (bytes: number[]) => {
        sent.push(bytes);
        send(bytes);
      },
    };
    const access = { inputs: new Map([["clock", input]]), outputs: new Map([["led", output]]) };
    Object.assign(navigator, { requestMIDIAccess: async () => access });
    Object.assign(window, { rig: { send, sent } });
  });
  const midi = (...bytes: number[]) =>
    page.evaluate(
      (bytes) =>
        (
          window as unknown as {
            rig: { send: (bytes: number[], stamp?: number) => void; sent: number[][] };
          }
        ).rig.send(bytes),
      bytes,
    );
  await openApp(page);
  await page.keyboard.press("Shift+J");
  await button(page, "Start show").click();
  await tab(page, "Setup");
  await button(page, "Connect MIDI").click();
  await tab(page, "Sound");
  await panel(page)
    .getByRole("button", { name: /^Clock/ })
    .click();
  await choose(panel(page), "MIDI clock input", "Studio");
  await page.evaluate(() => {
    const { send } = (
      window as unknown as {
        rig: { send: (bytes: number[], stamp?: number) => void; sent: number[][] };
      }
    ).rig;
    const now = performance.now();
    for (let i = 0; i <= 48; i++) send([248], now - (48 - i) * 25);
  });
  await expect(panel(page).getByRole("spinbutton", { name: "BPM · MIDI clock" })).toHaveValue(
    "100",
  );
  await midi(252);
  await expect(panel(page)).toContainText("MIDI clock stopped");
  await tab(page, "Media");
  const load = page.waitForEvent("filechooser");
  await button(page, "Load set").click();
  await (
    await load
  ).setFiles({
    name: "meter.ditherer-live",
    mimeType: "application/json",
    buffer: Buffer.from(
      JSON.stringify({
        version: 5,
        pads: Array(8).fill(null),
        media: [],
        sections: [],
        setup: { bpm: 139, beatsPerBar: 3, transition: 1, effect: { type: "fade" } },
      }),
    ),
  });
  await tab(page, "Sound");
  const meter = panel(page).getByRole("spinbutton", { name: "Beats per bar" });
  if (!(await meter.isVisible()))
    await panel(page)
      .getByRole("button", { name: /^Clock/ })
      .click();
  await expect(meter).toHaveValue("3");
  await expect(panel(page).getByRole("spinbutton", { name: "BPM · MIDI clock" })).toHaveValue(
    "100",
  );
  await meter.fill("4");
  await button(page, "Tap tempo").click();
  await tab(page, "Setup");
  await panel(page)
    .getByRole("button", { name: /^Controller lights/ })
    .click();
  await choose(panel(page), "Light output", "Panel");
  await tab(page, "Media");
  await choose(panel(page), "Preset", "Amber Terminal");
  await button(page, "Assign pad").click();
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (
            window as unknown as {
              rig: { send: (bytes: number[], stamp?: number) => void; sent: number[][] };
            }
          ).rig.sent,
      ),
    )
    .toContainEqual([144, 40, 15]);
  await tab(page, "Play");
  await button(page, "Setlist").click();
  await expect(panel(page).getByLabel("Section name", { exact: true })).toHaveCount(0);
  await button(page, "Add section").click();
  await panel(page).getByLabel("Section name", { exact: true }).fill("Dawn");
  await button(page, "Append pad").click();
  await button(page, "Add section").click();
  await button(page, "Duplicate section 1").click();
  await button(page, "Edit section 2").click();
  await panel(page).getByLabel("Section name", { exact: true }).fill("Dusk");
  await button(page, "Save section").click();
  await button(page, "Check setlist").click();
  await expect(panel(page)).toContainText("All section references are available");
  await tab(page, "Sound");
  await page.keyboard.press("Shift+PageDown");
  await expect(panel(page).getByRole("tab", { name: "Play", selected: true })).toBeFocused();
  await expect(panel(page)).toContainText("Next · Dusk");
  await button(page, "Play section 2 Dusk").click();
  await expect(panel(page)).toContainText("Next · End");
  await tab(page, "Setup");
  await button(page, "MIDI notes").click();
  await button(page, "Learn previous section").click();
  await midi(144, 58, 127);
  await midi(144, 58, 127);
  await tab(page, "Play");
  await expect(panel(page)).toContainText("Next · Dusk");
  await button(page, "End show").click();
  await expect
    .poll(() =>
      page.evaluate(() =>
        (
          window as unknown as {
            rig: { send: (bytes: number[], stamp?: number) => void; sent: number[][] };
          }
        ).rig.sent.at(-1),
      ),
    )
    .toEqual([144, 40, 0]);
  await tab(page, "Play");
  await button(page, "Start show").click();
  await expect(panel(page)).toContainText("Next · Dawn");
});

test("MIDI permission denial leaves manual sections and tempo usable", async ({ page }) => {
  await page.addInitScript(() =>
    Object.assign(navigator, {
      requestMIDIAccess: async () => {
        throw new DOMException("Denied", "NotAllowedError");
      },
    }),
  );
  await openApp(page);
  await page.keyboard.press("Shift+J");
  await button(page, "Start show").click();
  await tab(page, "Setup");
  await button(page, "Connect MIDI").click();
  await expect(panel(page).getByRole("tab", { name: "Setup", exact: true })).toContainText("!");
  await expect(panel(page)).toContainText("MIDI blocked");
  await tab(page, "Play");
  await button(page, "Setlist").click();
  await expect(panel(page).getByRole("status")).toContainText("MIDI blocked");
  await expect(panel(page).getByLabel("Section name", { exact: true })).toHaveCount(0);
  await button(page, "Add section").click();
  await expect(button(page, "Append pad")).toBeEnabled();
  await tab(page, "Sound");
  await panel(page)
    .getByRole("button", { name: /^Clock/ })
    .click();
  await button(page, "Tap tempo").click();
  await expect(button(page, "Start clock").or(button(page, "Stop clock"))).toBeEnabled();
});

test("projector corners, safety and local calibration from the actual output", async ({ page }) => {
  await page.addInitScript(() => {
    const open = window.open.bind(window);
    let projector: Window | null = null;
    window.open = (...args) => {
      projector = open(...args);
      return projector;
    };
    const rig = { calls: 0, ended: 0 };
    Object.assign(window, { rig });
    Object.defineProperty(navigator.mediaDevices, "getUserMedia", {
      value: async () => {
        const source = projector!.document.querySelector("canvas")!;
        const camera = document.createElement("canvas");
        camera.width = 640;
        camera.height = 480;
        const ctx = camera.getContext("2d")!;
        const draw = () => {
          ctx.fillStyle = "#111";
          ctx.fillRect(0, 0, 640, 480);
          ctx.drawImage(source, 20, 20, 600, 440);
        };
        draw();
        const timer = setInterval(draw, 40);
        const stream = camera.captureStream(24);
        const track = stream.getVideoTracks()[0],
          stop = track.stop.bind(track);
        rig.calls++;
        track.stop = () => {
          clearInterval(timer);
          stop();
          rig.ended++;
        };
        return stream;
      },
    });
  });
  await openApp(page);
  await page.keyboard.press("Shift+J");
  const audience = await openOutput(page);
  await page.bringToFront();
  const image = audience.locator("canvas");
  const original = await canvasPixels(image);
  await button(page, "Projection mapping").click();
  await button(page, "Add surface").click();
  const pin = button(page, "Corner 1");
  await pin.press("ArrowRight");
  await panel(page).getByRole("switch", { name: "Outlines on projector" }).click();
  await expect.poll(() => canvasPixels(image)).not.toBe(original);
  await button(page, "Blackout").click();
  await expect
    .poll(() =>
      image.evaluate((c) =>
        Array.from((c as HTMLCanvasElement).getContext("2d")!.getImageData(0, 0, 1, 1).data),
      ),
    )
    .toEqual([0, 0, 0, 255]);
  await button(page, "Blackout").click();
  await panel(page).getByRole("switch", { name: "Outlines on projector" }).click();
  await button(page, "Camera alignment").click();
  const rig = () => page.evaluate(() => Reflect.get(window, "rig"));
  await button(page, "Set up with camera").click();
  expect(await rig()).toEqual({ calls: 0, ended: 0 });
  await button(page, "Show patterns and scan now").click();
  await tab(page, "Play");
  await tab(page, "Setup");
  await button(page, "Cancel scan").click();
  await expect.poll(rig).toEqual({ calls: 1, ended: 1 });
  await button(page, "Set up with camera").click();
  await button(page, "Show patterns and scan now").click();
  await expect(button(page, "Apply camera corners")).toBeVisible({ timeout: 20000 });
  expect(await rig()).toEqual({ calls: 2, ended: 2 });
  await button(page, "Apply camera corners").click();
  await expect(panel(page)).toContainText("Applied local fit");
  await button(page, "Reset mapping").click();
  await expect.poll(() => canvasPixels(image)).toBe(original);
  await button(page, "End show").click();
});
