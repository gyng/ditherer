import { expect, type Page } from "@playwright/test";
import {
  choose,
  closeMenu,
  expectCommandValue,
  expectDrawn,
  exitFullscreen,
  expectSteps,
  fileInput,
  loadLook,
  openApp,
  original,
  playback,
  result,
  runCommand,
  setScale,
  setSlider,
  sharedMedia,
  source,
  test,
} from "./app";

test.setTimeout(60_000);

/** Fires a drop or paste holding a bundled image, renamed. */
const transferImage = (page: Page, kind: "drop" | "paste", asset: string, name: string) =>
  page.evaluate(
    async ([type, file, filename]) => {
      const bytes = await fetch(`/test-assets/image/${file}`).then((response) =>
        response.arrayBuffer(),
      );
      const transfer = new DataTransfer();
      transfer.items.add(new File([bytes], filename, { type: "image/png" }));
      const init = { bubbles: true, cancelable: true };
      if (type === "drop") {
        document
          .querySelector("main")!
          .dispatchEvent(new DragEvent("drop", { ...init, dataTransfer: transfer }));
      } else {
        window.dispatchEvent(new ClipboardEvent("paste", { ...init, clipboardData: transfer }));
      }
    },
    [kind, asset, name],
  );

const stubScreenPicker = async (page: Page) => {
  // Stands in for the browser's picker, which a test cannot answer.
  await page.addInitScript(() => {
    navigator.mediaDevices.getDisplayMedia = async () => {
      const canvas = document.createElement("canvas");
      canvas.width = 320;
      canvas.height = 180;
      const context = canvas.getContext("2d")!;
      let frame = 0;
      const draw = () => {
        context.fillStyle = "#123";
        context.fillRect(0, 0, 320, 180);
        context.fillStyle = "#fff";
        context.fillRect((frame++ * 5) % 320, 40, 60, 90);
        requestAnimationFrame(draw);
      };
      draw();
      const audio = new AudioContext();
      const tone = audio.createOscillator();
      const output = audio.createMediaStreamDestination();
      tone.frequency.value = 80;
      tone.connect(output);
      tone.start();
      const stream = canvas.captureStream(30);
      stream.addTrack(output.stream.getAudioTracks()[0]);
      Object.assign(window, { sharedTracks: stream.getTracks() });
      return stream;
    };
  });
};

/** As in Safari and Firefox, which only have the file input. */
const withoutPickers = (page: Page) =>
  page.evaluate(() => Reflect.deleteProperty(window, "showOpenFilePicker"));

test("images open from the file picker, a drop, a paste and the current result", async ({
  page,
}) => {
  await openApp(page);
  await withoutPickers(page);
  const chooser = page.waitForEvent("filechooser");
  await source(page).click();
  await page.getByRole("menuitem", { name: "Open file" }).click();
  await (await chooser).setFiles("public/test-assets/image/lenna.png");
  await expect(source(page)).toHaveText("lenna.png");
  // A local file cannot be part of a shared link.
  expect(sharedMedia(page)).toBeNull();

  await transferImage(page, "drop", "airplane.png", "dropped-airplane.png");
  await expect(source(page)).toHaveText("dropped-airplane.png");
  await transferImage(page, "paste", "goldhill.png", "pasted-goldhill.png");
  await expect(source(page)).toHaveText("pasted-goldhill.png");
  await expectDrawn(result(page));

  await runCommand(page, "Use result as source");
  await expect(source(page)).toHaveText("filtered-output.png");
  await expectDrawn(original(page));
});

