import { askedFilter } from "utils/filterIds";
import { requireReview, dismissReview } from "utils/codeReview";
import { stableStringify } from "components/ChainList/presets";
import { nextChoice, sampleEnergy, type Choice } from "./automation";
import { changeMapping, editMix, listMappings } from "./mappings";
import { pictureFrame, cancelPictureFrame } from "utils/pictureFrames";
import {
  getAudioVizSnapshot,
  connectSignals,
  updateAudioVizChannel,
  resetAudioVizTempo,
  tapDownbeat,
  getActiveAudioVizChannel,
  METRIC_KEYS,
  setShowSnapshot,
  type AudioVizMetricValues,
} from "utils/audioVizBridge";
import { emptyClock, clockMessage, clockStatus } from "./midiClock";
import { defaultLights, LightOutput, padLight, validLights, type Lights } from "./lights";
import {
  sectionKey,
  checkList,
  readSections,
  queueSections,
  withoutRun,
  type Run,
  type Section,
} from "./setlist";
import {
  midiPorts,
  midiOutput,
  sendLight,
  subscribeMidiChanges,
  getMidiStatus,
  parseMidiControl,
  subscribeShowMidi,
} from "utils/midi";
import {
  advance,
  cancel,
  initialShow,
  position,
  signalsAt,
  submit,
  takeover,
  type Change,
  type Driver,
  type Request,
} from "./show";
import { sameTarget } from "./projector";
import { Output, thumbnail, usableFrame } from "./output";

import { MediaBin, type ProjectPictures } from "./media";
import { Decks } from "./decks";
import { faderAt, pickup, type Deck, validateEffect } from "./fader";
import { reviewEffect } from "./transitions";
import { message, type Frame } from "./program";
import { getMixerSettings } from "utils/mixerSettings";
import { portableSetup, references, padKey, deviceFiles, pack, unpack, readPads } from "./sets";
import {
  cueLook,
  parameter,
  editorLook,
  supersedes,
  type Visual,
  type Pad,
  padName,
  readPad,
  slots,
} from "./looks";
import {
  type Safety,
  type NoteKey,
  assignNote,
  midiAction,
  readNotes,
  noteStorage,
  noteOn,
} from "./notes";
import { triggerDownload } from "@src/webmcp/media";

const audio = () => getAudioVizSnapshot(getActiveAudioVizChannel());
const feed = () => (audio().enabled && audio().status === "live" ? audio() : undefined);
type Assignment = Extract<Change, { signal: string }>;

// Polls need the order and identity of changes, not every option in every
// chain. The complete request is always available by cue id.
function summary(request: Request) {
  if (request.action === "projection")
    return { action: request.action, count: request.surfaces.length };
  if ("effect" in request && request.effect?.shader)
    request = { ...request, effect: { type: "custom" } };
  if (request.action === "look" && request.filters)
    return {
      ...request,
      filters: request.filters.map((step) => ({ name: (step as { name: string }).name })),
    };
  if (request.action === "play" && request.mode === "rotate") {
    const { pool, ...rest } = request;
    return { ...rest, choices: pool.length };
  }
  if (
    request.action === "parameter" &&
    (typeof request.target === "object" ||
      (typeof request.target === "string" && request.target.length > 128))
  ) {
    return { ...request, target: undefined };
  }
  return request;
}

/** Owned by App. The panel can come and go while the show and its cues continue. */
export class LiveSession {
  show = initialShow(0);
  output: Output | null = null;
  forward: (event: KeyboardEvent) => void = () => {};
  bin!: MediaBin;
  pads: (Pad | null)[] = slots.map(() => null);
  private personal = this.pads;
  private padsRead = false;
  private filesRead = false;
  get canResetPads() {
    return !!this.output && !this.padsRead;
  }
  resetPads() {
    if (!this.canResetPads) return;
    try {
      localStorage.setItem(padKey, JSON.stringify(this.personal));
      this.padsRead = true;
      this.storageNote = this.filesRead ? "" : "Device files unavailable. Save a set file.";
    } catch {
      this.storageNote = "Could not replace pads. Check device storage or save a set file.";
    }
    this.notify();
  }
  get temporary() {
    return (
      !!this.output &&
      (this.pads.some((p, i) => p !== this.personal[i]) || this.bin.additions.some((f) => f.agent))
    );
  }
  restorePads() {
    if (!this.output) return;
    this.pads = this.personal;
    this.loadPads();
    this.notify();
  }
  async keepSet() {
    if (!this.temporary) return;
    const bin = this.bin;
    const files = bin.additions;
    const pads = this.pads;
    if (!this.filesRead || !this.padsRead) {
      this.storageNote = "Could not read your set. Device saving is disabled.";
      this.notify();
      return;
    }
    const saved = await this.saveBin(true);
    if (this.bin !== bin || !this.output) return;
    if (!saved) {
      this.notify();
      return;
    }
    for (const file of files) delete file.agent;
    this.personal = pads;
    this.savePads();
    this.notify();
  }
  quantize: "now" | "nextBeat" | "nextBar" = "now";
  decks!: Decks;
  private get program() {
    return this.decks.get(this.decks.dominant);
  }
  private midiPrevious: number | null = null;
  private picked = false;
  cueWaiting(n: number) {
    try {
      this.trigger(n, "person", this.decks.cueWaiting());
    } catch (e) {
      this.operationError = message(e);
      this.notify();
    }
  }
  autoMix() {
    if (this.decks.queuedMix || this.decks.moving) return;
    this.cue(this.decks.auto());
  }
  move(value: number) {
    this.cue({ action: "fader", value });
  }
  get faderControl() {
    return [...this.links].find(([, link]) => link === "fader")?.[0];
  }
  get faderPicked() {
    return this.picked;
  }
  learnFader() {
    if (!this.midiOn) this.midi(true);
    this.learn(this.learning === "fader" ? "cancel" : "fader");
  }

