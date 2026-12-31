import { THEMES } from "../../src/ui/skin";
import { expect, type Locator, type Page } from "@playwright/test";
import {
  canvasPixels,
  choose,
  closeMenu,
  DESKTOP,
  loadLook,
  menu,
  openApp,
  PHONE,
  pickFilter,
  result,
  runCommand,
  setSlider,
  settleEdit,
  settleMotion,
  stepAction,
  test,
  installClock,
} from "./app";

test.setTimeout(60_000);
// A fake microphone, so the mapping can run without a prompt or real hardware.
test.use({
  permissions: ["microphone"],
  launchOptions: {
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
    args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"],
  },
});

const liveDialog = (page: Page) => page.getByRole("dialog", { name: "Live", exact: true });
const chainAudio = (page: Page) => page.getByRole("dialog", { name: "Mixer", exact: true });
/** One Remove button per connection. */
const connections = (audio: Locator) => audio.getByRole("button", { name: /^Remove .+ from / });
const suggestion = (page: Page) => page.getByRole("dialog", { name: "Suggest a mix" });
const addSound = async (page: Page, setting: string, sound: string) => {
  await page.getByRole("button", { name: `Connect ${setting}` }).click();
  await page.getByRole("combobox", { name: "Search sounds" }).fill(sound);
  await page.keyboard.press("Enter");
};

test("the chain can be mapped to audio, kept, and cleared", async ({ page }) => {
  await openApp(page);
  await loadLook(page, "Amber Terminal");
  await runCommand(page, "Audio mixer");
  const audio = chainAudio(page);
  await expect(audio.getByRole("button", { name: "Start show" })).toHaveCount(0);
  await expect(connections(audio)).toHaveCount(0);

  await audio.getByRole("button", { name: "Suggest a mix" }).click();
  await choose(suggestion(page), "Style", "Punchy");
  await setSlider(suggestion(page).getByRole("slider", { name: "Amount" }), 2);
  await suggestion(page).getByRole("button", { name: "Create mix" }).click();
  await expect(connections(audio)).not.toHaveCount(0);
  await page.keyboard.press("Escape");
  await audio.getByRole("button", { name: "Close" }).click();
  await expect(audio).toHaveCount(0);

  await runCommand(page, "Audio mixer");
  await expect(connections(audio)).not.toHaveCount(0);
  await audio.getByRole("button", { name: "Clear mix" }).click();
  await expect(audio).toHaveCount(0);
  await runCommand(page, "Audio mixer");
  await expect(connections(audio)).toHaveCount(0);
  await audio.getByRole("button", { name: "Suggest a mix" }).click();
  await suggestion(page).getByRole("switch", { name: "Repeat when the chain changes" }).click();
  await expect(connections(audio)).not.toHaveCount(0);
});

test("a mix made by hand is replaced only when the chain changes, and undo brings it back", async ({
  page,
}) => {
  await installClock(page);
  await openApp(page);
  await runCommand(page, "Audio mixer");
  const audio = chainAudio(page);
  await addSound(page, "Temporal bleed", "bass");
  const mine = audio.getByRole("button", { name: "Remove Bass from Temporal bleed" });
  await audio.getByRole("button", { name: "Suggest a mix" }).click();
  await suggestion(page).getByRole("switch", { name: "Repeat when the chain changes" }).click();
  await choose(suggestion(page), "Style", "Punchy");
  await expect(connections(audio)).toHaveCount(1);
  await expect(mine).toBeVisible();
  await page.keyboard.press("Escape");
  await settleEdit(page);

  await runCommand(page, "Bloom");
  await expect(connections(audio)).not.toHaveCount(1);
  // Each step keeps the mix that was made for it.
  const connected = () =>
    connections(audio).evaluateAll((all) => all.map((one) => one.getAttribute("aria-label")));
  const withBloom = await connected();
  await runCommand(page, "Scanline");
  await expect.poll(connected).not.toEqual(withBloom);
  await settleEdit(page);
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(connected).toEqual(withBloom);
  await page.keyboard.press("ControlOrMeta+z");
  await expect(connections(audio)).toHaveCount(1);
  await expect(mine).toBeVisible();
});

