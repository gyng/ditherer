import { watchVideoFrames } from "utils/videoTiming";
import { TEST_IMAGE_ASSETS, TEST_VIDEO_ASSETS, basename } from "components/App/bundledMedia";
import { readDrawing } from "utils/drawings";
import { captureScreen, openCamera } from "utils/liveVideo";
import { thumbnail } from "./output";

export type Clip = { in?: number; out?: number; loop?: boolean; speed?: number; start?: number };
export function clipRange(clip: Clip, duration: number) {
  const { in: begin = 0, out = duration, loop = true, start = begin, speed = 1 } = clip;
  if (
    ![begin, out, start, speed].every(Number.isFinite) ||
    typeof loop !== "boolean" ||
    !(0 <= begin && begin <= start && start < out && out <= duration && speed >= 0.25 && speed <= 4)
  )
    throw new Error("Use 0 ≤ in ≤ start < out ≤ duration, loop true/false and speed 0.25 to 4.");
  return { begin, out, loop, start, speed };
}

export const MAX_BYTES = 64 * 1024 * 1024;
const PIXELS = 4096 * 2160;
const slots = 3;
export const mediaURL = (value: unknown) => {
  if (
    typeof value !== "string" ||
    value.length > MAX_BYTES * 1.4 ||
    !/^(https?:\/\/|data:(image|video)\/[-+.\w]+[;,])/i.test(value)
  )
    throw new Error("Use an HTTP(S) or image/video data URL.");
  const url = new URL(value);
  if (url.username || url.password) throw new Error("Do not include credentials");
  return value;
};
export async function download(value: unknown, signal: AbortSignal, personal = false) {
  const response = await fetch(mediaURL(value), {
    signal,
    credentials: "omit",
    referrerPolicy: "no-referrer",
  });
  const type = response.headers.get("Content-Type")?.split(";")[0] ?? "";
  if (!response.ok || !response.body || !/^(image|video)\//i.test(type))
    throw new Error("Expected an image or video. Check URL and CORS.");
  // For personal clips let the browser back the blob with disk storage.
  // Agent downloads must stop at the byte limit even without Content-Length.
  if (personal) return response.blob();
  const reader = response.body.getReader();
  const chunks: BlobPart[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BYTES) {
      await reader.cancel();
      throw new Error("Media exceeds 64 MiB");
    }
    chunks.push(value as BlobPart);
  }
  return new Blob(chunks, { type });
}

export type Addition = { id: string; name: string; blob: Blob; agent?: boolean };
export type ProjectPictures = () => Promise<{ pictures: { id: string; name: string }[] } | null>;
type Item = {
  id: string;
  name: string;
  url?: string;
  blob?: Blob;
  agent?: boolean;
  project?: string;
  stream?: MediaStream;
};
type Picture = HTMLImageElement | HTMLVideoElement;
type Slot = {
  id: string;
  start: number;
  abort: AbortController;
  url?: string;
  picture?: Picture;
  ready?: {
    width: number;
    height: number;
    duration: number | null;
    thumbnail: string | null;
    bytes: number;
  };
  loading?: Promise<void>;
  readyAt?: number;
  agent?: boolean;
};
export type Playing = { slot: Slot; range: ReturnType<typeof clipRange> | null; ended: boolean };
const release = (slot: Slot) => {
  slot.abort.abort();
  const image = slot.picture;
  if (image instanceof HTMLVideoElement) {
    image.pause();
    image.srcObject = null;
    image.removeAttribute("src");
    image.load();
  } else image?.removeAttribute("src");
  if (slot.url) URL.revokeObjectURL(slot.url);
};

const waitFor = (image: Picture, event: string, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const cleanup = () => {
      image.removeEventListener(event, done);
      image.removeEventListener("error", failed);
      signal.removeEventListener("abort", failed);
    };
    const failed = () => {
      cleanup();
      reject(
        new Error(signal.aborted ? "Load cancelled or timed out" : "Could not decode this media"),
      );
    };
    const done = () => {
      cleanup();
      resolve();
    };
    image.addEventListener(event, done);
    image.addEventListener("error", failed);
    signal.addEventListener("abort", failed);
    if (signal.aborted) failed();
  });