test("bundled files are part of the address and survive a reload", async ({ page }) => {
  await openApp(page);
  expect(sharedMedia(page)).toBe("image:pepper.png");
  await runCommand(page, "Example image", "lenna.png");
  await expect(source(page)).toHaveText("lenna.png");
  await expect.poll(() => sharedMedia(page)).toBe("image:lenna.png");

  await runCommand(page, "Example video", "akiyo.mp4");
  await expect(source(page)).toHaveText("akiyo.mp4");
  await expect(playback(page)).toBeVisible();
  await expect.poll(() => sharedMedia(page)).toBe("video:akiyo.mp4");
  await page.reload();
  await expect(source(page)).toHaveText("akiyo.mp4");
  await expect(playback(page)).toBeVisible();
  expect(sharedMedia(page)).toBe("video:akiyo.mp4");
});

test("random examples never repeat the current file", async ({ page }) => {
  await openApp(page);
  for (const [command, kind] of [
    ["Random example image", "image"],
    ["Random example video", "video"],
  ]) {
    for (let round = 0; round < 2; round += 1) {
      const before = await source(page).textContent();
      await runCommand(page, command);
      await expect(source(page)).not.toHaveText(before!);
      await expect.poll(() => sharedMedia(page)).toMatch(new RegExp(`^${kind}:`));
    }
  }
  await closeMenu(page);
});

test("new files can keep the input width, and the input can fit the screen", async ({ page }) => {
  await openApp(page);
  await setScale(page, "Input scale", "0.5×");
  await runCommand(page, "Keep width for new files");
  await closeMenu(page);
  await fileInput(page).setInputFiles("public/test-assets/video/akiyo.mp4");
  await expect(source(page)).toHaveText("akiyo.mp4");
  await expectCommandValue(page, "Processing", "Input scale", "0.5×");

  await runCommand(page, "Fit input to screen");
  const stage = (await page.getByRole("main").boundingBox())!;
  await expect
    .poll(async () => {
      const [width, height] = await original(page).evaluate((canvas: HTMLCanvasElement) => [
        canvas.width,
        canvas.height,
      ]);
      const fill = Math.max(width / stage.width, height / stage.height);
      return fill > 0.8 && fill <= 1;
    })
    .toBe(true);
});

test("video can be played, sought, stepped, sped up and muted", async ({ page }) => {
  await openApp(page, "video:akiyo.mp4");
  const bar = playback(page);
  const position = bar.getByRole("slider", { name: "Position" });
  const time = async () => Number(await position.getAttribute("aria-valuenow"));

  await bar.getByRole("button", { name: "Pause" }).click();
  await expect(bar.getByRole("button", { name: "Play" })).toBeVisible();
  await setSlider(position, 1, 0.01);
  await expect(bar).toContainText("0:01 / 0:");
  await bar.getByRole("button", { name: "Next frame" }).click();
  await expect.poll(time).toBeGreaterThan(1);
  const next = await time();
  await bar.getByRole("button", { name: "Previous frame" }).click();
  await expect.poll(time).toBeLessThan(next);

  await bar.getByRole("button", { name: "Speed, 1×" }).click();
  await page.getByRole("button", { name: "1.5×", exact: true }).click();
  await bar.getByRole("button", { name: "Speed, 1.5×" }).click();
  const speed = page.getByRole("textbox", { name: "Type a speed" });
  await speed.fill("20");
  await expect(page.getByRole("button", { name: "Set", exact: true })).toBeDisabled();
  await speed.fill("1.3x");
  await speed.press("Enter");
  await expect(bar.getByRole("button", { name: "Speed, 1.3×" })).toBeVisible();

  const mute = bar.getByRole("button", { name: /^(Mute|Unmute)$/ });
  const before = await mute.getAttribute("aria-label");
  await mute.click();
  await expect(mute).not.toHaveAccessibleName(before!);

  // Clicking the image also plays and pauses.
  await result(page).click();
  await expect(bar.getByRole("button", { name: "Pause" })).toBeVisible();
  await result(page).click();
  await expect(bar.getByRole("button", { name: "Play" })).toBeVisible();
});