  private receipts = new Map<string, { signature: string; ids: number[] }>();
  private lastEnergy = -Infinity;
  private energy: ReturnType<typeof sampleEnergy> = [];
  private deckPictures: Partial<Record<Deck, string | null>> = {};
  private deckTimes = { A: -Infinity, B: -Infinity };
  private previewAt = -Infinity;
  private picture: string | null = null;
  private upcoming: ReturnType<typeof nextChoice> = null;
  private selection: typeof this.show.rotation = null;
  private automaticId = 0;
  private automaticError = "";
  get automatic() {
    const r = this.show.rotation;
    if (!r) return { mode: "hold" as const };
    return {
      mode: "rotate" as const,
      driver: r.driver,
      every: r.every,
      pool: r.pool,
      nextBar: this.show.queue.length ? null : r.nextBar,
      next: this.upcoming?.choice ?? null,
      error: this.automaticError,
    };
  }
  private rotate() {
    const r = this.show.rotation;
    if (
      !r ||
      this.show.queue.length ||
      this.decks.moving ||
      this.decks.programsNow.some((p) => p.busy)
    ) {
      if (!r) {
        for (const p of this.decks.programsNow) p.cancelAutomatic();
        if (this.automaticError && this.automaticError === this.failedCue) this.failedCue = "";
        this.automaticError = "";
      }
      this.upcoming = null;
      this.selection = null;
      return;
    }
    if (r !== this.selection) {
      this.selection = r;
      this.upcoming = nextChoice(r, this.pads, (p) => this.program.matches(p));
    }
    const bar = position(this.show).bar;
    if (!this.show.running || bar < r.nextBar) return;
    const next = this.upcoming;
    this.show = {
      ...this.show,
      rotation: {
        ...r,
        nextBar: bar + r.every,
        cursor: next ? (next.index + 1) % r.pool.length : r.cursor,
      },
    };
    if (!next) return;
    this.automaticId = this.show.nextId;
    this.show = submit(this.show, next.choice, r.driver, feed());
    this.land();
    this.upcoming = null;
  }
  private auditionAt = -Infinity;
  async preview(choice: Choice, deck?: Deck) {
    if (!this.output) throw new Error("Start Live with liveBin list first.");
    if (this.show.agent === "blocked") throw new Error("Ask the person to allow agents in Live.");
    const p = choice.action === "pad" ? this.pad(choice.pad) : choice;
    reviewEffect(p.effect, "agent preview");
    if (p.action === "look") requireReview(cueLook(p).steps, p.saved ? "saved look" : "agent");
    if (deck && !this.decks.ready(deck)) throw new Error("Deck not ready");
    const now = this.now();
    if (now - this.auditionAt < 1000 || this.decks.programsNow.some((p) => p.previewing))
      throw new Error("Preview busy. Try again after one second.");
    this.auditionAt = now;
    return (deck ? this.decks.get(deck) : this.program).preview(p, {
      ...this.show,
      now: this.now(),
    });
  }
  private checkSetup(request: Request, driver: Driver): Request {
    if (request.action === "projection") {
      const target = this.output?.projection.target;
      if (!target) throw new Error("Ask the person to open the output window in Live.");
      if (this.output?.projection.scan) throw new Error("Finish the camera scan first.");
      return { ...request, screen: target };
    }
    if (request.action === "midiClock") {
      if (!this.midiOn || getMidiStatus() !== "ready")
        throw new Error("Ask the person to click Connect MIDI in Live and allow access.");
      if (!midiPorts().inputs.some((p) => p.id === request.device))
        throw new Error("Select a connected input from liveCue midi.");
    }
    if ("effect" in request && request.effect) {
      validateEffect(request.effect);
      reviewEffect(request.effect, driver);
    }
    if (request.action === "pad")
      reviewEffect(this.pads[request.pad - 1]?.effect, "pad " + request.pad);
    if (request.action === "look" || request.action === "pad") {
      const p = request.action === "look" ? request : this.pads[request.pad - 1];
      if (p?.action === "look" && (p.filters || p.saved))
        requireReview(
          cueLook(p).steps,
          p.saved ? "saved look" : request.action === "pad" ? "pad " + request.pad : driver,
        );
    }
    if (
      request.action === "parameter" &&
      (request.option === "program" || request.option === "shader")
    ) {
      const kind = request.option === "program" ? "Program" : "Custom shader";
      requireReview(
        [{ filter: { name: kind, options: { [request.option]: request.target } } }],
        driver,
      );
    }
    if (request.action === "source" && request.source === "audio" && !feed() && driver === "agent")
      throw new Error("Ask the person to start a source in Live, or use none or clock.");
    if (
      (request.action === "remember" || request.action === "safe") &&
      !this.output?.ready &&
      (!this.current().canvas || !usableFrame(this.current().steps))
    )
      throw new Error("Open a picture before setting a safe look.");
    if (request.action === "play" && request.mode === "rotate") {
      if (!request.pool.length) throw new Error("Assign pads or choose a pool first.");
      const bin = this.output ? this.bin : new MediaBin();
      for (const choice of request.pool) {
        const p = choice.action === "pad" ? this.pad(choice.pad) : choice;
        reviewEffect(p.effect, "automatic play");
        if (p.action === "look") requireReview(cueLook(p).steps, p.saved ? "saved look" : driver);
        if (p.action === "media") bin.validate(p.media, p);
      }
    }
    return request;
  }
  passage(key: string, requests: Request[]) {
    if (this.show.agent === "blocked") throw new Error("Ask the person to allow agents in Live.");
    const signature = stableStringify(requests);
    const prior = this.receipts.get(key);
    if (prior) {
      if (prior.signature !== signature)
        throw new Error("Passage key already used with different cues");
      return { ids: prior.ids };
    }
    let state = this.currentClock(this.now());
    const first = state.nextId;
    const ids: number[] = [];
    for (const request of requests) {
      try {
        const prepared = this.checkSetup(request, "agent");
        const id = state.nextId;
        state = submit(state, prepared, "agent", feed());
        const failure = state.results.find((c) => c.id === id)?.error;
        if (failure) throw new Error(failure);
        ids.push(id);
      } catch (e) {
        throw new Error("Cue " + (ids.length + 1) + ": " + message(e));
      }
    }
    // Resolve options and connections against the chain that will exist at
    // that point, including previously queued changes. Do not publish yet.
    const editor = editorLook(this.current().chain ?? []);
    const looks = {
      A: this.output ? this.decks.get("A").look : editor,
      B: this.output && this.decks.ready("B") ? this.decks.get("B").look : editor,
    };
    let move = this.output ? this.decks.state().move : null;
    let value = this.output ? this.decks.value : 0;
    const available = {
      A: this.output ? this.decks.ready("A") : !!this.current().canvas,
      B: !!this.output && this.decks.ready("B"),
    };
    const bin = this.output ? this.bin : new MediaBin();
    const resolve = (choice: Choice) => (choice.action === "pad" ? this.pad(choice.pad) : choice);
    const validateMedia = (p: Extract<Pad, { action: "media" }>, now: boolean) => {
      bin.validate(p.media, p);
      if (now) bin.take(p.media, p);
    };
    const staged = new Map<string, Exclude<Visual, { action: "pad" }>[]>();
    for (const cue of [...state.results.filter((c) => c.id >= first), ...state.queue]) {
      try {
        if (move) value = faderAt(move, cue.due);
        const deck = ("deck" in cue.request && cue.request.deck) || (value < 0.5 ? "A" : "B");
        let look = looks[deck];
        const r = cue.request.action === "pad" ? resolve(cue.request) : cue.request;
        if (
          r.action === "projection" &&
          r.surfaces.some((s) => s.on && s.source !== "program" && !available[s.source])
        )
          throw new Error("Cue the projected deck first.");
        if (r.action === "fader") {
          if (
            (r.value > 0 && (!available.B || staged.has("B" + cue.due))) ||
            (r.value < 1 && (!available.A || staged.has("A" + cue.due)))
          )
            throw new Error("Stage a picture on the destination deck first.");
          move = {
            from: value,
            to: r.value,
            start: cue.due,
            beats: r.beats ?? 0,
            driver: cue.driver,
          };
        }
        if (r.action === "look") look = cueLook(r);
        if (r.action === "editor") look = editor;
        if (r.action === "parameter") look = parameter(look, r, cue.due);
        if (r.action === "mix") look = editMix(look, r);
        if (r.action === "mapping") look = changeMapping(look, r);
        if (r.action === "media") validateMedia(r, "status" in cue);
        if (
          r.action === "look" ||
          r.action === "editor" ||
          r.action === "parameter" ||
          r.action === "mix" ||
          r.action === "mapping" ||
          r.action === "media"
        ) {
          available[deck] = true;
          looks[deck] = look;
          const same = staged.get(deck + cue.due) ?? [];
          if (cue.id >= first && same.some((change) => supersedes(r, change)))
            throw new Error("Conflicting visual cues on the same beat");
          same.push(r);
          staged.set(deck + cue.due, same);
        }
      } catch (e) {
        throw new Error(
          (cue.id < first ? "Queued #" + cue.id : "Cue " + (cue.id - first + 1)) +
            ": " +
            message(e),
        );
      }
    }
    this.enable();
    if (this.receipts.size >= 64) this.receipts.delete(this.receipts.keys().next().value!);
    this.receipts.set(key, { signature, ids });
    this.apply(state);
    this.prepare();
    return { ids };
  }
  private handled = new WeakSet<object>();
  private lastResults?: typeof this.show.results;
  private prepared: object | undefined;
  loading = Promise.resolve();
  storageNote = "";
  private animation = 0;
  private updates = new Set<() => void>();
  private lastUpdate = 0;
  private previous: unknown;
  private take = 0;
  private count = 0;
  private measured = 0;
  fps = 0;
  private disconnect: (() => void) | null = null;
  private links = new Map<string, Assignment | "fader" | "tempo">();
  learning: Assignment | "fader" | "tempo" | NoteKey | null = null;
  learn(target: Assignment | NoteKey | "fader" | "tempo" | "cancel") {
    this.learning = target === "cancel" ? null : target;
    this.notify();
  }
  learnTempo() {
    if (!this.midiOn) this.midi(true);
    this.learn(this.learning === "tempo" ? "cancel" : "tempo");
  }
  notes = readNotes(null);
  bind(key: NoteKey, note: number | null) {
    if (note !== null)
      for (const control of this.links.keys()) {
        if (control.startsWith("note:") && control.endsWith(":" + note)) this.links.delete(control);
      }
    this.notes = assignNote(this.notes, key, note);
    this.learning = null;
    try {
      localStorage.setItem(noteStorage, JSON.stringify(this.notes));
    } catch {
      this.operationError = "Could not keep notes on this device.";
    }
    this.notify();
  }
  sections: Section[] = [];
  private ownSections = this.sections;
  private sectionsRead = false;
  listNote = "";
  sectionTarget = 1;
  listReport = "";
  listRevision = 0;
  selectSection(index: number) {
    if (this.sections[index - 1]) this.sectionTarget = index;
    this.notify();
  }
  async inspectList() {
    const bin = this.bin;
    await this.loading;
    if (!this.output || this.bin !== bin) return;
    const issues = this.checkSections();
    this.listReport = issues.length ? issues.join(" / ") : "All section references are available.";
    this.notify();
  }
  private cursor = -1;
  private run: Run | null = null;
  get temporaryList() {
    return this.sections !== this.ownSections;
  }
  private syncList() {
    if (!this.run || this.lastResults === this.show.results) return;
    const pending = new Set(this.show.queue.map((c) => c.id));
    while (this.run.starts.length && !pending.has(this.run.starts[0].id)) {
      const entry = this.run.starts.shift()!;
      if (this.show.results.find((c) => c.id === entry.id)?.status !== "cancelled")
        this.cursor = entry.index;
    }
    if (!this.run.ids.some((id) => pending.has(id))) this.run = null;
  }
  get scheduledSections() {
    if (!this.run) return [];
    const ids = new Set(this.run.ids);
    return this.show.queue.filter((c) => ids.has(c.id)).map((c) => ({ id: c.id, bar: c.bar }));
  }
  get setlist() {
    const start = this.run?.starts[0];
    const index = start?.index ?? this.cursor + 1;
    return {
      count: this.sections.length,
      current: this.sections[this.cursor]?.name ?? null,
      section: this.cursor + 1,
      next: this.sections[index]?.name ?? null,
      bar: start ? this.show.queue.find((c) => c.id === start.id)?.bar : null,
      driver: this.run?.driver ?? null,
      temporary: this.temporaryList,
    };
  }
  get sectionWarning() {
    return this.show.clockInput && this.sections.some((s) => s.bpm !== undefined)
      ? "Following MIDI clock. Section tempos will be skipped."
      : "";
  }
  checkSections() {
    const failed = new Map(
      this.bin
        .list()
        .filter((m) => m.error)
        .map((m) => [m.id, m.error]),
    );
    return checkList(
      this.sections,
      this.pads,
      (item, origin) => {
        if (item.action === "look") {
          try {
            requireReview(cueLook(item).steps, "setlist · " + origin);
          } catch (error) {
            throw new Error((item.saved ? item.saved + " · " : "") + message(error));
          }
        } else {
          try {
            this.bin.validate(item.media, item);
            if (failed.has(item.media)) throw new Error(failed.get(item.media));
          } catch (e) {
            throw new Error(item.media + " · " + message(e));
          }
        }
      },
      (effect, origin) => reviewEffect(effect, "setlist · " + origin),
    );
  }
  private clearListRun() {
    this.listRevision++;
    this.listReport = "";
    this.show = withoutRun(this.show, this.run);
    this.run = null;
    this.cursor = -1;
  }
  editSections(raw: unknown, driver: "person" | "agent" = "person") {
    if (!this.output) throw new Error("Start Live first");
    if (driver === "agent" && this.show.agent === "blocked")
      throw new Error("Ask the person to allow agents in Live.");
    const list = readSections(raw);
    const save = driver === "person" && !this.temporaryList;
    this.clearListRun();
    this.sections = list;
    this.sectionTarget = Math.max(1, Math.min(list.length, this.sectionTarget));
    if (driver === "agent") this.show = { ...this.show, agent: "playing" };
    if (save) this.keepList();
    this.prepare();
    this.notify();
  }
  keepList(sections = this.sections) {
    if (!this.output) return;
    if (!this.sectionsRead) {
      this.listNote = "Stored setlist unreadable. Save a set file instead.";
      this.notify();
      return;
    }
    try {
      localStorage.setItem(sectionKey, JSON.stringify(sections));
      this.ownSections = sections;
      this.listNote = "";
    } catch {
      this.listNote = "Could not save setlist on this device. Save a set file.";
    }
    this.notify();
  }
  restoreList() {
    this.clearListRun();
    this.sections = this.ownSections;
    this.sectionTarget = 1;
    this.prepare();
    this.notify();
  }
  section(
    target: number | "next" | "previous" | "stop",
    driver: Driver = "person",
    bar?: number,
  ): { ids: number[] } | undefined {
    try {
      if (!this.output) throw new Error("Start Live first");
      if (driver === "agent" && this.show.agent === "blocked")
        throw new Error("Ask the person to allow agents in Live.");
      this.show = this.currentClock(this.now());
      this.syncList();
      const base = withoutRun(this.show, this.run);
      if (target === "stop") {
        this.run = null;
        this.apply(base);
        this.prepare();
        return { ids: [] };
      }
      const issues = this.checkSections();
      if (issues.length) throw new Error(issues.join(" / "));
      const index =
        target === "next" ? this.cursor + 1 : target === "previous" ? this.cursor - 1 : target - 1;
      const staged = queueSections(
        base,
        this.sections,
        index,
        driver,
        bar ?? position(base).bar + 1,
      );
      this.listReport = "";
      this.run = staged.run;
      this.operationError = "";
      this.apply(staged.show);
      this.prepare();
      return { ids: staged.run.ids };
    } catch (e) {
      if (driver === "agent") throw e;
      this.operationError = message(e);
      this.notify();
    }
  }
  private frameWarning = "";
  get warning() {
    return this.output && this.decks.programsNow.some((p) => p.gettingReady)
      ? "Getting ready to render…"
      : this.frameWarning || (this.output ? this.decks.warning : "");
  }
  private operationError = "";
  private failedCue = "";
  get cueError() {
    return this.operationError || this.failedCue;
  }
  private finish(ids: number[], error?: string, cancelled = false) {
    const cue = this.show.results.find((c) => ids.includes(c.id));
    if (error && cue && !cancelled) {
      const r = cue.request;
      const p = r.action === "pad" ? this.pads[r.pad - 1] : r;
      const name =
        p?.action === "look"
          ? (p.filters
              ?.map((raw) => {
                const { name } = raw as { name: string };
                return askedFilter(name)?.displayName ?? name;
              })
              .join(" + ") ?? padName(p))
          : p?.action === "media"
            ? (this.bin.list().find((i) => i.id === p.media)?.name ?? p.media)
            : null;
      const label = [r.action === "pad" ? "Pad " + r.pad : null, name].filter(Boolean).join(" · ");
      if (label) error = label + " · " + error;
    }
    this.show = {
      ...this.show,
      results: this.show.results.map((c) =>
        ids.includes(c.id)
          ? {
              ...c,
              status: error ? "failed" : "done",
              ...(error && { error }),
            }
          : c,
      ),
    };
    this.failedCue = cancelled ? "" : (error ?? "");
    this.automaticError = ids.includes(this.automaticId) ? this.failedCue : "";
    this.notify();
  }
  constructor(
    private current: () => Frame,
    private now = () => performance.now(),
    private project: ProjectPictures = async () => null,
  ) {}
  active = () => Boolean(this.output);
  subscribe = (listener: () => void) => {
    this.updates.add(listener);
    return () => void this.updates.delete(listener);
  };
  private notify() {
    for (const listener of this.updates) listener();
  }
  private input = "";
  private manualClock = false;
  private connected = false;
  connect = () => {
    this.connected = true;
    const off = connectSignals(() => {
      const source = audio();
      const key = getActiveAudioVizChannel() + ":" + (source.enabled ? source.source : "off");
      if (this.input !== key) {
        this.input = key;
        this.show = { ...this.show, source: source.enabled ? "audio" : "none" };
      }
      if (this.output) return;
      this.show = this.currentClock(this.now());
      this.publish(true);
      this.refreshPanel();
    });
    return () => {
      off();
      this.connected = false;
      this.end();
      this.midi(false);
      cancelPictureFrame(this.animation);
      this.animation = 0;
      setShowSnapshot(null);
    };
  };
  private refreshPanel() {
    if (this.show.now - this.lastUpdate > 100) {
      this.lastUpdate = this.show.now;
      this.notify();
    }
  }
  private currentClock(now: number) {
    // Time spent in a dormant editor must not consume the first bars of a set.
    return !this.output && !this.animation && !feed() && !this.show.results.length
      ? { ...this.show, now }
      : advance(this.show, now, feed());
  }
  private tick = () => {
    this.animation = 0;
    const now = this.now();
    this.show = advance(this.show, now, feed());
    this.publish();
    this.refreshPanel();
    if (!this.output) return;
    this.decks.draw(this.show);
    if (now - this.measured >= 1000) {
      this.fps = Math.round((this.count * 1000) / (now - this.measured));
      this.count = 0;
      this.measured = now;
    }
  };
  private publish(fromInput = false) {
    const source = audio();
    const manual =
      this.manualClock ||
      this.show.source === "clock" ||
      this.show.queue.length > 0 ||
      Object.keys(this.show.lfos).length > 0 ||
      Object.keys(this.show.overrides).length > 0;
    // Audio supplies its own frames. A quiet editor needs neither a timer nor an output.
    const drive = this.output || (this.connected && manual && !feed());
    if (drive && !this.animation) this.animation = pictureFrame(this.tick);
    if (!drive && this.animation) {
      cancelPictureFrame(this.animation);
      this.animation = 0;
    }
    if (!this.output && !manual && !feed()) {
      setShowSnapshot(null);
      return;
    }
    const signals = signalsAt(this.show, feed());
    if (this.output && this.show.now - this.lastEnergy >= 100) {
      this.lastEnergy = this.show.now;
      this.energy = sampleEnergy(this.energy, position(this.show).bar, signals);
    }
    const rawMetrics = {} as AudioVizMetricValues;
    const normalizedMetrics = {} as AudioVizMetricValues;
    for (const key of METRIC_KEYS) {
      rawMetrics[key] = signals[key].value;
      normalizedMetrics[key] = signals[key].normalized;
    }
    setShowSnapshot(
      {
        ...source,
        enabled: true,
        status: "live",
        showClock: {
          bpm: this.show.bpm,
          limit: this.output?.limit ?? 3,
          seconds: this.show.now / 1000,
          beats: this.show.beats,
          bar: position(this.show).bar,
        },
        detectedBpm: this.show.bpm,
        rawMetrics,
        normalizedMetrics,
        metrics: source.normalize ? normalizedMetrics : rawMetrics,
      },
      !fromInput,
    );
    const tempo = this.show.tempoFrom;
    const bpmOverride = tempo === "source" || tempo === "default" ? null : this.show.bpm;
    if (source.enabled && source.bpmOverride !== bpmOverride)
      void updateAudioVizChannel(getActiveAudioVizChannel(), { bpmOverride });
    if (!this.output) return;
    try {
      this.syncList();
      this.land();
      this.rotate();
      this.warmNext();
      this.decks.paint(this.show);
      this.output.paint(this.show);
      if (this.lights.due(this.show.now)) {
        const f = this.decks.value;
        const values = this.pads.map((pad, i) =>
          padLight(
            this.show,
            i + 1,
            !!pad,
            !!pad &&
              ((f < 1 && this.decks.get("A").matches(pad)) ||
                (f > 0 && this.decks.get("B").matches(pad))),
          ),
        );
        const ring = this.lightConfig.ringSource;
        this.lights.paint(
          this.show.now,
          values,
          ring === "fader" ? f : Math.min(1, Math.max(0, signals[ring].value)),
        );
      }
    } catch {
      this.frameWarning = "Could not present this frame. Check the output window.";
    }
  }
  private editorId({ source, steps }: Frame) {
    if (source !== this.previous) {
      this.previous = source;
      this.take++;
    }
    return [this.take, ...(steps ?? []).map((s) => s.name)].join();
  }
  frame() {
    if (!this.output) return;
    if (this.show.queue.length) {
      const now = advance(this.show, this.now(), feed());
      if (now.queue !== this.show.queue) this.apply(now);
    }
    if (!this.decks.programsNow.some((p) => p.followsEditor)) return;
    const frame = this.current();
    const { canvas, steps } = frame;
    if (!canvas || !usableFrame(steps)) {
      this.frameWarning = "Waiting for a usable picture. Check the filters.";
      return;
    }
    try {
      this.decks.follow(frame, this.editorId(frame), this.now());
      this.frameWarning = "";
    } catch {
      this.frameWarning = "Could not copy this picture. Keeping the previous frame.";
    }
  }
  enable() {
    if (this.output) return;
    const now = this.now();
    this.show = this.currentClock(now);
    try {
      this.notes = readNotes(localStorage.getItem(noteStorage));
    } catch {
      /* session only */
    }
    this.output = new Output();
    this.bin = new MediaBin();
    const bin = this.bin;
    this.storageNote = "";
    this.padsRead = this.filesRead = false;
    this.pads = slots.map(() => null);
    try {
      const json = localStorage.getItem(padKey);
      this.pads = json !== null ? readPads(JSON.parse(json)) : slots.map(() => null);
      this.padsRead = true;
    } catch {
      this.storageNote = "Could not restore pads. Device saving is disabled.";
    }
    this.personal = this.pads;
    this.sectionsRead = false;
    this.listNote = "";
    this.sectionTarget = 1;
    this.listReport = "";
    this.sections = [];
    try {
      this.sections = readSections(JSON.parse(localStorage.getItem(sectionKey) ?? "[]"));
      this.sectionsRead = true;
    } catch {
      this.listNote = "Stored setlist unreadable. Save a set file instead.";
    }
    this.ownSections = this.sections;
    this.loading = Promise.all([
      bin.refresh(this.project).catch(() => {
        if (this.bin === bin)
          this.storageNote = "Could not list project pictures. Add files instead.";
      }),
      deviceFiles()
        .then((files) => {
          if (this.output && this.bin === bin) {
            bin.replace(files);
            this.filesRead = true;
          }
        })
        .catch(() => {
          if (this.bin === bin) this.storageNote = "Device storage unavailable. Save a set file.";
        }),
    ]).then(() => {
      if (this.bin === bin && this.output) {
        this.loadPads();
        this.notify();
      }
    });
    this.decks = new Decks(
      bin,
      this.current,
      this.output,
      () => this.show,
      (...args) => this.finish(...args),
      () => {
        this.frameWarning = "";
        this.count++;
      },
      () => this.editorId(this.current()),
    );
    this.prepared = undefined;
    this.output.deck = (d) => this.decks.picture(d);
    this.measured = now;
    this.count = this.fps = 0;
    this.frame();
    window.addEventListener("pagehide", this.end);
    this.publish();
    this.notify();
  }
  end = () => {
    dismissReview();
    if (!this.output) return;
    window.removeEventListener("pagehide", this.end);
    cancelPictureFrame(this.animation);
    this.animation = 0;
    this.midi(false);
    this.run = null;
    this.cursor = -1;
    this.sections = this.ownSections;
    this.decks.dispose();
    this.auditionAt = -Infinity;
    this.picked = false;
    this.midiPrevious = null;
    this.energy = [];
    this.lastEnergy = this.previewAt = -Infinity;
    this.picture = null;
    this.deckPictures = {};
    this.deckTimes = { A: -Infinity, B: -Infinity };
    this.receipts.clear();
    this.selection = this.upcoming = null;
    this.automaticError = "";
    this.bin.dispose();
    this.pads = this.personal;
    this.output.dispose();
    this.output = null;
    const { normalize } = getMixerSettings();
    if (getAudioVizSnapshot("chain").normalize !== normalize)
      void updateAudioVizChannel("chain", { normalize });
    this.lastResults = [];
    this.prepared = undefined;
    this.queuedLook = null;
    this.previous = null;
    this.frameWarning = this.operationError = this.failedCue = "";
    this.show = {
      ...initialShow(this.now()),
      source: audio().enabled ? "audio" : "none",
      nextId: this.show.nextId,
      agent: this.show.agent === "idle" ? "idle" : "blocked",
    };
    this.manualClock = false;
    setShowSnapshot(null);
    if (audio().bpmOverride != null)
      void resetAudioVizTempo(getActiveAudioVizChannel(), { clearOverride: true });
    if (this.connected) this.publish();
    this.notify();
  };
  open(here = false) {
    this.enable();
    try {
      this.output!.open(here, (e) => this.forward(e));
    } catch {
      this.output!.close();
      this.output!.note = "Could not open a window. Use this screen.";
    }
    this.notify();
  }
  private land() {
    if (this.lastResults === this.show.results) return;
    this.lastResults = this.show.results;
    for (const cue of this.show.results) {
      if (cue.status !== "rendering" || this.handled.has(cue)) continue;
      this.handled.add(cue);
      try {
        const r = cue.request;
        this.decks.sample(cue.due);
        if (r.action === "projection") {
          const map = this.output!.projection;
          if (!sameTarget(r.screen ?? null, map.target))
            throw new Error("Output changed. Check projection alignment.");
          for (const s of r.surfaces)
            if (s.on && s.source !== "program" && !this.decks.ready(s.source))
              throw new Error("Cue deck " + s.source + " first.");
          map.edit(r.surfaces, true);
          this.finish([cue.id]);
          continue;
        }
        if (r.action === "fader") {
          this.decks.move(cue);
          if (cue.driver !== "midi" || r.beats) {
            this.picked = false;
            this.midiPrevious = null;
          }
          this.finish([cue.id]);
          continue;
        }
        if (r.action === "pad") reviewEffect(this.pad(r.pad).effect, "pad " + r.pad);
        const program = "deck" in r && r.deck ? this.decks.get(r.deck) : this.program;
        if (r.action === "pad")
          program.change(
            cue,
            {
              ...this.pad(r.pad),
              ...(r.effect && { effect: r.effect }),
              ...(r.transition !== undefined ? { transition: r.transition } : {}),
            },
            this.show,
            cue.id === this.automaticId,
          );
        else if (
          r.action === "editor" ||
          r.action === "look" ||
          r.action === "mix" ||
          r.action === "mapping" ||
          r.action === "parameter" ||
          r.action === "media"
        )
          program.change(cue, r, this.show, cue.id === this.automaticId);
      } catch (error) {
        this.finish([cue.id], message(error));
      }
    }
    this.prepare();
  }
  private queuedLook: Request | null = null;
  private warmNext() {
    const r = this.queuedLook;
    const target = r && "deck" in r && r.deck ? this.decks.get(r.deck) : this.program;
    for (const program of this.decks.programsNow)
      if (program !== target) program.warm(null, null, false, this.show);
    if (r) {
      const item = r.action === "pad" ? this.pads[r.pad - 1] : r;
      target.warm(r, item?.action === "look" ? item : null, false, this.show);
    } else {
      const next = this.upcoming;
      target.warm(next?.choice ?? null, next?.item ?? null, true, this.show);
    }
  }
  private prepare() {
    this.queuedLook =
      this.show.queue.find(
        ({ request: r }) =>
          r.action === "look" || (r.action === "pad" && this.pads[r.pad - 1]?.action === "look"),
      )?.request ?? null;
    if (this.queuedLook) this.warmNext();
    const next = this.show.queue.find((c) => "effect" in c.request && c.request.effect)?.request;
    if (next && "effect" in next && next.effect) this.output?.prepare(next.effect);
    else if (this.show.effect) this.output?.prepare(this.show.effect);

    const cue = this.show.queue.find(
      (c) =>
        c.request.action === "media" ||
        (c.request.action === "pad" && this.pads[c.request.pad - 1]?.action === "media"),
    );
    if (this.prepared === cue) return;
    this.prepared = cue;
    const r = cue?.request;
    const pad = r?.action === "pad" ? this.pads[r.pad - 1] : r;
    if (pad?.action === "media")
      void this.bin
        .preload(pad.media, pad.start ?? pad.in ?? 0, cue?.driver === "agent")
        .catch(() => {
          /* reported at the cue */
        });
  }
  private pad(n: number) {
    const p = this.pads[n - 1];
    if (!p) throw new Error("Empty pad " + n);
    return p;
  }
  trigger(n: number, driver: Driver = "person", deck?: Deck) {
    const result = this.cue(
      // Only launches follow the beat. A delayed private cue could land after a cut.
      { action: "pad", pad: n, when: deck ? "now" : this.quantize, ...(deck && { deck }) },
      driver,
    );
    const pad = this.pads[n - 1];
    if (result?.status === "failed" && pad?.action === "media")
      void this.bin.preload(pad.media, pad.start ?? pad.in ?? 0).catch(() => {
        /* retry on another press */
      });
  }
  assign(n: number, raw: unknown, driver: "agent" | "person" = "person") {
    if (!slots.includes(n)) throw new Error("Invalid pad");
    const p = raw === null ? null : readPad(raw);
    if (p?.effect) {
      reviewEffect(p.effect, driver);
      this.output?.prepare(p.effect);
    }
    if (p?.action === "media") this.bin.require(p.media);
    this.listReport = "";
    this.pads = this.pads.map((old, i) => (i === n - 1 ? p : old));
    if (driver === "person" && !(p?.action === "media" && this.bin.require(p.media).agent)) {
      this.personal = this.personal.map((old, i) => (i === n - 1 ? p : old));
      this.savePads();
    }
    this.selection = null;
    this.prepared = undefined;
    this.prepare();
    if (p?.action === "media") {
      const bin = this.bin;
      void bin.preload(p.media, p.start ?? p.in ?? 0, driver === "agent").catch((error) => {
        if (driver === "person") this.failure(bin, error);
      });
    }
    this.notify();
  }
  private loadPads() {
    if (this.sections.length) this.listReport = this.checkSections().join(" / ");
    let left = 3;
    for (const p of this.pads) {
      if (p?.action !== "media" || !left) continue;
      left--;
      void this.bin.preload(p.media, p.start ?? p.in ?? 0).catch(() => {
        /* The bin and cue report unavailable items. */
      });
    }
    this.selection = null;
    this.prepared = undefined;
    this.prepare();
  }
  private savePads() {
    if (!this.padsRead || !this.filesRead) return;
    try {
      localStorage.setItem(padKey, JSON.stringify(this.personal));
    } catch {
      this.storageNote = "Could not keep pads. Save a set file.";
    }
  }
  async saveBin(keep = false) {
    if (!this.filesRead || !this.padsRead) return false;
    try {
      await deviceFiles(
        this.bin.additions
          .filter((f) => keep || !f.agent)
          .map(({ id, name, blob }) => ({ id, name, blob })),
      );
      return true;
    } catch {
      this.storageNote = "Files are only in this show. Check device storage and free space.";
      return false;
    }
  }
  async add(source: string | Blob, name: string, driver: "agent" | "person" = "person") {
    const bin = this.bin;
    const id = await bin.add(source, name, driver);
    if (!this.output || this.bin !== bin) throw new Error("Show ended");
    if (driver === "person") await this.saveBin();
    return id;
  }
  async refresh(signal?: AbortSignal) {
    await this.bin.refresh(this.project, signal);
    this.notify();
  }
  mixerLook = () => (this.output ? this.program.showLook : null);
  mappings(deck?: Deck) {
    return this.output
      ? (deck && this.decks.ready(deck) ? this.decks.get(deck) : this.program).mappings()
      : listMappings(editorLook(this.current().chain ?? []));
  }
  get skipped() {
    return this.output ? this.program.skipped : [];
  }
  get playing() {
    return this.output ? this.program.describe(this.show.beats) : null;
  }
  private failure(bin: MediaBin, error: unknown) {
    if (this.bin !== bin || !this.output) return;
    this.operationError = message(error);
    this.notify();
  }
  pick(type: "set" | "media", selected?: (id: string) => void) {
    const bin = this.bin;
    const input = document.createElement("input");
    input.type = "file";
    input.accept = type === "set" ? ".ditherer-live,application/json" : "image/*,video/*";
    input.onchange = () => {
      const file = input.files?.[0];
      if (!file) return;
      void this.loading
        .then(async () => {
          if (bin !== this.bin || !this.output) return;
          this.operationError = "";
          if (type === "set") return this.loadSet(file);
          const id = await this.add(file, file.name);
          selected?.(id);
          await bin.preload(id);
        })
        .catch((error) => this.failure(bin, error));
    };
    input.click();
  }
  async saveSet() {
    const bin = this.bin;
    try {
      await this.loading;
      if (bin !== this.bin || !this.output) return;
      const files = bin.additions;
      const omitted = references(files);
      const blob = await pack(
        this.pads,
        files,
        this.sections,
        this.output.mapping?.include ? this.output.mapping.layout : null,
        portableSetup(this.show),
      );
      if (bin !== this.bin || !this.output) return;
      if (omitted.length) {
        this.storageNote = "Set references local files: " + omitted.join(", ");
        this.notify();
      }
      if (bin === this.bin && this.output) triggerDownload(blob, "show.ditherer-live");
    } catch (error) {
      this.failure(bin, error);
    }
  }
  async capture(id: "screen" | "camera", selected?: (id: string) => void) {
    const bin = this.bin;
    this.operationError = "";
    try {
      await bin.capture(id);
      if (this.bin === bin && this.output) selected?.(id);
    } catch (error) {
      this.failure(bin, message(error) + " Use a file or URL instead.");
    }
  }
  async loadSet(file: File) {
    const bin = this.bin;
    const { pads, files, sections, layout, setup } = await unpack(file, bin.additions);
    if (!this.output || this.bin !== bin) return;
    if (bin.playing || bin.candidate)
      throw new Error("Return to the editor picture before replacing the bin.");
    bin.replace(files);
    if (layout) this.output.projection.load(layout);
    this.clearListRun();
    this.sections = sections;
    this.sectionTarget = 1;
    this.pads = pads;
    this.loadPads();
    if (setup) {
      this.cue({ action: "transition", beats: setup.transition, effect: setup.effect });
      this.cue({ action: "meter", beatsPerBar: setup.beatsPerBar });
      if (setup.bpm !== undefined && !this.show.clockInput)
        this.cue({ action: "tempo", bpm: setup.bpm });
    }
    if ((await this.saveBin()) && this.output && this.bin === bin) {
      this.personal = pads;
      this.keepList(sections);
      this.savePads();
    }
    this.notify();
  }
  private apply(next: typeof this.show) {
    this.show = next;
    this.publish();
    this.notify();
  }
  cue(request: Request, driver: Driver = "person", replace?: number) {
    try {
      this.operationError = "";
      return this.schedule(request, driver, replace);
    } catch (error) {
      if (driver === "agent") throw error;
      this.failedCue = message(error);
      this.notify();
      return undefined;
    }
  }
  private schedule(request: Request, driver: Driver, replace?: number) {
    if (driver === "agent" && this.show.agent === "blocked")
      throw new Error("Ask the person to allow agents in Live.");
    request = this.checkSetup(request, driver);
    let state = this.currentClock(this.now());
    if (request.action === "fader" && driver !== "agent" && !request.beats) {
      for (const c of state.queue)
        if (c.request.action === "fader") state = cancel(state, c.id, "person");
    }
    if (request.action === "downbeat" && driver !== "agent")
      tapDownbeat(getActiveAudioVizChannel());
    const next = submit(state, request, driver, feed(), replace);
    const id = replace ?? state.nextId;
    const result = next.results.find((c) => c.id === id);
    if (result?.error) {
      if (!this.output) throw new Error(result.error);
      this.failedCue = result.error;
    }
    if (
      driver === "agent" ||
      ![
        "auto",
        "midiClock",
        "tempo",
        "tap",
        "downbeat",
        "meter",
        "start",
        "stop",
        "nudge",
        "source",
        "lfo",
        "unlfo",
        "hold",
        "release",
        "pulse",
        "ramp",
      ].includes(request.action)
    )
      this.enable();
    if (!this.output) {
      if (
        ["midiClock", "tempo", "tap", "start", "nudge", "downbeat", "meter"].includes(
          request.action,
        )
      )
        this.manualClock = true;
      if (request.action === "auto" || request.action === "stop") this.manualClock = false;
    }
    this.apply(next);
    if (request.action === "auto" && driver !== "agent")
      void resetAudioVizTempo(getActiveAudioVizChannel(), { clearOverride: true });
    if (this.output) this.prepare();
    return (
      this.show.results.find((c) => c.id === id) ?? {
        ...next.queue.find((c) => c.id === id),
        status: "pending",
      }
    );
  }
  cancel(id: number, driver: Driver) {
    const state = advance(this.show, this.now(), feed());
    if (driver === "person" && !state.queue.some((c) => c.id === id)) {
      this.failedCue = "That cue has already played.";
      this.apply(state);
      return;
    }
    const next = cancel(state, id, driver);
    this.apply(next);
    return next.results[next.results.length - 1];
  }
  // Removing browser tools stops outstanding requests but does not grant or
  // revoke show permission. Only a person can release a prior takeover.
  stopAgentWork(lock = false) {
    dismissReview();
    if (!lock && !this.output) return;
    const blocked = lock || this.show.agent === "blocked";
    if (this.run?.driver === "agent") this.run = null;
    this.show = takeover(this.show, this.now(), feed());
    if (this.output) {
      this.decks.takeover(this.show.beats);
      this.bin.cancelAgentDownloads();
    }
    this.apply(blocked ? this.show : { ...this.show, agent: "idle" });
  }
  safety(action: Safety, driver: Driver = "person") {
    if (action === "takeover") return this.stopAgentWork(true);
    if (this.output?.ready) {
      const recall = action === "safe" && (this.show.freeze || this.show.blackout);
      this.cue({ action, on: recall || !this.show[action] }, driver);
    }
  }
  allow() {
    this.apply({ ...this.show, agent: "idle" });
  }
  private midiTime = emptyClock();
  private lights = new LightOutput(sendLight);
  lightConfig = defaultLights;
  lightPort = "";
  get lightError() {
    return this.lights.error;
  }
  get syncStatus() {
    const input = this.show.clockInput;
    return clockStatus(
      this.midiTime,
      this.show,
      !!input && midiPorts().inputs.some((p) => p.id === input.id),
    );
  }
  setLights(id: string, config: Lights = this.lightConfig) {
    if (!validLights(config)) {
      this.operationError = "Choose valid MIDI values and a ring CC outside the pad CC range.";
      this.notify();
      return;
    }
    this.lightPort = id;
    this.lightConfig = config;
    this.lights.set(id ? midiOutput(id) : null, config);
    this.operationError = "";
    this.notify();
  }
  get midiOn() {
    return Boolean(this.disconnect);
  }
  midi(on: boolean) {
    this.disconnect?.();
    this.disconnect = null;
    this.learning = null;
    if (on) {
      const changes = subscribeMidiChanges(() => {
        if (this.syncStatus === "disconnected") this.midiTime = emptyClock();
        this.lights.set(this.lightPort ? midiOutput(this.lightPort) : null, this.lightConfig);
        this.notify();
      });
      const off = subscribeShowMidi((data, device, stamp) => {
        if (data[0] >= 0xf0) {
          if (this.show.clockInput?.id === device && [248, 250, 251, 252, 242].includes(data[0])) {
            const prior = this.show.results;
            const current = advance(this.show, this.now(), feed());
            const result = clockMessage(this.midiTime, current, device, data, stamp);
            this.midiTime = result.clock;
            this.show = result.show;
            if (data[0] !== 248 || current.results !== prior) this.publish();
          }
          return;
        }
        if ((this.learning === "tempo" || this.learning === "fader") && !parseMidiControl(data))
          return;
        const number = noteOn(data);
        if (
          typeof this.learning === "string" &&
          this.learning !== "tempo" &&
          this.learning !== "fader"
        ) {
          if (number !== null) this.bind(this.learning, number);
          return;
        }
        const pad = midiAction(data, this.notes);
        if (pad && this.learning) {
          const target = this.learning;
          this.bind(pad, null);
          this.learning = target;
        } else if (pad && this.output) {
          if (pad.startsWith("pad")) return this.trigger(Number(pad.slice(3)), "midi");
          if (pad === "nextSection" || pad === "previousSection" || pad === "jumpSection") {
            this.section(
              pad === "nextSection"
                ? "next"
                : pad === "previousSection"
                  ? "previous"
                  : this.sectionTarget,
              "midi",
            );
            return;
          }
          return this.safety(pad as Safety, "midi");
        }
        const control = parseMidiControl(data);
        const note =
          (data[0] & 0xf0) === 0x90 && data[2] > 0 ? `note:${data[0] & 15}:${data[1]}` : null;
        const key = control?.control ?? note;
        if (!key) return;
        if (this.learning) {
          if (this.learning === "fader") {
            for (const [old, link] of this.links) if (link === "fader") this.links.delete(old);
            this.picked = false;
            this.midiPrevious = null;
          }
          this.links.set(key, this.learning);
          this.learning = null;
        }
        const link = this.links.get(key);
        if (link === "fader") {
          if (!control || !this.output) return;
          this.picked ||= pickup(this.decks.value, this.midiPrevious, control.amount);
          this.midiPrevious = control.amount;
          if (this.picked) this.cue({ action: "fader", value: control.amount }, "midi");
          return;
        }
        if (link === "tempo") {
          if (control)
            this.cue({ action: "tempo", bpm: Math.round(40 + control.amount * 200) }, "midi");
          return;
        }
        if (link)
          this.cue(
            control && link.action === "hold" ? { ...link, value: control.amount } : link,
            "midi",
          );
      });
      this.disconnect = () => {
        changes();
        this.lights.close();
        off();
      };
    } else {
      this.lightPort = "";
      this.midiTime = emptyClock();
      this.links.clear();
      for (const cue of this.show.queue)
        if (cue.request.action === "midiClock") this.show = cancel(this.show, cue.id, "person");
      if (this.show.clockInput) this.show = { ...this.show, clockInput: null, tempoFrom: "person" };
    }
    this.notify();
  }
  read(picture = false, id?: number, deck?: Deck) {
    if (deck && !this.output) throw new Error("Start Live and cue that deck first.");
    if (this.output) {
      const current = advance(this.show, this.now(), feed());
      if (current.results !== this.show.results) this.apply(current);
      else this.show = current;
      this.decks.paint(this.show);
      if (picture && deck) {
        if (!this.decks.ready(deck)) throw new Error("Deck not ready");
        if (current.now - this.deckTimes[deck] >= 250) {
          this.deckTimes[deck] = current.now;
          this.deckPictures[deck] = thumbnail(this.decks.picture(deck));
        }
      } else if (picture && current.now - this.previewAt >= 250) {
        this.previewAt = current.now;
        this.picture = thumbnail(this.output.picture);
      }
    }
    const {
      queue,
      results,
      beats,
      bpm,
      running,
      tempoFrom,
      beatsPerBar,
      agent,
      source,
      blackout,
      freeze,
      safe,
      transition,
    } = this.show;
    const scheduled = this.scheduledSections;
    const later = new Set(scheduled.slice(6).map((c) => c.id));
    const pending = queue.filter((c) => !later.has(c.id)).map((c) => ({ ...c, status: "pending" }));
    const queued = id === undefined ? undefined : queue.find((c) => c.id === id);
    const cue = queued
      ? { ...queued, status: "pending" }
      : id === undefined
        ? undefined
        : results.find((c) => c.id === id);
    if (id !== undefined && !cue) throw new Error("No such recent cue");
    const program = this.output
      ? deck
        ? this.decks.ready(deck)
          ? this.decks.get(deck).describe(beats)
          : null
        : this.program.describe(beats)
      : null;
    // A source can be many KiB. Keep numeric controls in the poll and
    // leave the exact text in the full cue (or the operator's local view).
    for (const { options } of program?.filters ?? []) {
      delete options.shader;
      delete options.program;
    }
    const automatic = this.automatic;
    const steps =
      (this.output &&
        (deck && this.decks.ready(deck) ? this.decks.get(deck) : this.program).renderedSteps) ??
      this.current().steps ??
      [];
    return {
      active: this.active(),
      energy: this.energy,
      automatic:
        automatic.mode === "rotate"
          ? {
              ...automatic,
              pool: automatic.pool.map(summary),
              next: automatic.next && summary(automatic.next),
            }
          : automatic,
      lfos: this.show.lfos,
      audioAvailable: !!feed(),
      program,
      decks: this.output ? this.decks.state() : null,
      notes: this.notes,
      agent,
      setlist: { ...this.setlist, pending: scheduled.length },
      clock: {
        ...position(this.show),
        beats,
        bpm,
        running,
        tempoFrom,
        beatsPerBar,
        ...(this.show.clockInput && { device: this.show.clockInput.id, sync: this.syncStatus }),
      },
      source,
      audioSource: feed()?.source ?? null,
      signals: signalsAt(this.show, feed()),
      midi: this.midiOn ? getMidiStatus() : "off",
      queue: pending.map((c) => ({ ...c, request: summary(c.request) })),
      results: results.slice(-16).map((c) => ({ ...c, request: summary(c.request) })),
      cue,
      filters: steps.map((s) => s.name),
      fps: this.fps,
      skipped: this.skipped,
      warning: this.warning,
      resources: this.output
        ? {
            textures:
              this.output.textures + this.decks.programsNow.reduce((sum, p) => sum + p.textures, 0),
            decoders: this.bin.decoders,
          }
        : null,
      slowest: [...steps].sort((a, b) => b.ms - a.ms).slice(0, 3),
      output: {
        ...(this.output?.mapping && {
          projection: {
            active: this.output.mapping.active,
            count: this.output.mapping.layers.length,
            warning: this.output.mapping.warning,
            temporary: this.output.mapping.temporary,
          },
        }),
        where: this.output?.where ?? "off",
        fullscreen: this.output?.fullscreen ?? false,
        ready: this.output?.ready ?? false,
        blackout,
        freeze,
        safe,
        transition,
        effect: this.show.effect?.type ?? "fade",
        flashLimit: this.output?.limit ?? 3,
        limited: this.output?.limited ?? false,
        note: this.warning || this.output?.note || "",
      },
      ...(picture && this.output ? { picture: deck ? this.deckPictures[deck] : this.picture } : {}),
    };
  }
}