async function decode(slot: Slot, item: Item) {
  const signal = slot.abort.signal;
  let blob = item.blob;
  if (item.url) blob = await download(new URL(item.url, location.href).href, signal);
  if (item.project) blob = (await readDrawing(item.project))?.source;
  signal.throwIfAborted();
  if (!item.stream && !blob) throw new Error("Missing media");
  const video =
    item.stream || blob?.type.startsWith("video/") ? document.createElement("video") : null;
  const image = video ?? new Image();
  slot.picture = image;
  if (video) {
    signal.addEventListener("abort", watchVideoFrames(video), { once: true });
    video.playsInline = true;
    video.preload = "auto";
    video.muted = true;
  }
  if (item.stream && video) {
    video.srcObject = item.stream;
    await video.play();
  } else {
    slot.url = URL.createObjectURL(blob!);
    image.src = slot.url;
  }
  if (!video || video.readyState < 2) await waitFor(image, video ? "loadeddata" : "load", signal);
  const width = video?.videoWidth ?? image.width,
    height = video?.videoHeight ?? image.height;
  if (!width || !height || width * height > PIXELS)
    throw new Error("Empty or over 8.85 megapixels");
  const duration = video && !item.stream ? video.duration : null;
  if (duration !== null) clipRange({ start: slot.start }, duration);
  if (slot.start) {
    if (!video || item.stream) throw new Error("Only clips can seek");
    video.currentTime = slot.start;
    await waitFor(video, "seeked", signal);
  }
  signal.throwIfAborted();
  const small = document.createElement("canvas");
  small.width = Math.max(1, Math.round((160 * width) / Math.max(width, height)));
  small.height = Math.max(1, Math.round((160 * height) / Math.max(width, height)));
  small.getContext("2d")!.drawImage(image, 0, 0, small.width, small.height);
  slot.readyAt = performance.now();
  slot.ready = { width, height, bytes: blob?.size ?? 0, duration, thumbnail: thumbnail(small) };
}

export class MediaBin {
  private items: Item[] = [...TEST_IMAGE_ASSETS, ...TEST_VIDEO_ASSETS].map((url) => ({
    id: "test:" + basename(url),
    name: basename(url),
    url,
  }));
  private cache: Slot[] = [];
  private errors = new Map<string, string>();
  private closed = false;
  private fetching: { controller: AbortController; agent: boolean } | null = null;
  private adding = false;