test("a shared screen is filtered live, heard by the mixer, and kept as a still when stopped", async ({
  page,
}) => {
  await stubScreenPicker(page);
  await openApp(page);
  await runCommand(page, "Capture screen or window");
  await expect(source(page)).toHaveText("Shared screen");
  await expect(playback(page)).toContainText("Live");
  await expect(playback(page).getByRole("slider")).toHaveCount(0);
  expect(sharedMedia(page)).toBeNull();
  await expect
    .poll(() => result(page).evaluate((canvas: HTMLCanvasElement) => canvas.width))
    .toBe(320);
  await expectDrawn(result(page));

  await page.getByRole("button", { name: "Live", exact: true }).click();
  const mixer = page.getByRole("dialog", { name: "Live", exact: true });
  await mixer.getByRole("tab", { name: "Sound" }).click();
  await choose(mixer, "Source", "The open video");
  await expect(mixer.getByRole("status")).toHaveText("Listening to Video sound");
  await mixer.getByRole("button", { name: "Close" }).click();

  await playback(page).getByRole("button", { name: "Stop capture" }).click();
  await expect(playback(page)).toHaveCount(0);
  await expect(source(page)).toHaveText("Shared screen, stopped");
  await expectDrawn(result(page));
  expect(
    await page.evaluate(() =>
      (window as unknown as { sharedTracks: MediaStreamTrack[] }).sharedTracks.map(
        (track) => track.readyState,
      ),
    ),
  ).toEqual(["ended", "ended"]);
});

test("a shared look with several filters draws as soon as its image opens", async ({ page }) => {
  await openApp(page);
  await loadLook(page, "Amber Terminal");
  const link = page.url();
  // The first pass used to race the image onto the canvas, and lose about half the time.
  for (let visit = 0; visit < 4; visit += 1) {
    await page.goto("about:blank");
    await page.goto(link);
    await expectDrawn(result(page));
  }
});

test("a capture replaced before its first frame stops sharing", async ({ page }) => {
  await stubScreenPicker(page);
  await openApp(page);
  // Holds back the capture's video, as a slow start would.
  await page.evaluate(() => {
    Object.defineProperty(HTMLMediaElement.prototype, "srcObject", {
      configurable: true,
      get() {
        return (this as { held?: MediaStream }).held ?? null;
      },
      set(value) {
        (this as { held?: MediaStream }).held = value;
      },
    });
  });
  await runCommand(page, "Capture screen or window");
  const states = () =>
    page.evaluate(() =>
      (window as unknown as { sharedTracks?: MediaStreamTrack[] }).sharedTracks?.map(
        (track) => track.readyState,
      ),
    );
  await expect.poll(states).toEqual(["live", "live"]);
  await fileInput(page).setInputFiles("public/test-assets/image/lenna.png");
  await expect(source(page)).toHaveText("lenna.png");
  await expect.poll(states).toEqual(["ended", "ended"]);
});

test("a project file and a picture from another page can be dropped", async ({ page }) => {
  await openApp(page);
  // A native drag of the picture is stopped, and must not count as one that is still going on.
  await result(page).dispatchEvent("dragstart");
  const drop = (kind: "json" | "other" | "picture") =>
    page.evaluate(async (what) => {
      const transfer = new DataTransfer();
      if (what === "picture") {
        const src = new URL("/test-assets/image/airplane.png", location.href).href;
        transfer.setData("text/uri-list", "https://example.com/a-page");
        transfer.setData("text/html", `<a href="https://example.com"><img src="${src}"></a>`);
      } else {
        const chain = [{ id: "a", n: "Invert", d: "Invert" }];
        const text = { json: JSON.stringify({ v: 2, chain }), other: "{}" }[what];
        transfer.items.add(new File([text], "project.json", { type: "application/json" }));
      }
      document
        .querySelector('[data-part="stage"]')!
        .dispatchEvent(
          new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: transfer }),
        );
    }, kind);

  await drop("json");
  await expectSteps(page, ["Invert"]);
  await drop("other");
  await expect(page.getByText("That file is not a Ditherer project")).toBeVisible();
  await expectSteps(page, ["Invert"]);
  await drop("picture");
  await expect(source(page)).toHaveText("airplane.png");
});

