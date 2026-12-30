import { frameTiming } from "utils/videoTiming";
import type { Deck, Effect } from "./fader";
import { requireReview } from "utils/codeReview";
import { stableStringify } from "components/ChainList/presets";
import { isSlowFilter } from "utils/slowFilterRegistry";
import { filterBudgetMs, trialBudget, bypass, measure, type Load } from "./budget";
import { areasOf, onResult, drawLayers, type Layer } from "utils/layers";
import { mixAt, optionsAt } from "utils/keyframes";
import { changeMapping, editMix, listMappings } from "./mappings";
import { withoutOff } from "@gyng/ditherer-filters";
import type { ChainEntry, StepTime as Timing } from "reducers/filters";
import { budgetTime } from "utils/frameTiming";
import { applyAudioModulationToOptions } from "utils/autoViz";
import { getActiveAudioVizSnapshot } from "utils/audioVizBridge";
import { serializeOptions } from "utils/serializeOptions";
import { liveRenderer, stagePreviewHistory, type PreviewHistory } from "utils/renderPreview";
import {
  stopAgentRamps,
  supersedes,
  atBeat,
  cueLook,
  editorLook,
  parameter,
  type Look,
  type Pad,
  type Visual,
  withIds,
} from "./looks";
import { MediaBin, type Playing } from "./media";
import { thumbnail, usableFrame } from "./output";
import { position, type Show, type Request, type Result } from "./show";

export type Frame = {
  canvas: HTMLCanvasElement | null;
  source: unknown;
  steps: Timing[] | null;
  input?: HTMLCanvasElement | null;
  chain?: ChainEntry[];
  layers?: Layer[];
  time?: number | null;
};
type Renderer = ReturnType<typeof liveRenderer>;
type Trial = {
  request: Request;
  item: Pad;
  state: "testing" | "ready" | "slow" | "unavailable";
};
type Scene = {
  trial?: Trial | null;
  samples?: Timing[][];

  automatic?: boolean;
  since?: { bar: number; beats: number; id: number; driver: Result["driver"] };
  lookKey?: string;
  look: Look;
  media: Playing | null;
  editorSource?: unknown;
  id: number;
  fade: number | undefined;
  effect?: Effect;
  history: PreviewHistory;
  frame: number;
  loads: Map<string, Load>;
  failures: number;
};
type EditorLoad = Load & { filterName: string };

// A new source can have the same dimensions, and replacing a filter can
// keep its slot ID. Only carry feedback across edits to the same chain.
function matchesEditor(mirror: Scene, { source, chain }: Frame) {
  const { steps } = mirror.look;
  return (
    mirror.editorSource === source &&
    chain?.length === steps.length &&
    steps.every((step, i) => {
      const entry = chain[i];
      return (
        step.id === entry.id &&
        step.filter.name === entry.filter.name &&
        step.enabled === entry.enabled
      );
    })
  );
}

export const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

function modulate(look: Look) {
  const snapshot = getActiveAudioVizSnapshot();
  const global = look.global;
  return <T extends Look["steps"][number]>(s: T) => {
    let options = { ...s.filter.options };
    for (const mod of [s.audioMod, global]) {
      if (mod && s.filter.optionTypes)
        options = applyAudioModulationToOptions(
          options,
          s.filter.optionTypes as never,
          mod,
          snapshot,
          s.id,
        );
    }
    return { ...s, options };
  };
}
/** A cue can name what a pad holds by its id. */
const lookKey = (look: Extract<Pad, { action: "look" }>) => {
  const { preset, saved, filters } = withIds(look);
  return stableStringify([preset, saved, filters]);
};