  readonly decks = {
    A: { playing: null as Playing | null, candidate: null as Playing | null },
    B: { playing: null as Playing | null, candidate: null as Playing | null },
  };
  get playing() {
    return this.decks.A.playing ?? this.decks.B.playing;
  }
  get candidate() {
    return this.decks.A.candidate ?? this.decks.B.candidate;
  }
  private active(slot: Slot) {
    return Object.values(this.decks).some((d) => d.playing?.slot === slot);
  }
  private pinned(slot: Slot) {
    return this.active(slot) || Object.values(this.decks).some((d) => d.candidate?.slot === slot);
  }
  readonly slotLimit = slots;
  get slotsUsed() {
    return this.cache.length;
  }
  get decoders() {
    return this.cache.filter((s) => s.picture instanceof HTMLVideoElement).length;
  }
  get additions() {
    return this.items.filter((x): x is Addition => Boolean(x.blob));
  }
  list(pictures = false, start?: number) {
    return this.items.map(({ id, name, blob, stream, agent }) => {
      const slot =
        this.cache.find(
          (s) => s.id === id && (start === undefined || s.start === start) && !this.active(s),
        ) ?? this.cache.find((s) => s.id === id);
      const { thumbnail, ...details } = slot?.ready ?? {};
      const error =
        stream && !stream.active
          ? "Capture ended. Remove it and open it again."
          : this.errors.get(id);
      return {
        id,
        name,
        temporary: Boolean(agent),
        bytes: blob?.size,
        ...details,
        ...(pictures ? { thumbnail } : {}),
        start: slot?.start,
        state: error
          ? "failed"
          : slot?.ready
            ? this.active(slot) && slot.ready.duration !== null
              ? "playing"
              : "ready"
            : slot
              ? "loading"
              : "idle",
        error,
      };
    });
  }
  async refresh(project: ProjectPictures, signal?: AbortSignal) {
    const data = await project();
    signal?.throwIfAborted();
    if (this.closed) return;
    for (const item of this.items)
      if (item.project && !data?.pictures.some((p) => p.id === item.project)) {
        this.errors.delete(item.id);
        for (const slot of this.cache.slice())
          if (slot.id === item.id && !this.pinned(slot)) this.evict(slot);
      }
    this.items = this.items.filter((i) => !i.project);
    for (const p of data?.pictures ?? [])
      this.items.push({ id: "project:" + p.id, name: p.name, project: p.id });
  }
  require(id: string) {
    const item = this.items.find((i) => i.id === id);
    if (!item)
      throw new Error(
        id === "camera" || id === "screen"
          ? "Ask the person to open " + id + " in Live first."
          : "Unknown media. List the bin first.",
      );
    return item;
  }
  async capture(id: "screen" | "camera") {
    if (this.items.some((i) => i.id === id)) throw new Error("Already open");
    const opened = id === "screen" ? await captureScreen() : await openCamera("user");
    if (!opened) throw new Error("Sharing cancelled. Use a file.");
    const { stream } = opened;
    if (this.closed || this.items.some((i) => i.id === id)) {
      stream.getTracks().forEach((t) => t.stop());
      return;
    }
    stream.getAudioTracks().forEach((t) => t.stop());
    this.items.push({ id, name: opened.name, stream });
    try {
      await this.preload(id);
    } catch (error) {
      if (!this.closed && this.items.some((i) => i.id === id)) this.remove(id);
      throw error;
    }
  }
  replace(additions: Addition[]) {
    const agents = additions.filter((i) => i.agent);
    if (agents.length > 32 || agents.reduce((n, a) => n + a.blob.size, 0) > MAX_BYTES)
      throw new Error("Agent limit is 32 files and 64 MiB");
    for (const item of this.additions) if (!additions.includes(item)) this.remove(item.id);
    this.items = [...this.items.filter((i) => !i.blob), ...additions];
  }
  async add(source: Blob | string, name: string, driver: "person" | "agent" = "person") {
    if (this.adding) throw new Error("Wait for the current addition");
    this.adding = true;
    const controller = new AbortController();
    this.fetching = { controller, agent: driver === "agent" };
    const timer = setTimeout(() => controller.abort(), driver === "agent" ? 20000 : 120000);
    try {
      const blob =
        typeof source === "string"
          ? await download(source, controller.signal, driver === "person")
          : source;
      controller.signal.throwIfAborted();
      if (!blob.size || !/^(image|video)\//.test(blob.type))
        throw new Error("Choose an image or video");
      if (driver === "person" && navigator.storage?.estimate) {
        const estimate = await navigator.storage.estimate().catch(() => null);
        controller.signal.throwIfAborted();
        if (
          estimate?.quota !== undefined &&
          estimate.usage !== undefined &&
          blob.size > estimate.quota - estimate.usage
        )
          throw new Error(
            "Not enough device storage for " + name + ". Free space or choose a smaller file.",
          );
      }
      const id = "file:" + crypto.randomUUID();
      this.replace([
        ...this.additions,
        { id, name: name.slice(0, 128), blob, ...(driver === "agent" ? { agent: true } : {}) },
      ]);
      return id;
    } finally {
      clearTimeout(timer);
      this.adding = false;
      this.fetching = null;
    }
  }
  remove(id: string) {
    const item = this.require(id);
    if (!item.blob && !item.stream) throw new Error("Only added media can be removed");
    if (this.cache.some((s) => s.id === id && this.pinned(s)))
      throw new Error("Switch away from this media first");
    item.stream?.getTracks().forEach((t) => t.stop());
    for (const slot of this.cache.slice()) if (slot.id === id) this.evict(slot);
    this.items = this.items.filter((i) => i !== item);
    this.errors.delete(id);
  }
  private evict(slot: Slot) {
    this.cache = this.cache.filter((s) => s !== slot);
    release(slot);
  }
  private prepared(id: string, start: number) {
    return this.cache.find(
      (s) => s.id === id && s.start === start && (s.ready?.duration === null || !this.pinned(s)),
    );
  }
  async preload(id: string, start = 0, agent = false) {
    const item = this.require(id);
    if (item.stream && start) throw new Error("Live captures cannot seek");
    const existing = this.prepared(id, start);
    if (existing) {
      if (!agent) existing.agent = false;
      return existing.loading;
    }
    if (this.closed) throw new Error("Show ended");
    if (this.cache.length >= slots) {
      const oldest = this.cache.find(
        (s) => !this.pinned(s) && !(s.picture instanceof HTMLVideoElement && s.picture.srcObject),
      );
      if (!oldest) throw new Error("All decoders busy. Close a capture first.");
      this.evict(oldest);
    }
    const slot: Slot = { id, start, agent, abort: new AbortController() };
    this.cache.push(slot);
    this.errors.delete(id);
    const timeout = setTimeout(() => slot.abort.abort(), 20000);
    // IDB reads and a capture's play() may never resolve, even on abort.
    // Release the slot (and the capture) without waiting on the browser.
    const { signal } = slot.abort;
    let cancel: () => void;
    slot.loading = new Promise<void>((resolve, reject) => {
      cancel = () => reject(new Error("Load cancelled or timed out"));
      signal.addEventListener("abort", cancel);
      decode(slot, item).then(resolve, reject);
    })
      .catch((error) => {
        if (this.cache.includes(slot)) {
          this.evict(slot);
          this.errors.set(id, String(error));
        }
        throw error;
      })
      .finally(() => {
        signal.removeEventListener("abort", cancel);
        clearTimeout(timeout);
      });
    return slot.loading;
  }
  validate(id: string, clip: Clip) {
    const item = this.require(id);
    const ready = this.cache.find((slot) => slot.id === id && slot.ready)?.ready;
    if (ready?.duration != null) clipRange(clip, ready.duration);
    if (
      (ready?.duration === null || item.stream || item.blob?.type.startsWith("image/")) &&
      [clip.in, clip.out, clip.start, clip.speed, clip.loop].some((x) => x !== undefined)
    )
      throw new Error("Playback settings need a video file");
  }
  take(id: string, clip: Clip, deadline = Infinity): Playing {
    this.require(id);
    const slot = this.prepared(id, clip.start ?? clip.in ?? 0);
    if (
      !slot?.ready ||
      slot.readyAt! > deadline ||
      (slot.picture instanceof HTMLVideoElement &&
        (slot.picture.seeking || slot.picture.readyState < 2))
    )
      throw new Error(
        this.errors.get(id) ?? "Media late. Preload at the requested start position before cueing.",
      );
    const { duration } = slot.ready;
    if (
      duration === null &&
      [clip.in, clip.out, clip.start, clip.speed, clip.loop].some((x) => x !== undefined)
    )
      throw new Error("Playback settings need a video file");
    const range = duration === null ? null : clipRange(clip, duration);
    return { slot, range, ended: false };
  }
  commit(media: Playing | null, deck: "A" | "B" = "A") {
    const last = this.decks[deck].playing;
    this.decks[deck].playing = media;
    if (last === media) return;
    this.retire(last);
    // Leave queued clips alone. Use a spare slot for a second hit on the same pad.
    if (media?.range && this.cache.length < slots) {
      void this.preload(media.slot.id, media.range.start).catch(() => {
        /* the bin reports failures */
      });
    }
  }
  // A stopped decoder no longer represents its original preload position.
  retire(media: Playing | null) {
    if (!media?.range) return;
    const { slot } = media;
    const video = slot.picture as HTMLVideoElement;
    video.pause();
    if (!this.cache.includes(slot)) return;
    if (this.cache.some((s) => s !== slot && s.id === slot.id && s.start === slot.start)) {
      this.evict(slot);
      return;
    }
    const ready = slot.ready!;
    delete slot.ready;
    const timer = setTimeout(() => slot.abort.abort(), 20000);
    video.currentTime = slot.start;
    slot.loading = waitFor(video, "seeked", slot.abort.signal)
      .then(() => {
        slot.readyAt = performance.now();
        slot.ready = ready;
      })
      .catch(() => {
        if (this.cache.includes(slot)) this.evict(slot);
      })
      .finally(() => clearTimeout(timer));
  }
  cancelAgentDownloads() {
    if (this.fetching?.agent) this.fetching.controller.abort();
    for (const slot of this.cache.slice()) {
      if (slot.agent && !slot.ready && !this.pinned(slot)) this.evict(slot);
    }
  }
  dispose() {
    this.closed = true;
    this.fetching?.controller.abort();
    for (const d of Object.values(this.decks)) d.playing = d.candidate = null;
    for (const slot of this.cache.slice()) this.evict(slot);
    for (const i of this.items) i.stream?.getTracks().forEach((t) => t.stop());
    this.items = [];
  }
}
