import type { Layout } from "./projection";
import { Projector } from "./projector";
import { setPictureWindow } from "utils/pictureFrames";
import { fitInto, mixSize } from "./mixFrames";
import { TransitionRenderer } from "./transitions";
import type { Effect } from "./fader";
import type { Show } from "./show";

type Display = { availLeft: number; availTop: number; availWidth: number; availHeight: number };
type Displays = { currentScreen: Display; screens: Display[] };
export const targetScreen = ({ currentScreen, screens }: Displays) =>
  screens.find((s) => s !== currentScreen);
export const usableFrame = (steps?: { backend?: string }[] | null) =>
  !steps?.some((step) => step.backend?.startsWith("GL-unavailable"));
// Count both edges. Compare small regions independently so opposite changes
// cannot cancel out. A single moving object can still pass through.
export const flashWindow = (
  times: number[],
  now: number,
  before: ArrayLike<number>,
  after: ArrayLike<number>,
  limit: number,
) => {
  let changed = 0;
  for (let i = 0; i < before.length; i += 4) {
    if (
      Math.abs(before[i] - after[i]) >= 26 ||
      Math.abs(before[i + 1] - after[i + 1]) >= 26 ||
      Math.abs(before[i + 2] - after[i + 2]) >= 26
    )
      changed++;
  }
  if (!changed || changed * 4 < before.length * 0.75) return times;
  const recent = times.filter((at) => now - at < 1000);
  return recent.length < limit ? [...recent, now] : null;
};

const manualPlacement = "Move the window to the projector by hand.";

const canvas = () => {
  const image = document.createElement("canvas");
  image.width = 0;
  return image;
};
const draw = (to: HTMLCanvasElement, from: HTMLCanvasElement) => {
  if (to.width !== from.width) to.width = from.width;
  if (to.height !== from.height) to.height = from.height;
  const ctx = to.getContext("2d")!;
  ctx.fillStyle = "black";
  ctx.fillRect(0, 0, to.width, to.height);
  ctx.drawImage(from, 0, 0);
  return ctx;
};

export const thumbnail = (from: HTMLCanvasElement) => {
  if (!from.width) return null;
  const thumb = canvas();
  const scale = 160 / Math.max(from.width, from.height);
  thumb.width = Math.max(1, Math.round(from.width * scale));
  thumb.height = Math.max(1, Math.round(from.height * scale));
  thumb.getContext("2d")!.drawImage(from, 0, 0, thumb.width, thumb.height);
  return thumb.toDataURL("image/jpeg", 0.75);
};

/** Retain only finished pixels. Never read the editor DOM or run the filters again. */
export class Output {
  readonly picture = canvas();
  private mapper: Projector | null = null;
  private beforeScan: HTMLCanvasElement | null = null;
  private mappedSafe: { layout: Layout; image: HTMLCanvasElement } | null = null;
  private frozen: HTMLCanvasElement | null = null;
  deck?: (deck: "A" | "B") => HTMLCanvasElement;
  get projection() {
    return (this.mapper ??= new Projector(
      () => {
        const w = this.popup;
        if (!w || w.closed || !this.target) return null;
        const screen = w.screen as Screen & {
          availLeft?: number;
          availTop?: number;
          label?: string;
        };
        const scale = w.devicePixelRatio || 1;
        return {
          width: Math.round(w.innerWidth * scale),
          height: Math.round(w.innerHeight * scale),
          display: [
            screen.label ?? "",
            screen.width,
            screen.height,
            screen.availLeft ?? w.screenX,
            screen.availTop ?? w.screenY,
            scale,
          ].join("/"),
        };
      },
      () => {
        this.dirty = true;
      },
    ));
  }
  get projected() {
    return this.target ?? this.picture;
  }
  get mapping() {
    return this.mapper;
  }
  projects(deck: "A" | "B") {
    return !!this.mapper?.active && this.mapper.layers.some((s) => s.on && s.source === deck);
  }
  deckChanged(deck: "A" | "B") {
    if (this.projects(deck)) this.dirty = true;
  }

