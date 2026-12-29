import { USE_WORKER } from "@gyng/ditherer-filters/client";
import type { Pad } from "./looks";
import { Program, type Frame } from "./program";
import type { MediaBin } from "./media";
import type { Show, Result } from "./show";
import { type Output, usableFrame } from "./output";
import { boundedSize, fitInto } from "./mixFrames";
import { waitingInterval } from "./budget";
import { endpoint, faderAt, type Deck, type Motion, type Effect } from "./fader";

const surface = () => {
  const image = document.createElement("canvas");
  image.width = 0;
  return {
    image,
    nativeEditor: false,
    failed: false,
    last: -Infinity,
    interval: 0,
    warning: "",
    key: "",
    content: "",
    effect: undefined as Effect | undefined,
    fade: undefined as number | undefined,
  };
};

export class Decks {
  private programs: Partial<Record<Deck, Program>> = {};
  private sides = { A: surface(), B: surface() };
  private motion: Motion | null = null;
  private mixEffect: Effect | undefined;
  private changed = false;
  value = 0;
  driver: Result["driver"] = "person";
  constructor(
    private bin: MediaBin,
    private editor: () => Frame,
    private output: Output,
    private show: () => Show,
    private finish: (ids: number[], error?: string, cancelled?: boolean) => void,
    private presented: () => void,
    private editorKey: () => string,
  ) {
    this.get("A");
  }
  get dominant(): Deck {
    return this.value < 0.5 ? "A" : "B";
  }
  get waiting(): Deck {
    return this.value < 0.5 ? "B" : "A";
  }
  get queuedMix() {
    return this.show().queue.find((c) => c.request.action === "fader");
  }
  get cueBlock() {
    if (!endpoint(this.value) || this.motion) return "mixing";
    if (this.queuedMix) return "queued";
    if (this.output.projects(this.waiting)) return "projected";
    return null;
  }
  cueWaiting() {
    switch (this.cueBlock) {
      case "mixing":
        throw new Error("Finish the mix before cueing privately.");
      case "queued":
        throw new Error("Wait for the queued mix or cancel it before cueing privately.");
      case "projected":
        throw new Error(
          "Deck " +
            this.waiting +
            " is visible on a projector. Change its surface source in Setup first.",
        );
      default:
        return this.waiting;
    }
  }
  matches(deck: Deck, pad: Pad) {
    return this.ready(deck) && !!this.programs[deck]?.matches(pad);
  }
  get programsNow() {
    return Object.values(this.programs);
  }
  get warning() {
    return (
      this.sides[this.dominant].warning ||
      this.sides[this.waiting].warning ||
      this.output.transitionError
    );
  }
  get(deck: Deck) {
    return (this.programs[deck] ??= new Program(
      this.bin,
      this.editor,
      this.finish,
      (canvas, id, fade, effect, since) => {
        this.frame(
          deck,
          canvas,
          id === null ? this.editorKey() : "show-" + id,
          fade,
          effect,
          since,
        );
      },
      (note) => {
        this.sides[deck].warning = note;
      },
      deck,
      () => this.fail(deck),
    ));
  }
  private fail(deck: Deck) {
    this.sides[deck].failed = true;
    const other = deck === "A" ? "B" : "A";
    // Never expose a private preview as an emergency fallback. At an
    // endpoint the output already holds the last good picture.
    this.motion = null;
    if (!endpoint(this.value) && this.ready(other)) {
      this.value = other === "A" ? 0 : 1;
      this.changed = false;
      this.output.cut();
      this.send(other, 0);
    }
  }
  ready(deck: Deck) {
    return !!this.sides[deck].image.width && !this.sides[deck].failed;
  }
  picture(deck: Deck) {
    return this.sides[deck].image;
  }
  frame(
    deck: Deck,
    canvas: HTMLCanvasElement,
    key: string,
    fade: number | undefined,
    effect?: Effect,
    since?: number,
  ) {
    const side = this.sides[deck];
    side.failed = false;
    side.warning = "";
    const content = since === undefined ? key : "cue-" + since;
    if (side.content !== content) {
      side.content = content;
      side.effect = effect;
      side.fade = fade;
      if (effect) this.output.prepare(effect);
    }
    side.key = key;
    const image = side.image;
    const size = boundedSize(canvas.width, canvas.height);
    fitInto(image, canvas, size);
    side.nativeEditor =
      (size.width !== canvas.width || size.height !== canvas.height) &&
      canvas === this.editor().canvas;
    const end = endpoint(this.value);
    if (end === deck) this.send(deck, fade ?? this.show().transition, effect, canvas);
    else if (!end) this.changed = true;
    else this.output.deckChanged?.(deck);
  }
  private send(deck: Deck, transition: number, effect?: Effect, native?: HTMLCanvasElement) {
    const { image, key, nativeEditor } = this.sides[deck];
    // On return from a mix borrow the mounted full-size result. The bounded
    // copy remains available even during editor context loss.
    if (!native && nativeEditor) {
      const { canvas, steps } = this.editor();
      if (canvas?.width && canvas.height && usableFrame(steps)) native = canvas;
    }
    const state = this.show();
    this.output.frame(native ?? image, deck + key, {
      ...state,
      transition,
      ...(effect && { effect }),
    });
    this.presented();
  }
  follow(frame: Frame, key: string, now: number) {
    for (const deck of ["A", "B"] as const) {
      const program = this.programs[deck];
      if (
        program?.followsEditor &&
        (deck === "A" || this.sides.B.image.width > 0) &&
        !program.follow(frame, now) &&
        frame.canvas
      )
        this.frame(deck, frame.canvas, key, undefined);
    }
  }
  sample(beat: number) {
    if (!this.motion) return;
    const value = faderAt(this.motion, beat);
    if (value !== this.value) {
      this.value = value;
      this.changed = true;
    }
    if (value === this.motion.to) this.motion = null;
  }
  move(cue: Result) {
    const r = cue.request;
    if (r.action !== "fader") return;
    if (
      (r.value > 0 && !this.ready("B")) ||
      (r.value < 1 && !this.ready("A")) ||
      (r.value !== this.value && endpoint(this.value) && this.programs[this.waiting]?.busy)
    )
      throw new Error("Cue the destination deck and wait for its picture before mixing.");
    this.driver = cue.driver;
    // Keep the same shader when scrubbing past the midpoint and back.
    if (r.effect || endpoint(this.value))
      this.mixEffect = r.effect ?? this.sides[this.waiting].effect ?? this.show().effect;
    this.motion = {
      driver: cue.driver,
      from: this.value,
      to: r.value,
      start: cue.due,
      beats: r.beats ?? 0,
    };
    this.changed = true;
    if (endpoint(this.value)) this.output.cut();
    this.sample(cue.due);
  }
  paint(s: Show) {
    this.sample(s.beats);
    if (!this.changed && !this.output.retryMix) return;
    this.changed = false;
    const end = endpoint(this.value);
    if (end) {
      this.output.cut();
      this.send(end, 0);
      return;
    }
    this.output.mix(this.picture("A"), this.picture("B"), this.value, s, this.mixEffect);
    this.presented();
  }
  draw(s: Show) {
    const active = this.get(this.dominant);
    void active.draw(s);
    const waiting = this.programs[this.waiting];
    if (!waiting) return;
    const side = this.sides[this.waiting];
    const privateDeck =
      endpoint(this.value) !== null &&
      !(
        this.output.mapping?.active &&
        this.output.mapping.layers.some((s) => s.on && s.source === this.waiting)
      );
    if (privateDeck && waiting.inFlight) active.protect();
    side.interval = privateDeck
      ? !USE_WORKER || active.soloUntil > s.now
        ? Infinity
        : waitingInterval(active.cost, waiting.cost)
      : 0;
    if (
      !waiting.busy &&
      (side.failed || !Number.isFinite(side.interval) || s.now - side.last < side.interval)
    )
      return;
    side.last = s.now;
    void waiting.draw(s);
    if (privateDeck && waiting.inFlight) active.protect();
  }
  takeover(beat: number) {
    this.sample(beat);
    if (this.driver === "agent") {
      this.motion = null;
      this.driver = "person";
    }
    for (const p of this.programsNow) {
      p.cancelPreview();
      p.takeover(beat);
    }
  }
  get moving() {
    return !!this.motion;
  }
  auto() {
    const s = this.show();
    return {
      action: "fader" as const,
      value: this.waiting === "A" ? 0 : 1,
      beats: this.sides[this.waiting].fade ?? s.transition,
      when: "nextBeat" as const,
    };
  }
  state() {
    const summary = (deck: Deck) => {
      const side = this.sides[deck];
      return {
        ready: this.ready(deck) && !this.programs[deck]?.busy,
        ...this.programs[deck]?.summary,
        interval: Number.isFinite(side.interval) ? Math.round(side.interval) : "held",
        effect: side.effect?.type,
        transition: side.fade,
      };
    };
    return {
      value: this.value,
      onAir: endpoint(this.value) ?? "mix",
      driver: this.driver,
      move: this.motion,
      effect: this.mixEffect?.type,
      A: summary("A"),
      B: summary("B"),
    };
  }
  dispose() {
    for (const p of this.programsNow) p.dispose();
    for (const s of Object.values(this.sides)) s.image.width = 0;
  }
}