const mockCameras = async (page: Page) => {
  // Two of them, red on the left and blue on the right as they see it.
  await page.addInitScript(() => {
    const log: string[] = [];
    Object.assign(window, { cameraLog: log });
    const { mediaDevices } = navigator;
    mediaDevices.enumerateDevices = async () =>
      ["front", "back"].map((deviceId) => ({ kind: "videoinput", deviceId }) as MediaDeviceInfo);
    mediaDevices.getUserMedia = async (asked) => {
      const { facingMode } = asked?.video as { facingMode: string };
      log.push(facingMode);
      const canvas = document.createElement("canvas");
      canvas.width = 320;
      canvas.height = 180;
      const context = canvas.getContext("2d")!;
      const draw = () => {
        context.fillStyle = "#f00";
        context.fillRect(0, 0, 160, 180);
        context.fillStyle = "#00f";
        context.fillRect(160, 0, 160, 180);
        requestAnimationFrame(draw);
      };
      draw();
      const stream = canvas.captureStream(30);
      const [track] = stream.getVideoTracks();
      track.getSettings = () => ({ facingMode });
      const stop = track.stop.bind(track);
      track.stop = () => {
        if (track.readyState === "live") log.push(`${facingMode} off`);
        stop();
      };
      return stream;
    };
  });
};

test("a random video slideshow restores the camera and its mirror setting", async ({ page }) => {
  await mockCameras(page);
  await openApp(page);
  await runCommand(page, "Use the camera");
  const mirror = page.getByRole("button", { name: "Mirror the camera" });
  await expect(mirror).toHaveAttribute("aria-pressed", "true");
  await runCommand(page, "Slideshow");
  const dialog = page.getByRole("dialog", { name: "Slideshow" });
  await choose(dialog, "Show", "Random videos");
  await dialog.getByRole("textbox", { name: "New video every" }).fill("0.5");
  await dialog.getByRole("button", { name: "Start" }).click();
  await expect.poll(() => sharedMedia(page), { timeout: 15_000 }).toMatch(/^video:/);
  await exitFullscreen(page);
  await expect(source(page)).toHaveText("Camera");
  await expect(mirror).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("button", { name: "Switch camera" })).toBeEnabled();
});

test("the camera opens as in a mirror, changes to the other one, and gives a photo", async ({
  page,
}) => {
  await mockCameras(page);
  await openApp(page);
  /** Which color is on the left. */
  const left = () =>
    original(page).evaluate((canvas: HTMLCanvasElement) => {
      const [red, , blue] = canvas
        .getContext("2d")!
        .getImageData(canvas.width / 4, canvas.height / 2, 1, 1).data;
      return red > 200 ? "red" : blue > 200 ? "blue" : "none";
    });
  const log = () => page.evaluate(() => (window as unknown as { cameraLog: string[] }).cameraLog);

  await runCommand(page, "Use the camera");
  await expect(source(page)).toHaveText("Camera");
  await expect.poll(left).toBe("blue");
  const mirror = page.getByRole("button", { name: "Mirror the camera" });
  await expect(mirror).toHaveAttribute("aria-pressed", "true");
  await mirror.click();
  await expect.poll(left).toBe("red");

  await page.getByRole("button", { name: "Switch camera" }).click();
  // The first is off before the other starts, as phones ask for.
  await expect.poll(log).toEqual(["user", "user off", "environment"]);
  await expect(mirror).toHaveAttribute("aria-pressed", "false");
  await expect.poll(left).toBe("red");

  await page.getByRole("button", { name: "Take photo" }).click();
  await expect(source(page)).toHaveText("Photo");
  await expect.poll(log).toContain("environment off");
  await expect(mirror).toHaveCount(0);
  expect(await left()).toBe("red");
});