  private latest = canvas();
  private safe = canvas();
  private held = canvas();
  private from = canvas();
  private next = canvas();
  private matte = canvas();
  private sample = canvas();
  private samples = new Uint8ClampedArray(0);
  private flashes: number[] = [];
  private gpu: TransitionRenderer | null = null;
  private rendering = false;
  retryMix = false;
  private generation = 0;
  private failedEffect: Effect | null = null;
  transitionError = "";
  get textures() {
    return (this.gpu?.textures ?? 0) + (this.mapper?.textures ?? 0);
  }
  private fade: { start: number; duration: number; effect?: Effect | undefined } | null = null;
  private dirty = false;
  private look: string | null = null;
  private last: Show | null = null;
  private target: HTMLCanvasElement | null = null;
  private popup: Window | null = null;
  private cleanup: (() => void) | null = null;
  note = "";
  get needsPlacement() {
    return this.note === manualPlacement;
  }
  limit = 3;
  get ready() {
    return Boolean(this.safe.width);
  }
  get where() {
    return this.popup ? "window" : this.target ? "here" : "preview";
  }
  get drivenByOutput() {
    return Boolean(this.popup?.requestAnimationFrame && !this.popup.document.hidden);
  }
  get fullscreen() {
    return Boolean(this.target?.ownerDocument.fullscreenElement);
  }
  get limited() {
    return this.dirty && !this.fade;
  }

