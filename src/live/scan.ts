import { decode, detect, pattern, strengths } from "./calibration";
import { boundedSize } from "./mixFrames";
import { sameTarget, type Projector } from "./projector";
import { fitPlane } from "./projection";

const trouble =
  "No stable pattern. Point the camera at the whole projection, dim the lights and hold still.";
function nextFrame(video: HTMLVideoElement, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    let id = 0;
    const start = video.currentTime;
    const stop = () => {
      signal.removeEventListener("abort", cancel);
      if ("requestVideoFrameCallback" in HTMLVideoElement.prototype)
        video.cancelVideoFrameCallback(id);
      else cancelAnimationFrame(id);
      clearTimeout(timer);
    };
    const cancel = () => {
      stop();
      reject(new Error("Scan cancelled."));
    };
    const timer = setTimeout(() => {
      stop();
      reject(new Error(trouble));
    }, 3000);
    const done = () => {
      stop();
      resolve();
    };
    const check = () => {
      if (video.currentTime !== start) done();
      else id = requestAnimationFrame(check);
    };
    signal.addEventListener("abort", cancel);
    if ("requestVideoFrameCallback" in HTMLVideoElement.prototype)
      id = video.requestVideoFrameCallback(done);
    else check();
  });
}
function mono(c: CanvasRenderingContext2D) {
  const { width, height } = c.canvas;
  const rgba = c.getImageData(0, 0, width, height).data;
  const gray = new Uint8Array(width * height);
  for (let i = 0; i < gray.length; i++)
    gray[i] = (rgba[4 * i] + rgba[4 * i + 1] + rgba[4 * i + 2]) / 3;
  return gray;
}
const fraction = (a: number[], match: (v: number, i: number) => boolean) =>
  a.filter(match).length / a.length;
export function arrived(values: number[], previous: number[], full: boolean) {
  const changed = fraction(values, (v, i) => Math.sign(v - 0.48) !== Math.sign(previous[i] - 0.48));
  const on = fraction(values, (v) => v > 0.48);
  return changed > 0.14 && (full ? on > 0.8 : on > 0.12 && on < 0.86);
}
export async function scan(map: Projector, device: string, status: (text: string) => void) {
  const target = map.target;
  if (!target || map.scan) throw new Error("Open the projector window first.");
  const controller = (map.scan = new AbortController());
  const signal = controller.signal;
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  let stream: MediaStream | undefined;
  const stop = () => {
    stream?.getTracks().forEach((t) => t.stop());
    stream = undefined;
    video.srcObject = null;
    map.pattern = null;
    map.refresh();
  };
  signal.addEventListener("abort", stop);
  try {
    status("Waiting for camera access…");
    stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { ...(device && { deviceId: { exact: device } }), width: { ideal: 1280 } },
    });
    signal.throwIfAborted();
    video.srcObject = stream;
    let timeout = 0;
    try {
      await Promise.race([
        video.play(),
        new Promise<never>((_, reject) => {
          timeout = window.setTimeout(() => reject(new Error(trouble)), 8000);
        }),
      ]);
    } finally {
      clearTimeout(timeout);
    }
    signal.throwIfAborted();
    const photo = document.createElement("canvas");
    const scale = Math.min(1, 960 / Math.max(video.videoWidth, video.videoHeight));
    const w = (photo.width = Math.round(video.videoWidth * scale)),
      h = (photo.height = Math.round(video.videoHeight * scale));
    const ctx = photo.getContext("2d", { willReadFrequently: true })!;
    const plate = document.createElement("canvas");
    Object.assign(plate, boundedSize(target.width, target.height));
    let step = 0;
    async function capture(bit: number, accept: (image: Uint8Array) => boolean) {
      signal.throwIfAborted();
      if (!sameTarget(target, map.target)) throw new Error("Output moved. Scan again.");
      status("Reading pattern " + ++step + " of 11…");
      pattern(plate, bit);
      map.pattern = plate;
      map.refresh();
      const start = performance.now();
      let prior: Uint8Array | undefined;
      let stable = 0;
      while (performance.now() - start < 5500) {
        await nextFrame(video, signal);
        signal.throwIfAborted();
        if (!sameTarget(target, map.target)) throw new Error("Output moved. Scan again.");
        ctx.drawImage(video, 0, 0, w, h);
        const frame = mono(ctx);
        let changed = 0;
        if (prior)
          for (let i = 0; i < frame.length; i += 7)
            if (Math.abs(frame[i] - prior[i]) > 12) changed++;
        stable = prior && changed * 7 < frame.length * 0.012 ? stable + 1 : 0;
        prior = frame;
        // The minimum spacing limits pattern changes. Only a stable, changed
        // observation can advance a bit, including on laggy wireless cameras.
        if (stable >= 2 && performance.now() - start >= 400 && accept(frame)) return frame;
      }
      throw new Error(trouble);
    }
    // Track a late dark reference while waiting for the first dots.
    // A delayed camera can still show the previous live scene at first.
    let dark: Uint8Array = await capture(-2, () => true);
    const all = await capture(-1, (img) => {
      if (detect(dark, img, w, h).length >= 10) return true;
      let darker = 0;
      for (let j = 0; j < img.length; j += 31) darker += dark[j] - img[j];
      if (darker * 31 > img.length * 4) dark = img;
      return false;
    });
    const spots = detect(dark, all, w, h);
    const bits: number[][] = [];
    let previous = spots.map(() => 1);
    for (let i = 0; i < 8; i++) {
      const frame = await capture(i, (img) =>
        arrived(strengths(spots, img, w, h), previous, false),
      );
      previous = strengths(spots, frame, w, h);
      bits.push(previous);
    }
    const final = await capture(-1, (img) => arrived(strengths(spots, img, w, h), previous, true));
    const end = detect(dark, final, w, h);
    const aligned = spots.filter((s) =>
      end.some(
        (e) => Math.hypot((s.camera[0] - e.camera[0]) * w, (s.camera[1] - e.camera[1]) * h) < 2,
      ),
    );
    if (aligned.length < spots.length * 0.8)
      throw new Error("Camera moved. Fix it in place and scan again.");
    const pairs = decode(spots, bits);
    if (pairs.length < 10) throw new Error(trouble);
    let fit;
    try {
      fit = fitPlane(pairs, target);
    } catch {
      fit = null;
    }
    return { photo, pairs, fit, target };
  } finally {
    signal.removeEventListener("abort", stop);
    stop();
    map.scan = null;
  }
}