function copyInput(
  input: HTMLCanvasElement,
  source: HTMLCanvasElement | HTMLVideoElement | HTMLImageElement,
) {
  const video = source instanceof HTMLVideoElement;
  const width = video ? source.videoWidth : source.width;
  const height = video ? source.videoHeight : source.height;
  if (!width || !height) throw new Error("No decoded frame");
  const scale = Math.min(1, 1280 / Math.max(width, height));
  const w = Math.max(1, Math.round(width * scale)),
    h = Math.max(1, Math.round(height * scale));
  if (input.width !== w) input.width = w;
  if (input.height !== h) input.height = h;
  const ctx = input.getContext("2d", { willReadFrequently: true })!;
  ctx.clearRect(0, 0, w, h);
  ctx.drawImage(source, 0, 0, w, h);
  return video;
}

// Only a completed frame commits a scene. A failed seek, rejected play or
// stale worker reply cannot displace the last successful scene.
export class Program {
  private renderer: Renderer | null = liveRenderer();
  private buffer = document.createElement("canvas");
  private standby: Renderer | null = null;
  private warming: Trial | null = null;

  // Shader caches belong to the worker. Prepare only the next look and
  // hand that same worker the live input at the cut, never its test pixels.
  warm(request: Request | null, item: Pad | null, automatic: boolean, show: Show) {
    if (this.ended || this.pending) return;
    if (this.warming?.request === request && this.warming.item === item) return;
    if (this.warming?.state === "testing") {
      this.standby?.dispose();
      this.standby = null;
    }
    this.warming = null;
    if (!item || !request) {
      if (!this.renderer && this.standby) {
        this.renderer = this.standby;
        this.standby = null;
      }
      return;
    }
    const trial: Trial = { request, item, state: "testing" };
    this.warming = trial;
    void this.probe(trial, automatic, show).catch(() => {
      // A failed rehearsal must not prevent a requested cue from running.
      trial.state = "unavailable";
    });
  }
  private async probe(trial: Trial, automatic: boolean, show: Show) {
    const { item } = trial;
    if (item.action === "media") {
      await this.bin.preload(
        item.media,
        item.start ?? item.in ?? 0,
        show.rotation?.driver === "agent",
      );
      if (this.warming !== trial) return;
    }
    const editor = this.editor();
    const media = item.action === "media" ? this.bin.take(item.media, item) : this.live?.media;
    const source = media?.slot.picture ?? (editor.input?.width ? editor.input : editor.canvas);
    if (!source) throw new Error("No picture");
    const look = item.action === "look" ? cueLook(item) : this.look;
    requireReview(look.steps, "automatic play");
    const steps = withoutOff(
      atBeat(look, show.beats).map((step, place) => ({ ...step, place })),
      (s) => s.enabled,
    ).map(modulate(look));
    if (automatic && steps.some((s) => isSlowFilter(s.name))) {
      trial.state = "slow";
      return;
    }
    // A first scheduled pad can use the worker started on show entry.
    // Never move an active renderer, or run a trial on the main thread.
    if (
      !this.standby &&
      !this.live &&
      !this.mirror &&
      !this.drawing &&
      this.renderer?.starting !== undefined
    ) {
      this.standby = this.renderer;
      this.renderer = null;
    }
    const renderer = (this.standby ??= liveRenderer(true));
    const input = document.createElement("canvas");
    const video = copyInput(input, source);
    const samples: Timing[][] = [];
    const history: PreviewHistory = new Map();
    while (this.warming === trial && trial.state === "testing") {
      const frame = await renderer.draw({
        input,
        steps,
        history,
        ...frameTiming(source),
        frameIndex: samples.length,
        isAnimating: true,
        hasVideoInput: video || (!media && editor.source instanceof HTMLVideoElement),
      });
      if (!usableFrame(frame.steps)) throw new Error("Look unavailable");
      samples.push(frame.steps);
      trial.state = automatic ? trialBudget(samples) : "ready";
    }
  }
  private live: Scene | null = null;
  private pending: Scene | null = null;
  private mirror: Scene | null = null;
  private editorLoads = new Map<string, EditorLoad>();
  private lastSample: Timing[] | null = null;
  // While following a slow editor, render a separate copy. The full editor
  // chain continues to supply recovery measurements and remains exportable.
  follow(frame: Frame, now: number) {
    const { chain, steps } = frame;
    if (!chain || !steps || !frame.input) {
      this.mirror = null;
      this.editorLoads.clear();
      this.lastSample = null;
      return false;
    }
    if (this.mirror && !matchesEditor(this.mirror, frame)) this.mirror = null;
    if (steps === this.lastSample) return !!this.mirror;
    this.lastSample = steps;
    const next = new Map<string, EditorLoad>();
    for (const step of steps) {
      const entry = chain.find((e) => e.id === step.id);
      if (!entry?.enabled || entry.displayName !== step.name) continue;
      const filterName = entry.filter.name;
      if (step.filterName && step.filterName !== filterName) continue;
      const previous = this.editorLoads.get(entry.id);
      const load = previous?.filterName === filterName ? previous : undefined;
      next.set(
        entry.id,
        load && bypass(load, now)
          ? load
          : { ...measure(load, budgetTime(step), now, step.calibrating), filterName },
      );
    }
    this.editorLoads = next;
    if (!Array.from(next.values()).some((load) => load.delay)) {
      this.mirror = null;
      return false;
    }
    const look = editorLook(chain);
    if (!this.mirror)
      this.mirror = {
        editorSource: frame.source,
        look,
        media: null,
        id: -1,
        fade: 0,
        history: new Map(),
        frame: 0,
        loads: new Map(),
        failures: 0,
      };
    this.mirror.look = look;
    return true;
  }
  private cues: {
    id: number;
    driver: Result["driver"];
    change: Exclude<Visual, { action: "pad" }>;
  }[] = [];
  cost = 0;
  // A competing off-air draw can distort a measurement. Prove an
  // overrun on solo frames before skipping anything on the live deck.
  private contested = false;
  get inFlight() {
    return this.drawing;
  }
  protect() {
    this.contested = true;
  }
  soloUntil = 0;
  private drawing = false;
  private ended = false;
  timings: Timing[] = [];
  textures = 0;
  private starting = new WeakMap<Playing, { since: number; error?: string; ready: boolean }>();
  private waiting = new WeakMap<Playing, number>();
  get skipped() {
    const scene = this.live ?? this.mirror;
    if (!scene) return [];
    return scene.look.steps.flatMap(({ id, name }, index) => {
      const load =
        scene === this.mirror && this.editorLoads.get(id)?.delay
          ? this.editorLoads.get(id)
          : scene.loads.get(id);
      return load?.delay
        ? [{ index, name, ms: Number.isFinite(load.ms) ? load.ms : null, retry: load.retry }]
        : [];
    });
  }
  constructor(
    private bin: MediaBin,
    private editor: () => Frame,
    private finish: (ids: number[], error?: string, cancelled?: boolean) => void,
    private present: (
      canvas: HTMLCanvasElement,
      id: number | null,
      fade: number | undefined,
      effect?: Effect,
      since?: number,
    ) => void,
    private warn: (note: string) => void,
    private deck: Deck = "A",
    private failed: () => void = () => {},
  ) {}
  get followsEditor() {
    return !this.live;
  }
  get summary() {
    const scene = this.live;
    return {
      look: scene?.look.name ?? "Editor",
      media: scene?.media?.slot.id ?? "editor",
      filters: (scene?.look ?? this.look).steps.map((s) => s.name),
      since: scene?.since,
      ms: Math.round(this.cost),
    };
  }
  get renderedSteps() {
    return this.live || this.mirror ? this.timings : null;
  }
  mappings() {
    return listMappings(this.live?.look ?? editorLook(this.editor().chain ?? []));
  }
  describe(beat: number) {
    if (!this.live) return null;
    const { look, media } = this.live;
    const image = media?.slot.picture;
    return {
      since: this.live.since,
      look: look.name,
      media: media?.slot.id ?? "editor",
      clip: media?.range,
      position: image instanceof HTMLVideoElement ? image.currentTime : null,
      filters: atBeat(look, beat).map((s) => ({
        name: s.name,
        enabled: s.enabled,
        strength: (s.mix?.strength ?? 1) * 100,
        ...(s.mix?.linearLight && { linearLight: true }),
        options: serializeOptions(s.filter.options),
      })),
    };
  }
  private settle(error?: string, cancelled = false) {
    if (this.pending?.media !== this.live?.media) this.bin.retire(this.pending?.media ?? null);
    this.pending = null;
    this.bin.decks[this.deck].candidate = null;
    const ids = this.cues.map((c) => c.id);
    this.cues = [];
    if (ids.length) this.finish(ids, error, cancelled);
  }
  cancelAutomatic() {
    if (this.pending?.automatic) this.settle("Automatic play stopped", true);
  }
  takeover(beat: number) {
    if (this.cues.some((c) => c.driver === "agent")) this.settle("A person took over", true);
    for (const scene of [this.live, this.pending])
      if (scene) scene.look = stopAgentRamps(scene.look, beat);
  }
  get gettingReady() {
    return (
      this.audition?.starting ||
      (this.pending?.trial?.state === "testing"
        ? this.standby?.starting
        : this.pending && this.renderer?.starting)
    );
  }
  get busy() {
    return !!this.pending;
  }
  get showLook() {
    return this.pending?.look ?? this.live?.look ?? null;
  }
  get look() {
    return this.showLook ?? editorLook(this.editor().chain ?? []);
  }
  matches(p: Pad) {
    return p.action === "look"
      ? this.live?.lookKey === lookKey(p)
      : this.live?.media?.slot.id === p.media &&
          (this.live.media.range?.start ?? 0) === (p.start ?? p.in ?? 0);
  }
  private audition: ReturnType<typeof liveRenderer> | null = null;
  get previewing() {
    return !!this.audition;
  }
  cancelPreview() {
    this.audition?.dispose();
    this.audition = null;
  }
  async preview(p: Pad, show: Show) {
    if (this.audition) throw new Error("Preview busy. Try again after one second.");
    const editor = this.editor();
    const media = p.action === "media" ? this.bin.take(p.media, p) : this.live?.media;
    const source = media?.slot.picture ?? editor.input ?? editor.canvas;
    const video = source instanceof HTMLVideoElement;
    const width = video ? source.videoWidth : source?.width,
      height = video ? source.videoHeight : source?.height;
    if (!source || !width || !height) throw new Error("No decoded picture to preview");
    const look =
      p.action === "look" ? cueLook(p) : (this.live?.look ?? editorLook(editor.chain ?? []));
    const steps = withoutOff(atBeat(look, show.beats), (s) => s.enabled).map(modulate(look));
    const input = document.createElement("canvas");
    const scale = Math.min(1, 160 / Math.max(width, height));
    input.width = Math.max(1, Math.round(width * scale));
    input.height = Math.max(1, Math.round(height * scale));
    input.getContext("2d")!.drawImage(source, 0, 0, input.width, input.height);

    if (!steps.length) return thumbnail(input);
    const renderer = (this.audition = liveRenderer(true));
    try {
      const result = await renderer.draw({
        input,
        steps,
        history: new Map(),
        ...frameTiming(source),
        frameIndex: 0,
        isAnimating: true,
        hasVideoInput: video,
      });
      if (this.audition !== renderer || !usableFrame(result.steps) || !result.canvas.width)
        throw new Error("Preview unavailable");
      return thumbnail(result.canvas);
    } finally {
      if (this.audition === renderer) this.cancelPreview();
    }
  }
  change(cue: Result, r: Exclude<Visual, { action: "pad" }>, show: Show, automatic = false) {
    if (r.action === "editor") {
      const { canvas, steps } = this.editor();
      if (!canvas?.width || !usableFrame(steps)) throw new Error("Editor picture unavailable");
      this.settle("Returned to editor");
      this.bin.commit(null, this.deck);
      this.live = null;
      this.cost = 0;
      this.present(canvas, null, r.transition, r.effect);
      this.finish([cue.id]);
      return;
    }
    const previous = this.pending ?? this.live;
    let media = previous?.media ?? null;
    let look = previous?.look ?? editorLook(this.editor().chain ?? []);
    if (r.action === "media")
      media = this.bin.take(
        r.media,
        r,
        cue.request.when && cue.request.when !== "now" ? cue.at : Infinity,
      );
    else if (r.action === "look") look = cueLook(r);
    else if (r.action === "mix") look = editMix(look, r);
    else if (r.action === "mapping") look = changeMapping(look, r);
    else look = parameter(look, r, cue.due, cue.driver === "agent");
    if (r.action === "look" || r.action === "parameter")
      requireReview(look.steps, automatic ? "automatic play" : cue.driver);
    if (automatic && look.steps.some((s) => s.enabled && isSlowFilter(s.name)))
      throw new Error("Skipped known slow filter");
    if (this.pending && this.pending.media !== media && this.pending.media !== this.live?.media)
      this.bin.retire(this.pending.media);
    this.bin.decks[this.deck].candidate = media;
    const trial =
      this.warming?.request === cue.request
        ? this.warming
        : r.action === "look"
          ? null
          : (previous?.trial ?? null);
    const since = { id: cue.id, bar: position(show).bar, beats: show.beats, driver: cue.driver };
    this.pending = {
      trial,
      automatic,
      ...(automatic && { samples: [] }),
      since: r.action === "look" || r.action === "media" ? since : (previous?.since ?? since),
      lookKey: r.action === "look" ? lookKey(r) : (previous?.lookKey ?? ""),
      look,
      media,
      editorSource: media ? undefined : previous?.editorSource,
      id: cue.id,
      ...(r.effect || this.pending?.effect ? { effect: r.effect ?? this.pending!.effect! } : {}),
      fade: r.transition ?? this.pending?.fade,
      history:
        (r.action === "parameter" || r.action === "mapping" || r.action === "mix") && previous
          ? previous.history
          : new Map(),
      frame: previous?.frame ?? 0,
      failures: 0,
      loads: r.action === "look" ? new Map() : (previous?.loads ?? new Map()),
    };
    // A look, its parameters and a clip can land together. Only credit the
    // changes which survive until the first frame actually reaches output.
    const superseded: number[] = [];
    this.cues = this.cues.filter(({ id, change }) => {
      const replaced = supersedes(r, change);
      if (replaced) superseded.push(id);
      return !replaced;
    });
    if (superseded.length) this.finish(superseded, "Superseded before the first frame");
    this.cues.push({ id: cue.id, driver: cue.driver, change: r });
  }
  // Never await playback on the render path. A browser can leave play()
  // pending indefinitely while the editor is covered.
  private playable(media: Playing, now: number) {
    const video = media.slot.picture;
    if (!(video instanceof HTMLVideoElement)) return true;
    if (video.error || (video.srcObject && !(video.srcObject as MediaStream).active))
      throw new Error("Media stopped. Holding the last picture.");
    const range = media.range;
    if (range && (video.currentTime >= range.out || video.ended)) {
      if (!range.loop) {
        video.pause();
        media.ended = true;
      } else if (!video.seeking) video.currentTime = range.begin;
    }
    if (video.seeking || video.readyState < 2) {
      const since = this.waiting.get(media) ?? now;
      this.waiting.set(media, since);
      if (now - since > 2000) throw new Error("Media did not produce a frame");
      return false;
    }
    this.waiting.delete(media);
    if (!range || media.ended) return true;
    const pending = this.starting.get(media);
    if (pending) {
      if (pending.error) throw new Error(pending.error);
      if (!pending.ready) {
        if (now - pending.since > 2000) throw new Error("Clip did not start");
        return false;
      }
      this.starting.delete(media);
    }
    if (!video.paused) return true;
    const start: { since: number; error?: string; ready: boolean } = { since: now, ready: false };
    this.starting.set(media, start);
    video.playbackRate = range.speed;
    void video.play().then(
      () => {
        start.ready = true;
      },
      (error) => {
        start.error = message(error);
      },
    );
    return false;
  }
  async draw(show: Show) {
    if (this.drawing || this.ended) return;
    let scene = this.pending ?? this.live ?? this.mirror;
    if (scene?.trial?.state === "testing") scene = this.live ?? this.mirror;
    if (scene?.trial?.state === "slow") {
      this.warming = null;
      this.settle("Skipped slow automatic choice");
      return;
    }
    if (scene?.media) {
      try {
        if (!this.playable(scene.media, show.now)) {
          if (!this.pending || this.pending.media === this.live?.media) return;
          scene = this.live ?? this.mirror;
          if (scene?.media && !this.playable(scene.media, show.now)) return;
        }
      } catch (error) {
        if (scene === this.pending) this.settle(message(error));
        else {
          this.warn(message(error));
          this.failed();
        }
        return;
      }
    }
    if (this.drawing || !scene || this.ended) return;
    if (scene.trial) {
      if (scene.trial.state === "ready") {
        [this.renderer, this.standby] = [this.standby, this.renderer];
        delete scene.samples;
      }
      scene.trial = null;
      this.warming = null;
    }
    this.contested = false;
    const started = performance.now();
    this.drawing = true;
    const pending = this.pending;
    const current = () => {
      if (this.ended || pending !== this.pending) return false;
      if (scene === this.mirror) return !this.live && matchesEditor(scene, this.editor());
      return (
        (scene === this.live || scene === this.pending) &&
        (!!scene.media || scene.editorSource === this.editor().source)
      );
    };
    let running: { id: string; filter: { name: string } }[] = [];
    try {
      const { media, look } = scene;
      const editor = this.editor();
      if (scene === this.mirror && !matchesEditor(this.mirror, editor)) return;
      if (!media && scene.editorSource !== editor.source) {
        scene.editorSource = editor.source;
        scene.history = new Map();
        scene.frame = 0;
        if (scene.samples) scene.samples.length = 0;
      }
      const source = media?.slot.picture ?? (editor.input?.width ? editor.input : editor.canvas);
      if (!source) throw new Error("Open or cue a picture first");
      if (media?.ended && scene === this.live && !this.pending) return;
      const input = this.buffer;
      const video = copyInput(input, source);
      const loads = scene.loads;
      const mirror = scene === this.mirror;
      const areas = mirror ? areasOf(editor.layers ?? []) : null;
      const placed = atBeat(look, show.beats).map((s, place) => {
        const entry = mirror ? editor.chain?.[place] : null;
        if (!entry) return { ...s, place };
        const area = entry.area && areas?.get(entry.area);
        const time = editor.time ?? null;
        return {
          ...s,
          place,
          enabled: s.enabled && !this.editorLoads.get(s.id)?.delay && (!entry.area || !!area),
          ...(area && { area }),
          mix: mixAt(entry, time) ?? null,
          filter: { ...s.filter, options: optionsAt(entry, time) ?? s.filter.options ?? {} },
        };
      });
      const steps = withoutOff(placed, (s) => s.enabled && !bypass(loads.get(s.id), show.now)).map(
        modulate(look),
      );
      running = steps;
      const history = steps.length ? stagePreviewHistory(scene.history) : scene.history;
      const result = steps.length
        ? await (this.renderer ??= liveRenderer()).draw({
            input,
            steps,
            history,
            ...frameTiming(source),
            frameIndex: scene.frame++,
            isAnimating: true,
            hasVideoInput: video || (!media && editor.source instanceof HTMLVideoElement),
          })
        : { canvas: input, steps: [] };
      if (!current()) return;
      if (!usableFrame(result.steps) || !result.canvas.width || !result.canvas.height)
        throw new Error("Look unavailable. Check WebGL or try another filter.");
      if (scene.samples) {
        // No worker available to rehearse ahead of time, or a cold start
        // right on the bar. Keep these frames private too.
        scene.samples.push(result.steps);
        const verdict = trialBudget(scene.samples);
        if (verdict === "testing") {
          scene.history = history;
          return;
        }
        if (verdict === "slow") throw new Error("Skipped slow automatic choice");
        delete scene.samples;
      }
      scene.failures = 0;
      if ("textures" in result && typeof result.textures === "number")
        this.textures = result.textures;
      let failedProbe = false;
      result.steps.forEach((step, i) => {
        const ms = budgetTime(step);
        const id = steps[i].id;
        const last = loads.get(id);
        if (this.contested && ms > filterBudgetMs && !last?.delay) {
          this.soloUntil = show.now + Math.max(filterBudgetMs * 3, ms * 3);
          return;
        }
        const load = measure(last, ms, show.now, step.calibrating);
        if (last?.delay && load.delay) failedProbe = true;
        loads.set(id, load);
      });
      // A still-expensive probe must not flash its effect back for one frame.
      if (failedProbe) return;
      if (mirror && editor.layers?.length) {
        const top = onResult(editor.layers);
        if (top.length) drawLayers(result.canvas.getContext("2d")!, top);
      }
      this.present(
        result.canvas,
        mirror ? null : scene.id,
        scene.fade,
        scene.effect,
        scene.since?.id,
      );
      scene.history = history;
      this.timings = result.steps;
      if (this.pending === scene) {
        this.mirror = null;
        this.editorLoads.clear();
        this.lastSample = null;
        this.live = scene;
        this.bin.commit(media, this.deck);
        this.settle();
      }
    } catch (error) {
      if (!current()) return;
      const index = (error as { step?: number } | null)?.step;
      const step = index === undefined ? null : running[index];
      const timeout =
        error instanceof Error &&
        error.name === "WorkerFailure" &&
        error.message.startsWith("Worker timeout");
      // Do not commit a new look by dropping a step that never drew. The
      // watchdog already terminated the worker. A new press starts afresh.
      if (scene === this.pending && timeout && step) {
        this.warn("");
        this.settle(
          step.filter.name === "Custom shader"
            ? "Custom shader timed out. Simplify the shader and try again."
            : step.filter.name + " timed out. Try again or choose another look.",
        );
        return;
      }
      if (scene === this.pending && scene.automatic) {
        this.settle(message(error));
        return;
      }
      if (
        error instanceof Error &&
        (error.name === "WorkerFailure" || error.message === "Graphics context interrupted")
      ) {
        if (step && timeout) {
          scene.loads.set(step.id, measure(scene.loads.get(step.id), Infinity, show.now));
        }
        // A previous scene can leave a warm spare. Never interrupt the
        // next scheduled look or allocate another idle worker for this.
        if (error.name === "WorkerFailure" && this.standby && !this.warming) {
          this.renderer?.dispose();
          this.renderer = this.standby;
          this.standby = null;
        }
        // A driver reset can span many frames. A lost request without a
        // step gets one fresh attempt. Do not leave "Recovering" after it ends.
        if (
          error.name !== "WorkerFailure" ||
          ++scene.failures <= (timeout ? 1 : 3) ||
          scene !== this.pending
        ) {
          this.warn("Recovering the picture. " + message(error));
          if (scene !== this.pending) this.failed();
          return;
        }
        this.warn("");
      }
      if (this.pending === scene) this.settle(message(error));
      else {
        this.warn(message(error));
        this.failed();
      }
    } finally {
      this.cost = this.cost
        ? this.cost * 0.8 + (performance.now() - started) * 0.2
        : performance.now() - started;
      this.drawing = false;
    }
  }
  dispose() {
    this.ended = true;
    this.cancelPreview();
    this.warming = null;
    this.standby?.dispose();
    this.renderer?.dispose();
    this.buffer.width = 0;
    this.editorLoads.clear();
    this.mirror = null;
    this.lastSample = null;
    this.pending = this.live = null;
    this.cues = [];
  }
}