  frame(image: HTMLCanvasElement, look: string, s: Show) {
    if (!image.width || !image.height) return;
    draw(this.latest, image);
    if (!this.ready) draw(this.safe, this.latest);
    if (!s.freeze && !s.safe && !s.blackout) {
      if (this.look !== null && this.look !== look) this.transition(s);
      this.dirty = true;
    }
    this.look = look;
    this.paint(s);
  }
  private transition(s: Show) {
    this.generation++;
    this.fade = null;
    if (
      !this.picture.width ||
      !s.transition ||
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
    )
      return;
    draw(this.from, this.picture);
    this.fade = { effect: s.effect, start: s.now, duration: (s.transition * 60000) / s.bpm };
  }
  private prepared: Effect | undefined;
  prepare(effect: Effect) {
    if (this.prepared === effect || this.rendering || this.fade || this.look === "mix") return;
    this.prepared = effect;
    const sample = canvas();
    sample.width = sample.height = 16;
    this.effect(sample, sample, 0.5, effect, () => {});
  }
  // One outstanding worker frame. Cuts, new looks and emergency changes
  // invalidate its ticket even if the old worker replies after the change.
  private effect(
    a: HTMLCanvasElement,
    b: HTMLCanvasElement,
    t: number,
    effect: Effect | undefined,
    done: (image: HTMLCanvasElement) => void,
  ) {
    if (!effect || effect === this.failedEffect || t <= 0 || t >= 1) return false;
    if (this.rendering) {
      if (this.look === "mix" && !this.fade) this.retryMix = true;
      return true;
    }
    this.rendering = true;
    const token = this.generation;
    const gpu = (this.gpu ??= new TransitionRenderer());
    void gpu
      .render(a, b, t, effect, this.screenSize())
      .then((image) => {
        if (token !== this.generation) return;
        this.transitionError = "";
        this.failedEffect = null;
        done(image);
      })
      .catch((error: unknown) => {
        if (token !== this.generation) return;
        this.failedEffect = effect;
        if (this.look === "mix" && !this.fade) this.retryMix = true;
        this.transitionError = String(error) + " · Using fade";
      })
      .finally(() => {
        this.rendering = false;
      });
    return true;
  }
  private screenSize() {
    return this.target
      ? { width: this.target.clientWidth, height: this.target.clientHeight }
      : undefined;
  }
  private blend(to: HTMLCanvasElement, a: HTMLCanvasElement, b: HTMLCanvasElement, t: number) {
    if (t <= 0 || t >= 1) {
      draw(to, t <= 0 ? a : b);
      return;
    }
    const size = mixSize(a, b, this.screenSize());
    const ctx = fitInto(to, a, size);
    // Fade the bars too, otherwise the old picture shows through them.
    const front = b.width === size.width && b.height === size.height ? b : this.matte;
    if (front !== b) fitInto(front, b, size);
    ctx.globalAlpha = t;
    ctx.drawImage(front, 0, 0);
    ctx.globalAlpha = 1;
  }
  mix(a: HTMLCanvasElement, b: HTMLCanvasElement, value: number, s: Show, effect?: Effect) {
    this.retryMix = false;
    this.fade = null;
    this.look = "mix";
    const publish = (image: HTMLCanvasElement) => {
      const state = this.last ?? s;
      this.frame(image, "mix", state);
    };
    if (this.effect(a, b, value, effect, publish)) return;
    this.blend(this.from, a, b, value);
    this.frame(this.from, "mix", s);
  }
  cut() {
    this.retryMix = false;
    this.generation++;
    this.fade = null;
    this.look = null;
  }
  paint(s: Show) {
    if (this.popup?.closed) this.close();
    this.mapper?.checkScreen();
    const before = this.last;
    if (this.mapper?.scan && (s.blackout || s.freeze || s.safe)) this.mapper.scan.abort();
    if (s.freeze && !before?.freeze && this.mapper?.active && this.target && !before?.blackout) {
      this.frozen = canvas();
      draw(this.frozen, this.beforeScan ?? this.target);
    }
    if (!s.freeze) this.frozen = null;
    const map = this.mapper;
    if (this.mappedSafe && (!map?.active || map.layout !== this.mappedSafe.layout))
      this.mappedSafe = null;
    if (s.remember && s.remember !== before?.remember && this.latest.width) {
      draw(this.safe, this.latest);
      this.mappedSafe = null;
      if (
        map?.active &&
        map.layout &&
        this.target &&
        !before?.blackout &&
        !map.guides &&
        !map.pattern
      ) {
        const image = canvas();
        draw(image, this.target);
        this.mappedSafe = { layout: map.layout, image };
      }
    }
    if (s.freeze && !before?.freeze && this.picture.width)
      draw(this.held, before?.blackout ? (s.safe ? this.safe : this.latest) : this.picture);
    if (
      !before ||
      before.freeze !== s.freeze ||
      before.blackout !== s.blackout ||
      before.safe !== s.safe ||
      before.remember !== s.remember
    ) {
      this.dirty = true;
      this.generation++;
      if (this.look === "mix") this.retryMix = true;
      this.fade = null;
      if (before?.safe && !s.safe && !s.blackout) this.transition(s);
    }
    this.last = s;
    if (!this.dirty && !this.fade) return;
    const source = s.freeze && this.held.width ? this.held : s.safe ? this.safe : this.latest;
    if (!source.width) return;
    if (s.blackout) draw(this.next, source).fillRect(0, 0, source.width, source.height);
    else if (this.fade) {
      const fraction = (s.now - this.fade.start) / this.fade.duration;
      if (fraction >= 1) {
        this.generation++;
        this.fade = null;
        draw(this.next, source);
      } else if (
        this.effect(this.from, this.latest, fraction, this.fade.effect, (image) => {
          draw(this.next, image);
          this.commit(this.last ?? s, false);
        })
      )
        return;
      else this.blend(this.next, this.from, source, fraction);
    } else draw(this.next, source);
    this.commit(
      s,
      Boolean(
        s.emergency && before?.emergency !== s.emergency && (s.blackout || s.safe || s.freeze),
      ),
    );
  }
  private commit(s: Show, emergency: boolean) {
    if (!this.sample.width) this.sample.width = this.sample.height = 8;
    const probe = this.sample.getContext("2d", { willReadFrequently: true })!;
    probe.imageSmoothingQuality = "high";
    let projected = this.next;
    const map = this.mapper;
    if (map && !s.blackout) {
      if (s.freeze && this.frozen) projected = this.frozen;
      else if (s.safe && this.mappedSafe) projected = this.mappedSafe.image;
      else if (map.pattern && !s.freeze && !s.safe) {
        if (!this.beforeScan && this.target) {
          this.beforeScan = canvas();
          draw(this.beforeScan, this.target);
        }
        projected = map.pattern;
      } else if (map.active) {
        const deck = (key: "A" | "B") =>
          s.safe || s.freeze ? this.next : (this.deck?.(key) ?? this.next);
        try {
          projected = map.render(
            { program: this.next, A: deck("A"), B: deck("B") },
            s.safe || s.freeze,
          );
        } catch (error) {
          map.error = error instanceof Error ? error.message : "Projection unavailable.";
          if (this.beforeScan) projected = this.beforeScan;
          else if (!s.safe && !s.freeze) {
            this.dirty = true;
            return;
          }
        }
      }
    }
    probe.drawImage(projected, 0, 0, 8, 8);
    const samples = probe.getImageData(0, 0, 8, 8).data;
    const flashes = flashWindow(this.flashes, s.now, this.samples, samples, this.limit);
    // A person can always stop a strobe. Keep the limiter armed on return.

    this.dirty = !flashes && !emergency;
    if (this.dirty) return;
    if (!map?.pattern) this.beforeScan = null;
    this.samples = samples;
    this.flashes = flashes ?? [...this.flashes.slice(1), s.now];
    draw(this.picture, this.next);
    if (this.target) draw(this.target, projected === this.next ? this.picture : projected);
  }