test("sounds are added to a setting, adjusted and removed with the keyboard", async ({ page }) => {
  await openApp(page);
  await runCommand(page, "Audio mixer");
  const audio = chainAudio(page);
  await addSound(page, "Temporal bleed", "bass");
  await addSound(page, "Temporal bleed", "beat");
  await expect(connections(audio)).toHaveCount(2);

  const strength = audio.getByRole("spinbutton", {
    name: "Bass strength for Temporal bleed value",
  });
  await strength.fill("-20");
  await strength.press("Enter");
  await expect(
    audio.getByRole("slider", { name: "Bass strength for Temporal bleed" }),
  ).toHaveAttribute("aria-valuenow", "-20");

  await audio.getByRole("button", { name: "Remove Bass from Temporal bleed" }).press("Enter");
  await expect(connections(audio)).toHaveCount(1);
  await expect(audio.getByRole("button", { name: "Connect Temporal bleed" })).toBeFocused();
});

test("the graph connects by dragging or by picking both ends, and shares the list's mix", async ({
  page,
}) => {
  await installClock(page);
  await openApp(page);
  await runCommand(page, "Audio mixer");
  const audio = chainAudio(page);
  await audio.getByRole("button", { name: "Graph" }).click();
  const lines = audio.getByRole("group", { name: "Connections" }).getByRole("button");
  const sound = (name: string) => audio.getByRole("button", { name, exact: true });
  await expect(lines).toHaveCount(0);

  // The rows can still move up just after the mixer opens, and then the drop misses.
  await expect(async () => {
    await sound("Bass").dragTo(audio.getByRole("button", { name: /^Temporal bleed/ }));
    await expect(lines).toHaveCount(1, { timeout: 1000 });
  }).toPass();
  await sound("Beat").press("Enter");
  await audio.getByRole("button", { name: /^Temporal bleed/ }).press("Enter");
  await expect(lines).toHaveCount(2);

  const line = audio.getByRole("button", { name: "Bass moves Temporal bleed, 50%" });
  await line.focus();
  await page.keyboard.press("Enter");
  await expect(
    audio.getByRole("slider", { name: "Bass strength for Temporal bleed" }),
  ).toBeFocused();
  const strength = audio.getByRole("spinbutton", {
    name: "Bass strength for Temporal bleed value",
  });
  await strength.fill("-80");
  await strength.press("Enter");
  await expect(
    audio.getByRole("button", { name: "Bass moves Temporal bleed, -80%" }),
  ).toBeAttached();

  await settleEdit(page); // Changes in quick succession undo together.
  await audio.getByRole("button", { name: "Turn off Bass for" }).click();
  await expect(
    audio.getByRole("button", { name: "Bass moves Temporal bleed, off" }),
  ).toBeAttached();
  await settleEdit(page);
  await result(page).click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("ControlOrMeta+z");
  await expect(
    audio.getByRole("button", { name: "Bass moves Temporal bleed, -80%" }),
  ).toBeAttached();
  await settleEdit(page);
  await result(page).click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect(
    audio.getByRole("button", { name: "Bass moves Temporal bleed, off" }),
  ).toBeAttached();

  await page.reload();
  await expect(result(page)).toBeVisible();
  await runCommand(page, "Audio mixer");
  await expect(audio.getByRole("button", { name: "Graph" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
});

test("filters are added, moved and removed without leaving the mixer", async ({ page }) => {
  await openApp(page);
  await runCommand(page, "Audio mixer");
  const audio = chainAudio(page);
  await addSound(page, "Temporal bleed", "bass");
  await audio.getByRole("button", { name: "Filters", exact: true }).click();
  const filters = page.getByRole("dialog", { name: "Filters", exact: true });
  await filters.getByRole("button", { name: "Add a filter" }).click();
  await pickFilter(page, "Bloom");
  await expect(filters.getByRole("listitem")).toHaveCount(2);

  const up = filters.getByRole("button", { name: "Move Bloom up" });
  await up.press("Enter");
  await expect(filters.getByRole("listitem").first()).toContainText("Bloom");
  await expect(filters.getByRole("button", { name: "Move Bloom down" })).toBeFocused();
  await filters.getByText("1. Bloom").dragTo(filters.getByText("2. Floyd-Steinberg"));
  await expect(filters.getByRole("listitem").last()).toContainText("Bloom");
  // The mix follows its filter to the new place.
  await expect(connections(audio)).toHaveCount(1);

  await filters.getByRole("button", { name: "Remove Bloom" }).press("Enter");
  await expect(filters.getByRole("listitem")).toHaveCount(1);
  await expect(filters.getByRole("button", { name: /^Remove / })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(filters).toHaveCount(0);
  await expect(audio).toBeVisible();
  await expect(connections(audio)).toHaveCount(1);
});

test("an open mixer follows a saved chain, and keeps its mix on the next edit", async ({
  page,
}) => {
  await page.setViewportSize(DESKTOP);
  await openApp(page);
  await runCommand(page, "Audio mixer");
  const audio = chainAudio(page);
  await addSound(page, "Temporal bleed", "bass");
  await runCommand(page, "Save as a look");
  const save = page.getByRole("dialog", { name: "Save as a look" });
  await save.getByRole("textbox", { name: "Name" }).fill("Mine");
  await save.getByRole("button", { name: "Save", exact: true }).click();
  await audio.getByRole("button", { name: "Remove Bass from Temporal bleed" }).click();
  await expect(connections(audio)).toHaveCount(0);

  await runCommand(page, "Saved looks", "Mine");
  await expect(connections(audio)).toHaveCount(1);
  await addSound(page, "Temporal bleed", "beat");
  await expect(connections(audio)).toHaveCount(2);
});

test("a graph drag keeps a strength still being typed, and Escape cancels only the drag", async ({
  page,
}) => {
  await openApp(page);
  await runCommand(page, "Clear chain");
  await runCommand(page, "Bloom");
  await runCommand(page, "Audio mixer");
  const audio = chainAudio(page);
  await addSound(page, "Strength", "bass");
  await audio.getByRole("button", { name: "Graph" }).click();
  await audio.getByRole("button", { name: "Bass moves Strength, 50%" }).press("Enter");
  await expect(audio.getByRole("slider", { name: "Bass strength for Strength" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(audio.getByRole("button", { name: "Bass moves Strength, 50%" })).toBeFocused();

  const bass = audio.getByRole("group", { name: "Sounds" }).getByRole("button", { name: "Bass" });
  const radius = audio.getByRole("button", { name: /^Radius/ });
  await audio.getByRole("spinbutton", { name: "Bass strength for Strength value" }).fill("90");
  await bass.dragTo(radius);
  const lines = audio.getByRole("group", { name: "Connections" }).getByRole("button");
  await expect(lines).toHaveCount(2);
  await expect(audio.getByRole("button", { name: "Bass moves Strength, 90%" })).toBeAttached();

  await bass.hover();
  await page.mouse.down();
  await radius.hover();
  await page.keyboard.press("Escape");
  await page.mouse.move(5, 5);
  await page.mouse.up();
  await expect(audio).toBeVisible();
  await expect(bass).toHaveAttribute("aria-pressed", "false");

  // Closing mid-drag must not leave the drag running. The fixture fails on page errors.
  await bass.hover();
  await page.mouse.down();
  await radius.hover();
  await audio.getByRole("button", { name: "Close" }).evaluate((node: HTMLElement) => node.click());
  await expect(audio).toHaveCount(0);
  await page.mouse.move(50, 50);
  await page.mouse.up();
});

test("removing a filter clears what it left in the mixer", async ({ page }) => {
  await installClock(page);
  await openApp(page);
  await runCommand(page, "Audio mixer");
  const audio = chainAudio(page);
  await audio.getByRole("button", { name: "Filters", exact: true }).click();
  const filters = page.getByRole("dialog", { name: "Filters", exact: true });
  await filters.getByRole("button", { name: "Add a filter" }).click();
  await pickFilter(page, "Bloom");
  await page.keyboard.press("Escape");
  await addSound(page, "2. Bloom, Radius", "bass");
  await audio.getByRole("button", { name: "Graph" }).click();
  await audio.getByRole("button", { name: /^Strength/ }).click();
  await expect(audio).toContainText("Pick a sound for 2. Bloom, Strength.");

  await audio.getByRole("button", { name: "Filters", exact: true }).click();
  await filters.getByRole("button", { name: "Remove Bloom" }).click();
  await expect(audio).not.toContainText("Pick a sound for");
  await page.keyboard.press("Escape");
  await audio.getByRole("button", { name: "Suggest a mix" }).click();
  await expect(suggestion(page).getByRole("button", { name: "Create mix" })).toBeVisible();
  await page.keyboard.press("Escape");

  // Undo brings the filter back with its connection.
  await settleEdit(page);
  await page.keyboard.press("ControlOrMeta+z");
  await expect(
    audio.getByRole("button", { name: "Bass moves 2. Bloom, Radius, 50%" }),
  ).toBeAttached();
});

test("removing a line keeps its sound and the keyboard's place", async ({ page }) => {
  await openApp(page);
  await runCommand(page, "Audio mixer");
  const audio = chainAudio(page);
  await addSound(page, "Temporal bleed", "treble");
  await audio.getByRole("button", { name: "Graph" }).click();
  await audio.getByRole("button", { name: "Treble moves Temporal bleed, 50%" }).press("Enter");
  await expect(
    audio.getByRole("slider", { name: "Treble strength for Temporal bleed" }),
  ).toBeFocused();
  await audio.getByRole("button", { name: "Remove Treble from Temporal bleed" }).press("Enter");
  await expect(audio.getByRole("group", { name: "Connections" }).getByRole("button")).toHaveCount(
    0,
  );
  await expect(audio.getByRole("button", { name: "Treble", exact: true })).toBeFocused();
});

test("a MIDI knob is learned, moves its setting, and works again after a reload", async ({
  page,
}) => {
  // Stands in for a controller: tests send its messages with window.sendMidi.
  await page.addInitScript(() => {
    const input = { state: "connected", onmidimessage: null as null | ((event: unknown) => void) };
    Object.assign(navigator, {
      requestMIDIAccess: async () => ({ inputs: new Map([["knobs", input]]) }),
    });
    const query = navigator.permissions.query.bind(navigator.permissions);
    navigator.permissions.query = async (descriptor) =>
      (descriptor.name as string) === "midi"
        ? ({ state: "granted" } as PermissionStatus)
        : query(descriptor);
    Object.assign(window, {
      sendMidi: (...data: number[]) => input.onmidimessage?.({ data: new Uint8Array(data) }),
    });
  });
  const send = (...data: number[]) =>
    page.evaluate(
      (bytes) => (window as unknown as { sendMidi: (...b: number[]) => void }).sendMidi(...bytes),
      data,
    );
  const audio = chainAudio(page);
  const speed = audio.getByRole("region", { name: "Temporal bleed" });

  await openApp(page);
  await runCommand(page, "Audio mixer");
  await addSound(page, "Temporal bleed", "midi");
  await expect(speed.getByRole("status")).toHaveText("Move a knob or fader.");
  await send(0x90, 60, 127); // A key press is not a knob.
  await expect(speed.getByRole("status")).toBeVisible();
  await send(0xb0, 21, 127);
  await expect(speed).toContainText("MIDI 21, channel 1");
  await expect(speed).toHaveText(/^Temporal bleed1(?!\d)/);
  await send(0xb0, 22, 64);
  await send(0xb0, 21, 0);
  await expect(speed).toHaveText(/^Temporal bleed0(?!\d)/);

  await page.reload();
  await expect(result(page)).toBeVisible();
  await send(0xb0, 21, 127);
  await runCommand(page, "Audio mixer");
  await expect(speed).toHaveText(/^Temporal bleed1(?!\d)/);
  await speed.getByRole("button", { name: "Remove MIDI from Temporal bleed" }).click();
  await send(0xb0, 21, 0);
  await expect(speed).toHaveText(/^Temporal bleed1(?!\d)/);
});

test("the audio dialog leaves the image and shortcuts usable on a wide screen", async ({
  page,
}) => {
  await page.setViewportSize(DESKTOP);
  await openApp(page);
  await runCommand(page, "Audio mixer");
  const audio = chainAudio(page);
  await result(page).click({ position: { x: 5, y: 5 } });
  await expect(audio).toBeVisible();
  await page.keyboard.press("/");
  await expect(menu(page)).toBeVisible();
  await closeMenu(page);
  await expect(audio).toBeVisible();

  await page.setViewportSize({ width: 900, height: 768 });
  await expect(audio).toHaveAttribute("aria-modal", "true");
  await expect(audio).toBeInViewport();
});

test("one step can be mapped on its own", async ({ page }) => {
  await openApp(page);
  await stepAction(page, "Floyd-Steinberg", "Audio mixer");
  const audio = page.getByRole("dialog", { name: "Mixer, Floyd-Steinberg" });
  await expect(audio.getByRole("button", { name: "Start show" })).toHaveCount(0);
  await addSound(page, "Temporal bleed", "level");
  await expect(connections(audio)).toHaveCount(1);
  await audio.getByRole("button", { name: "Close" }).click();
  await stepAction(page, "Floyd-Steinberg", "Audio mixer");
  await expect(connections(audio)).not.toHaveCount(0);
});

test("the tempo can be set by hand and drive chain swaps", async ({ page }) => {
  await openApp(page);
  await runCommand(page, "Audio mixer");
  const audio = chainAudio(page);
  await expect(audio.getByRole("status")).toContainText("Listening to");
  const live = liveDialog(page);
  await page.keyboard.press("Shift+J");
  await live.getByRole("tab", { name: "Sound" }).click();
  await live.getByRole("button", { name: /^Clock/ }).click();
  await live.getByRole("spinbutton", { name: /BPM/ }).fill("132");
  await expect(live.getByText(/132 BPM/).first()).toBeVisible();
  await live.getByRole("button", { name: "Open Mixer" }).click();
  await audio.getByRole("button", { name: "Options" }).click();
  await audio.getByRole("switch", { name: "Swap chains on the beat" }).click();
  await audio.getByRole("textbox", { name: "Beats per swap" }).fill("6");
  await expect(audio).toContainText("About 2.7 s at 132 BPM.");
  await audio.getByRole("switch", { name: "Swap chains on the beat" }).click();

  await page.keyboard.press("Shift+J");
  await live.getByRole("button", { name: /^Clock/ }).click();
  await live.getByRole("button", { name: "Downbeat", exact: true }).click();
  await live.getByRole("button", { name: "Follow source tempo", exact: true }).click();
  await expect(live.getByRole("spinbutton", { name: /BPM · (default|source)/ })).toBeVisible();
});

test("listening starts with the microphone and can be stopped", async ({ page }) => {
  await openApp(page);
  await runCommand(page, "Audio mixer");
  const audio = chainAudio(page);
  const listen = audio.getByRole("switch", { name: "Listen" });
  await expect(listen).toBeChecked();
  await expect(audio.getByRole("combobox", { name: "Source" })).toHaveText("Microphone");
  await listen.click();
  await audio.getByRole("button", { name: "Options" }).click();
  await expect(audio.getByRole("status")).toHaveCount(0);
  await expect(audio.getByRole("switch", { name: "Normalize sounds" })).toBeDisabled();

  await audio.getByRole("button", { name: "Close" }).click();
  await runCommand(page, "Audio mixer");
  await expect(listen).not.toBeChecked();
});

test("a microphone that cannot start says why", async ({ page }) => {
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      throw new Error("Permission denied");
    };
  });
  await openApp(page);
  await runCommand(page, "Audio mixer");
  await expect(chainAudio(page)).toContainText("Permission denied");
});

test("a mix can be undone, and repeating leaves it alone when a setting changes", async ({
  page,
}) => {
  await installClock(page);
  await openApp(page);
  await runCommand(page, "Audio mixer");
  const audio = chainAudio(page);
  await addSound(page, "Temporal bleed", "bass");
  await expect(connections(audio)).toHaveCount(1);
  await settleEdit(page); // Changes in quick succession undo together.
  await addSound(page, "Temporal bleed", "beat");
  await expect(connections(audio)).toHaveCount(2);
  await settleEdit(page);
  await result(page).click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("ControlOrMeta+z");
  await expect(connections(audio)).toHaveCount(1);
  await settleEdit(page);
  await result(page).click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect(connections(audio)).toHaveCount(2);

  await audio.getByRole("button", { name: "Suggest a mix" }).click();
  await suggestion(page).getByRole("switch", { name: "Repeat when the chain changes" }).click();
  await page.keyboard.press("Escape");
  const strengths = () =>
    audio
      .getByRole("slider", { name: / strength for / })
      .evaluateAll((all) => all.map((el) => el.ariaLabel + el.getAttribute("aria-valuenow")!));
  const before = await strengths();
  await audio.getByRole("button", { name: "Close" }).click();
  const bleed = page.getByRole("spinbutton", { name: "Temporal bleed value", exact: true });
  await bleed.fill("0.5");
  await bleed.press("Enter");
  await runCommand(page, "Audio mixer");
  expect(await strengths()).toEqual(before);
});

for (const [device, viewport] of [
  ["desktop", DESKTOP],
  ["phone", PHONE],
] as const) {
  test(`mixer rows stay inside the audio dialog on ${device}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await openApp(page);
    await runCommand(page, "Audio mixer");
    const audio = chainAudio(page);
    await addSound(page, "Temporal bleed", "bass");
    await audio.getByRole("button", { name: "Options" }).click();
    const outside = await audio.evaluate((node) => {
      const bounds = node.getBoundingClientRect();
      return [...node.querySelectorAll<HTMLElement>("button, input, [role=switch], span, p")]
        .filter((child) => child.offsetWidth > 0 && child.checkVisibility())
        .filter((child) => {
          const { left, right } = child.getBoundingClientRect();
          return left < bounds.left - 1 || right > bounds.right + 1;
        })
        .map((child) => child.outerHTML.slice(0, 120));
    });
    expect(outside).toEqual([]);
  });
}

test("a still picture follows the beat, and is as before once the sound stops", async ({
  page,
}) => {
  await openApp(page);
  await page.getByRole("button", { name: "Clear chain" }).click();
  await page.getByRole("button", { name: "Add filter", exact: true }).click();
  await pickFilter(page, "Spherize");
  // Behind it, so that a step that could be reused comes last.
  await page.getByRole("button", { name: "Add filter", exact: true }).click();
  await pickFilter(page, "Invert");
  await expect.poll(() => canvasPixels(result(page))).not.toBeNull();
  await settleMotion(page);
  const still = await canvasPixels(result(page));
  await runCommand(page, "Audio mixer");
  const audio = chainAudio(page);
  await choose(audio, "Source", "Steady beat");
  await expect(audio.getByRole("status")).toHaveText("Listening to Steady beat");
  await page.getByRole("button", { name: "Live", exact: true }).click();
  await expect(audio).toHaveCount(0);
  await liveDialog(page).getByRole("tab", { name: "Sound" }).click();
  await expect(
    liveDialog(page).getByRole("status").filter({ hasText: "Listening to Steady beat" }),
  ).toBeVisible();
  await liveDialog(page).getByRole("button", { name: "Open Mixer" }).click();
  await expect(audio.getByRole("status")).toHaveText("Listening to Steady beat");
  await addSound(page, "Strength", "Beat");
  const seen = new Set<string>();
  await expect
    .poll(async () => seen.add(JSON.stringify(await canvasPixels(result(page)))).size, {
      // Avoid sampling the same phase of the 120 BPM pulse every second.
      intervals: [57, 113, 173],
      timeout: 15_000,
    })
    .toBeGreaterThan(3);
  await audio.getByRole("switch", { name: "Listen" }).click();
  await expect.poll(() => canvasPixels(result(page))).toEqual(still);
});

test("the mixer can run without a microphone, on a steady beat or an audio file", async ({
  page,
}) => {
  await openApp(page);
  await runCommand(page, "Audio mixer");
  const audio = chainAudio(page);
  await choose(audio, "Source", "Steady beat");
  await expect(audio.getByRole("status")).toHaveText("Listening to Steady beat");
  await expect(audio).toContainText("120 BPM");
  await expect(audio.getByRole("button", { name: "Allow access" })).toHaveCount(0);

  const chooser = page.waitForEvent("filechooser");
  // The source only changes once a file is chosen.
  await audio.getByRole("combobox", { name: "Source" }).click();
  await page.getByRole("option", { name: "Audio file", exact: true }).click();
  // A second of a low tone, as an 8-bit mono WAV.
  const rate = 8000;
  const wav = Buffer.alloc(44 + rate);
  wav.write("RIFF", 0);
  wav.writeUInt32LE(36 + rate, 4);
  wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(rate, 24);
  wav.writeUInt32LE(rate, 28);
  wav.writeUInt16LE(1, 32);
  wav.writeUInt16LE(8, 34);
  wav.write("data", 36);
  wav.writeUInt32LE(rate, 40);
  for (let i = 0; i < rate; i += 1)
    wav[44 + i] = 128 + 100 * Math.sin((2 * Math.PI * 80 * i) / rate);
  await (await chooser).setFiles({ name: "tone.wav", mimeType: "audio/wav", buffer: wav });
  await expect(audio.getByRole("status")).toHaveText("Listening to tone.wav");
  await expect
    .poll(async () => {
      const level = await audio.locator('[data-tip^="Level "]').getAttribute("data-tip");
      return Number(level?.match(/\d+/)?.[0]);
    })
    .toBeGreaterThan(5);
});

test("Live can hold a signal and open Mixer without starting the microphone", async ({ page }) => {
  await openApp(page);
  await page.keyboard.press("Shift+J");
  const live = liveDialog(page);
  await live.getByRole("tab", { name: "Sound" }).click();
  await expect(live.getByRole("button", { name: "Suggest a mix" })).toHaveCount(0);
  await live.getByRole("button", { name: /^Control signals/ }).click();
  await choose(live, "Signal", "Bass");
  await live.getByRole("button", { name: "Hold signal" }).click();
  await expect(live).toContainText("1.00 · person");
  await live.getByRole("button", { name: "Open Mixer" }).click();
  const mixer = chainAudio(page);
  await expect(mixer.getByRole("switch", { name: "Listen" })).not.toBeChecked();
  await addSound(page, "Temporal bleed", "bass");
  const value = mixer
    .getByRole("region", { name: "Temporal bleed" })
    .locator('[data-part="live-value"]');
  await expect(value).toHaveText("0.5");
  await page.keyboard.press("Shift+J");
  await expect(live.getByRole("tab", { name: "Sound", selected: true })).toBeVisible();
  await expect(live.getByRole("button", { name: "Start show", exact: true })).toBeVisible();
  await live.getByRole("button", { name: /^Control signals/ }).click();
  await choose(live, "Signal", "Bass");
  await live.getByRole("button", { name: "Release now" }).click();
  await live.getByRole("button", { name: "Open Mixer" }).click();
  await expect(value).toHaveText("0");
});

test("switching to Mixer during a show edits a copy and keeps the project mix", async ({
  page,
}) => {
  await openApp(page);
  const mixer = chainAudio(page);
  const live = liveDialog(page);
  await page.getByRole("button", { name: "Mixer", exact: true }).click();
  await addSound(page, "Temporal bleed", "bass");
  await page.keyboard.press("Shift+J");
  await live.getByRole("button", { name: "Start show", exact: true }).click();
  await live.getByRole("tab", { name: "Sound" }).click();
  await live.getByRole("button", { name: "Open Mixer" }).click();
  await expect(mixer).toContainText("this show only");
  await addSound(page, "Temporal bleed", "beat");
  await expect(connections(mixer)).toHaveCount(2);
  await page.keyboard.press("Shift+J");
  await live.getByRole("button", { name: "Open Mixer" }).click();
  await expect(connections(mixer)).toHaveCount(2);
  await mixer.getByRole("button", { name: "Clear mix" }).click();
  await page.keyboard.press("Shift+J");
  await live.getByRole("button", { name: "End show" }).click();
  await live.getByRole("button", { name: "Open Mixer" }).click();
  await expect(connections(mixer)).toHaveCount(1);
  await expect(mixer).not.toContainText("this show only");
});

test("the Live tabs and selected mapping view have visible text and AA contrast in every skin", async ({
  page,
}) => {
  await openApp(page);
  await page.getByRole("button", { name: "Live", exact: true }).click();
  await liveDialog(page).getByRole("tab", { name: "Sound" }).click();
  const contrast = (element: Locator) =>
    element.evaluate((button) => {
      const label = document.createRange();
      label.selectNodeContents(button);
      const rect = label.getBoundingClientRect();
      const bounds = button.getBoundingClientRect();
      if (
        !rect.width ||
        !rect.height ||
        rect.left < bounds.left - 1 ||
        rect.right > bounds.right + 1
      )
        return 0;
      // Resolve both rgb() and color(srgb ...) values with the browser's parser.
      const pixel = document
        .createElement("canvas")
        .getContext("2d", { willReadFrequently: true })!;
      const rgba = (css: string) => {
        pixel.clearRect(0, 0, 1, 1);
        pixel.fillStyle = css;
        pixel.fillRect(0, 0, 1, 1);
        const [r, g, b, a] = pixel.getImageData(0, 0, 1, 1).data;
        return { rgb: [r, g, b], a: a / 255 };
      };
      const luminance = (rgb: number[]) =>
        rgb.reduce((sum, n, i) => {
          const c = n / 255;
          return (
            sum +
            [0.2126, 0.7152, 0.0722][i] * (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
          );
        }, 0);
      const text = rgba(getComputedStyle(button).color);
      // Work from the foreground outwards. A translucent fill gets its color
      // from the surface below it. Check the worst gradient stop on each layer.
      let layers = [{ rgb: [0, 0, 0], a: 0 }];
      for (let el: Element | null = button; el; el = el.parentElement) {
        const style = getComputedStyle(el);
        if (Number(style.opacity) < 1) return 0;
        const colors = [...(style.backgroundImage.match(/(?:rgba?|color)\([^)]+\)/g) ?? [])];
        for (const surfaces of [colors, [style.backgroundColor]]) {
          if (!surfaces.length) continue;
          layers = layers.flatMap((top) =>
            surfaces.map((css) => {
              const lower = rgba(css);
              const weight = lower.a * (1 - top.a);
              return { rgb: top.rgb.map((v, i) => v + weight * lower.rgb[i]), a: top.a + weight };
            }),
          );
          if (layers.every((layer) => layer.a === 1))
            return Math.min(
              ...layers.map(({ rgb }) => {
                const bg = luminance(rgb);
                const fg = luminance(text.rgb.map((v, i) => text.a * v + (1 - text.a) * rgb[i]));
                return (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05);
              }),
            );
        }
      }
      return 0;
    });
  const checkThemes = async (controls: Locator[]) => {
    for (const { skin, value: theme } of THEMES) {
      await page.evaluate(
        ({ skin, theme }) => Object.assign(document.documentElement.dataset, { skin, theme }),
        { skin, theme },
      );
      await settleMotion(page);
      for (const control of controls) {
        await expect(control).toBeVisible();
        expect(
          await contrast(control),
          theme + " " + (await control.textContent()),
        ).toBeGreaterThanOrEqual(4.5);
      }
    }
  };
  const live = liveDialog(page);
  await expect(live.getByRole("tab", { name: "Sound", exact: true })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await checkThemes(
    ["Play", "Sound", "Media", "Setup"].map((name) => live.getByRole("tab", { name, exact: true })),
  );
  await live.getByRole("button", { name: "Open Mixer" }).click();
  const views = chainAudio(page).getByRole("group", { name: "View", exact: true });
  for (const name of ["List", "Graph"]) {
    const selected = views.getByRole("button", { name, exact: true });
    await selected.click();
    await page.mouse.move(0, 0);
    await expect(selected).toHaveAttribute("aria-pressed", "true");
    await expect(selected).toHaveText(name);
    await checkThemes([selected]);
  }
});

test("a shared mixer waits for a signal and retains the beat count, normalization and suggestion style", async ({
  page,
  browser,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write", "microphone"]);
  await openApp(page);
  await runCommand(page, "Audio mixer");
  const mixer = chainAudio(page);
  await mixer.getByRole("button", { name: "Options" }).click();
  await mixer.getByRole("switch", { name: "Normalize sounds" }).click();
  await mixer.getByRole("switch", { name: "Swap chains on the beat" }).click();
  await mixer.getByRole("textbox", { name: "Beats per swap" }).fill("6");
  await mixer.getByRole("button", { name: "Suggest a mix" }).click();
  await choose(suggestion(page), "Style", "Punchy");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await runCommand(page, "Copy link to filters");
  await expect(page.getByRole("status").filter({ hasText: "Link copied" })).toBeVisible();
  const link = await page.evaluate(() => navigator.clipboard.readText());
  const fresh = await browser.newPage({ serviceWorkers: "block" });
  try {
    await fresh.addInitScript(() => {
      Object.defineProperty(navigator.mediaDevices, "getUserMedia", {
        value: async () => {
          document.documentElement.dataset.requested = "yes";
          throw new Error("no input");
        },
      });
    });
    await fresh.goto(link);
    await expect(fresh.getByRole("button", { name: "Mixer", exact: true })).toBeVisible();
    expect(await fresh.locator("html").getAttribute("data-requested")).toBeNull();
    await runCommand(fresh, "Audio mixer");
    const other = chainAudio(fresh);
    await other.getByRole("button", { name: "Options" }).click();
    await expect(other.getByRole("switch", { name: "Normalize sounds" })).toBeChecked();
    await expect(other.getByRole("textbox", { name: "Beats per swap" })).toHaveValue("6");
    await other.getByRole("button", { name: "Suggest a mix" }).click();
    await expect(suggestion(fresh).getByRole("combobox", { name: "Style" })).toHaveText("Punchy");
  } finally {
    await fresh.close();
  }
});