test("a computer goes from one webcam to the next, which do not say where they look", async ({
  page,
}) => {
  await page.addInitScript(() => {
    const asked: string[] = [];
    Object.assign(window, { asked });
    const cameras = ["desk", "monitor"];
    navigator.mediaDevices.enumerateDevices = async () =>
      cameras.map((deviceId) => ({ kind: "videoinput", deviceId })) as MediaDeviceInfo[];
    navigator.mediaDevices.getUserMedia = async (constraints) => {
      const { deviceId } = constraints!.video as { deviceId?: { exact: string } };
      const id = deviceId?.exact ?? cameras[0];
      asked.push(id);
      const canvas = document.createElement("canvas");
      const context = canvas.getContext("2d")!;
      const draw = () => {
        context.fillRect(0, 0, canvas.width, canvas.height);
        requestAnimationFrame(draw);
      };
      draw();
      const stream = canvas.captureStream(30);
      stream.getVideoTracks()[0].getSettings = () => ({ deviceId: id });
      return stream;
    };
  });
  await openApp(page);
  await runCommand(page, "Use the camera");
  const change = page.getByRole("button", { name: "Switch camera" });
  const asked = () => page.evaluate(() => (window as unknown as { asked: string[] }).asked);
  await change.click();
  await expect.poll(asked).toEqual(["desk", "monitor"]);
  await expect(source(page)).toHaveText("Camera");
  await expect(change).toBeEnabled();
  await change.click();
  await expect.poll(asked).toEqual(["desk", "monitor", "desk"]);
});

test("a camera that is refused says what to do, and leaves the picture", async ({ page }) => {
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      throw new DOMException("Permission denied", "NotAllowedError");
    };
  });
  await openApp(page);
  await runCommand(page, "Use the camera");
  await expect(page.getByText("Allow the camera for this page")).toBeVisible();
  await expect(source(page)).toHaveText("pepper.png");
});

test("startup accepts a local image, video or blank canvas, and explicit media wins", async ({
  page,
}) => {
  await page.goto("/");
  await expect(source(page)).toHaveText("akiyo.mp4");
  const settings = page.getByRole("dialog", { name: "Startup picture" });
  const select = async (path: string) => {
    await runCommand(page, "Startup picture");
    await settings.getByLabel("Startup image or video").setInputFiles("public/test-assets/" + path);
    await expect(settings.getByRole("status")).toContainText(path.split("/")[1]!);
  };
  await select("image/lenna.png");
  await expect(source(page)).toHaveText("akiyo.mp4");
  await settings.getByLabel("Startup image or video").setInputFiles({
    name: "broken.png",
    mimeType: "image/png",
    buffer: Buffer.from("not a picture"),
  });
  await expect(settings.getByRole("alert")).toBeVisible();
  await page.reload();
  await expect(source(page)).toHaveText("lenna.png");
  expect(sharedMedia(page)).toBeNull();
  await select("video/stefan_sif.mp4");
  await page.goto("/");
  await expect(source(page)).toHaveText("stefan_sif.mp4");
  await expectDrawn(result(page));
  await openApp(page);
  await expect(source(page)).toHaveText("pepper.png");
  await runCommand(page, "Startup picture");
  await settings.getByRole("button", { name: "Blank canvas" }).click();
  await expect(settings.getByRole("status")).toContainText("Blank canvas");
  await page.goto("/");
  await expect(source(page)).toHaveText("Canvas");
  await expect(original(page)).toHaveAttribute("width", "1080");
  await runCommand(page, "Startup picture");
  await settings.getByRole("button", { name: "Use sample" }).click();
  await expect(settings.getByRole("status")).toContainText("Sample video");
  await page.goto("/");
  await expect(source(page)).toHaveText("akiyo.mp4");
});