  open(here: boolean, forward: (e: KeyboardEvent) => void) {
    this.close();
    this.note = "";
    const popup = here ? null : window.open("", "_blank", "popup,width=960,height=540");
    if (!here && !popup) {
      this.note = "Pop-ups are blocked. Allow one or use this screen.";
      return;
    }
    this.popup = popup;
    const doc = popup?.document ?? document;
    if (popup) {
      doc.title = "Ditherer";
      doc.documentElement.style.cssText = "background:black;cursor:none;overflow:hidden";
      doc.body.style.margin = "0";
    }
    const surface = doc.createElement("canvas");
    surface.style.cssText =
      "position:fixed;inset:0;width:100vw;height:100vh;height:100dvh;object-fit:contain;background:black;cursor:none;outline:none;z-index:2147483647;touch-action:none";
    // Keep focus, keyboard navigation and assistive technology off the covered editor.
    const editor = popup ? null : document.getElementById("root");
    const inert = editor?.inert;
    if (editor) editor.inert = true;
    surface.tabIndex = -1;
    this.target = surface;
    doc.body.append(surface);
    if (this.picture.width) draw(surface, this.picture);
    const close = () => this.close();
    const prevent = (e: Event) => e.preventDefault();
    const fullscreen = () => {
      if (!popup) return close();
      void this.requestFullscreen();
    };
    const onKey = (event: KeyboardEvent) => {
      if (!popup && event.key === "Escape") return close();
      if (popup) forward(event);
      else if (event.key === "Tab") event.preventDefault();
    };
    surface.addEventListener("click", fullscreen);
    surface.addEventListener("contextmenu", prevent);
    surface.addEventListener("dragover", prevent);
    surface.addEventListener("drop", prevent);
    doc.addEventListener("keydown", onKey);
    popup?.addEventListener("pagehide", close);
    const handoff = () => setPictureWindow(this.drivenByOutput ? popup : null);
    if (popup) doc.addEventListener("visibilitychange", handoff);
    surface.focus();
    this.cleanup = () => {
      if (popup) {
        doc.removeEventListener("visibilitychange", handoff);
        setPictureWindow(null);
      }
      doc.removeEventListener("keydown", onKey);
      popup?.removeEventListener("pagehide", close);
      surface.removeEventListener("click", fullscreen);
      surface.removeEventListener("contextmenu", prevent);
      surface.removeEventListener("dragover", prevent);
      surface.removeEventListener("drop", prevent);
      surface.remove();
      surface.width = 0;
      if (editor) editor.inert = Boolean(inert);
    };
    if (!popup) return;
    handoff();
    const screens = window as Window & { getScreenDetails?: () => Promise<Displays> };
    if (
      !(window.screen as Screen & { isExtended?: boolean }).isExtended ||
      !screens.getScreenDetails
    ) {
      this.note = manualPlacement;
      return;
    }
    void screens
      .getScreenDetails()
      .then((details) => {
        if (this.popup !== popup || popup.closed) return;
        const other = targetScreen(details);
        if (!other) {
          this.note = manualPlacement;
          return;
        }
        popup.moveTo(other.availLeft, other.availTop);
        popup.resizeTo(other.availWidth, other.availHeight);
      })
      .catch(() => {
        if (this.popup === popup) this.note = manualPlacement;
      });
  }

  async requestFullscreen() {
    const surface = this.target;
    if (!surface || this.fullscreen) return;
    try {
      await surface.requestFullscreen();
    } catch {
      if (this.target === surface)
        this.note = "Fullscreen unavailable. Maximize the output window.";
    }
  }

  close() {
    this.beforeScan = null;
    this.mappedSafe = null;
    this.mapper?.detach();
    this.frozen = null;
    const popup = this.popup;
    this.popup = null;
    this.target = null;
    this.note = "";
    this.cleanup?.();
    this.cleanup = null;
    if (popup && !popup.closed) popup.close();
  }
  dispose() {
    this.cut();
    this.gpu?.dispose();
    this.gpu = null;
    this.close();
    this.mapper?.dispose();
    this.mapper = null;
    for (const image of [
      this.picture,
      this.safe,
      this.latest,
      this.from,
      this.held,
      this.next,
      this.matte,
      this.sample,
    ])
      image.width = 0;
  }
}
